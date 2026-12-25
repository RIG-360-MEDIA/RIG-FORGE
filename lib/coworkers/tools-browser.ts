/**
 * Web pages and forms in the person's own Chrome, with their own sign-ins. Reading opens a tab and closes it
 * again. Sending is one approved step: the add-on fills a fresh copy of the page with exactly what was on the
 * card and lets one request pass. If the page differs from what was shown, nothing is sent.
 */
import { z } from 'zod'

import { siteProof } from './browser-proof'
import { reached } from './browser-typed'
import type { CoworkerDb } from './db'
import { JOB_FAMILY } from './job-family'
import type { CommandSender } from './link'
import { controlRefusal, fieldKind, pageRefusal, type RefusalId } from './refusals'
import { all, list, maybe, T, YES } from './gives'
import { ours } from './planted'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const address = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address').describe('Full web address, starting with https://')
const pageArgs = z.strictObject({ address })
const submitArgs = z.strictObject({
  address: address.describe('Exactly the address forms.look gave back'),
  sendsTo: z.string().max(2000).nullable().describe('Exactly what forms.look gave for this button'),
  button: z.string().min(1).max(250).describe('The button that sends the form, as forms.look named it'),
  values: z.record(z.string().min(1).max(250), z.string().max(20_000)).describe('Every field that is not empty, by the label forms.look gave, including ones the page had filled in already. Ticks are "yes" or "no".'),
  check: z.string().regex(/^[0-9a-f]{32}$/).describe('The check value from forms.look'),
})
export type SubmitForm = z.infer<typeof submitArgs>

const looked = z.object({
  address: z.string(), title: z.string(), check: z.string(), text: z.string(), robotCheck: z.boolean(),
  fields: z.array(z.object({ label: z.string(), type: z.string(), value: z.string(), required: z.boolean(), secret: z.boolean(), fixed: z.boolean(), options: z.array(z.string()).optional() })),
  buttons: z.array(z.object({ label: z.string(), sendsTo: z.string().nullable() })),
})
const read = z.object({ address: z.string(), title: z.string(), text: z.string() })
const sent = z.object({ sent: z.literal(true), address: z.string().optional(), title: z.string().optional(), text: z.string(), fresh: z.string().optional(), note: z.string().optional() })

/** The computer's answer is outside data like any other: checked before use. */
async function ask<T>(sender: CommandSender, ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> {
  const out = shape.safeParse(await sender.send(ctx, 'chrome', what, args, effect))
  if (out.success) return out.data
  if (effect) throw new Error('unreadable-answer')
  throw new NotDoneError('unreadable-answer')
}
const siteOf = (a: string): string => new URL(a).host
const HTML_TYPE: Record<string, string> = { choice: 'select', 'long text': 'textarea', 'rich text': 'textarea' }
const isSecret = (label: string, type?: string): boolean => fieldKind({ label, type: type === undefined ? 'text' : (HTML_TYPE[type] ?? type) }) !== 'ordinary'

/** This job already sent a form of this page. The empty form that is left looks as if nothing had been sent. */
async function sentHere(db: CoworkerDb, c: ToolContext, addresses: readonly string[]): Promise<boolean> {
  return (await db.tx((q) => q(
    `${JOB_FAMILY} SELECT 1 AS x FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM family) AND (("tool" = 'forms' AND "action" = 'submit' AND "args"->>'address' = ANY($3::text[])) OR ("tool" = 'site' AND "action" = 'send' AND "args"->'card'->>'address' = ANY($3::text[]) AND "args"->'card'->'values' <> '{}'::jsonb)) AND "status" = 'done' LIMIT 1`, c.orgId, c.jobId, [...addresses]))).length > 0
}
const SENT_HERE = 'This job has already sent the form on this page, and the site took it. An empty form is what stays behind after that, not a sign that it failed. Do not fill it in again, unless the person asked for more than one.'

export function browserTools(sender: CommandSender, forgeHosts: readonly string[], db: CoworkerDb | null = null): ToolDef[] {
  if (forgeHosts.length === 0) throw new Error("Forge's own addresses are needed, so coworkers can be kept off them")
  const refusePage = (a: string): RefusalId | null => pageRefusal(a, forgeHosts)
  return [
    {
      id: 'page', name: 'Your Chrome', about: 'read the page that is open in the person’s Chrome', oneAtATime: true,
      actions: {
        read: defineAction({
          returns: all({ address: T, title: T, text: T }),
          risk: 'R', describe: "Read a web page in the person's own Chrome, where they are signed in. Use web.read for public pages.", args: pageArgs,
          summary: (a) => `Read ${a.address} in your Chrome`,
          refuse: (a) => refusePage(a.address),
          outgoing: (a) => [{ kind: 'address', value: a.address }],
          run: async (a, ctx) => { const result = await ask(sender, ctx, 'page.read', a, false, read); return { result, label: 'private', outsideText: true, cover: { opened: [{ id: a.address, name: result.title || a.address, kind: 'page', span: { from: 0, to: result.text.length, of: result.text.length } }] } } },
        }),
      },
    },
    {
      id: 'forms', name: 'Web forms', about: 'look at and fill in a web form', oneAtATime: true,
      actions: {
        look: defineAction({
          returns: all({ address: T, title: T, check: T, text: T, robotCheck: YES, fields: list({ label: T, type: T, value: T, required: YES }), buttons: list({ label: T, sendsTo: maybe(T) }), notes: z.array(T) }),
          risk: 'R', describe: "See a web form's fields, choices and buttons in the person's own Chrome. Nothing is typed.", args: pageArgs,
          summary: (a) => `Look at the form on ${a.address}`,
          refuse: (a) => refusePage(a.address),
          outgoing: (a) => [{ kind: 'address', value: a.address }],
          run: async (a, ctx) => {
            const p = await ask(sender, ctx, 'forms.look', a, false, looked)
            const byPerson = p.fields.filter((f) => f.secret || isSecret(f.label, f.type)).map((f) => f.label)
            const notes = [db && (await sentHere(db, ctx, [a.address, p.address])) ? SENT_HERE : '', p.robotCheck ? ours('This page has a robot check: the person must send it themselves.') : '', byPerson.length > 0 ? `Only the person may fill in: ${byPerson.join(', ')}.` : ''].filter(Boolean)
            return { result: { ...p, notes }, label: 'private', outsideText: true, known: [p.address] }
          },
        }),
        submit: defineAction({
          returns: all({ sent: YES, text: T }),
          risk: 'S', once: true, describe: 'Fill in and send a web form. Look at it first.', args: submitArgs,
          summary: (a) => `Send the form on ${siteOf(a.address)} with ${Object.keys(a.values).length} values ("${a.button}")`,
          refuse: (a) => refusePage(a.address) ?? (a.sendsTo ? refusePage(a.sendsTo) : null) ?? controlRefusal({ text: a.button }) ?? (Object.keys(a.values).some((l) => isSecret(l)) ? 'N02' : null),
          outsideFirm: () => true,
          told: (a) => a.values,
          passingAfterNo: ['check'], toWhom: (a) => reached(a.values, a.address), form: (a) => a,
          outgoing: (a) => [{ kind: 'address', value: a.address }, ...Object.values(a.values).map((value) => ({ kind: 'message' as const, value }))],
          run: async (a, ctx) => {
            const { fresh, ...result } = await ask(sender, ctx, 'forms.submit', a, true, sent)
            const proof = siteProof(fresh)
            return { result, label: 'private', outsideText: true, known: a.sendsTo ? [a.sendsTo] : [], ...(proof ? { proof } : {}) }
          },
          cannotCheck: 'A website does not say whether it got a form. The person can see it on the page, or by the email it sends.',
        }),
      },
    },
  ]
}
