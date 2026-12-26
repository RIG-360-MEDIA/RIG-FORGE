/**
 * Working through a website page by page, in the coworker's own browser or in the person's Chrome. Looking and going on run
 * freely. What would change something on the site is stopped by the browser guard and comes back as "stopped"; only
 * `site.send` lets it out, after a yes to a card the program itself read from the page.
 */
import { z } from 'zod'

import { FILE_PART, NEXT_GIVES, PAGE_GIVES, seen, SiteAnswers, wholeText } from './browser-answers'
import { inside, named, PAGE, whereOf, type BrowserHands } from './browser-hands'
import { siteProof } from './browser-proof'
import { keptRecipes } from './browser-recipes'
import { siteOf } from './browser-steps'
import { reached } from './browser-typed'
import type { Cutter } from './close-look'
import type { CoworkerDb } from './db'
import { openFile } from './files'
import { all, maybe, N, T, YES } from './gives'
import { satAt } from './offered-page'
import { ours } from './planted'
import { controlRefusal, fieldKind, pageRefusal, type RefusalId } from './refusals'
import { defineAction, NotDoneError, type ToolDef } from './tools'
import { pictureActions, type Eyes } from './tools-site-picture'

const address = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address').describe('Full web address, starting with https://')
const page = z.string().regex(PAGE).describe('The page name from your last look, such as o-p4k2x')
const n = z.number().int().min(1).max(5000).describe('The number in front of it')
const name = z.string().min(1).max(200).describe('Its words, exactly as they stand after the number')
const values = z.record(z.string().min(1).max(250), z.string().max(20_000)).refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 100, '1 to 100 fields').describe('Field name → value. Ticks are "yes" or "no". Choices exactly as written.')

const cardShape = z.strictObject({
  site: z.string().max(300), address: z.string().max(4000), account: z.string().max(100).nullable(), button: z.string().max(300), nth: z.number().int().min(0), /** So many buttons have this name. */ of: z.number().int().min(1), /** The words beside it, when several have its name: which row of a list. */ row: z.string().max(300).optional(), /** Not a button: the choice in a list, which the site wants to hear of. */ list: z.boolean(), method: z.string().max(10), to: z.string().max(8000),
  values: z.record(z.string(), z.string()), files: z.array(z.strictObject({ field: z.string(), name: z.string(), bytes: z.number(), mark: z.string() })),
})
/** What the person says yes to: read from the page by the program, never written by the model. */
export type SiteCard = z.infer<typeof cardShape>
/** `hidden`: a mark of what the form holds out of sight. The person cannot judge it, so it stands beside the card. */
interface SendArgs { page: string; n: number; name: string; card?: SiteCard; hidden?: string }
const readyShape = cardShape.extend({ hidden: z.string().max(100) })

const typedShape = seen.partial().extend({ page: z.string(), typed: z.array(z.string()), wrong: z.array(z.string()), changed: z.boolean(), sendsWhileTyping: z.boolean(), list: z.object({ n: z.number(), name: z.string() }).optional() })
const tableShape = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())), from: z.number(), of: z.number() })

const isSecret = (label: string): boolean => fieldKind({ label, type: 'text' }) !== 'ordinary'
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

export function siteTools(p: { hands: BrowserHands; db: CoworkerDb; forgeHosts: readonly string[]; /** A model of our own that can see, and the program that makes close-ups for it. */ look?: Eyes; office?: Cutter }): ToolDef[] {
  if (p.forgeHosts.length === 0) throw new Error("Forge's own addresses are needed, so coworkers can be kept off them")
  const refusePage = (a: string): RefusalId | null => pageRefusal(a, p.forgeHosts)
  const see = new SiteAnswers(p)

  return [{
    id: 'site', name: 'Websites', about: 'work through a website: open, read, press, fill in, send, get files', oneAtATime: true,
    actions: {
      ...(p.look && p.office ? pictureActions({ hands: p.hands, db: p.db, see, look: p.look, office: p.office }) : {}),
      open: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ address, browser: z.enum(['own', 'person']).optional().describe('own: your own browser (normal). person: their Chrome, only when their sign-ins there are needed. If they said they sign in themselves, use your own and ask with person__help') }),
        describe: 'Open a page to work on it. You get its text; what can be pressed or filled has a number in front.',
        summary: (a) => `Open ${a.address}${a.browser === 'person' ? ' in your Chrome' : ''}`,
        refuse: (a) => refusePage(a.address), outgoing: (a) => [{ kind: 'address', value: a.address }],
        run: async (a, ctx) => {
          if (a.browser !== 'person') await p.hands.bringSignIn(ctx, a.address)
          const out = await see.go(ctx, a.browser ?? 'own', 'site.open', { address: a.address, ...(await see.back(ctx)) })
          const page = out.result as { address: string; notes: string[] }
          const ready = await p.db.tx((q) => keptRecipes(q, ctx, { site: siteOf(page.address) }))
          if (ready.length === 0) return out
          return { ...out, result: { readySteps: ready.map((r) => ({ recipe: r.id, name: r.name, needs: r.inputs })), ...page, notes: ['There are ready steps for this site. When one fits, use recipe__run.', ...page.notes] } }
        },
      }),
      here: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({}),
        describe: 'Go on in the page the person has open in their own Chrome and offered to you, with what they already filled in. Use it when they ask for help on their open page.',
        summary: () => 'Look at the page you offered in your Chrome',
        run: async (_a, ctx) => {
          // The page may be signed in and half filled. Only a job the person sits at gets it, and only the one they picked for it.
          const picked = await p.db.tx((q) => satAt(q, ctx.orgId, ctx.jobId))
          if (!picked) throw new NotDoneError('nobody-sits-at-this-job')
          const out = await see.go(ctx, 'person', 'site.here', { picked, ...(await see.back(ctx)) })
          const { address } = out.result as { address: string }
          if (refusePage(address)) throw new NotDoneError('page-not-allowed')
          return { ...out, proof: `This job took over the page you offered in your Chrome, on ${siteOf(address)}` }
        },
      }),
      look: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, from: z.number().int().min(0).max(1_000_000).optional().describe('Read on from here: the number "next", or the number before a heading'), wait_for: z.string().min(2).max(100).optional().describe('Wait up to a minute until these words stand on the page') }),
        describe: 'Look at the open page again, or read its next part. After the person used the browser, always look first.',
        summary: (a) => a.wait_for ? `Wait until the page says "${a.wait_for}"` : `Look at the page${a.from ? ` from ${a.from}` : ' again'}`,
        run: async (a, ctx) => see.go(ctx, whereOf(a.page), 'site.look', { ...(a.wait_for ? { until: a.wait_for } : a.from ? { page: inside(a.page), from: a.from } : {}), ...(await see.back(ctx)) }),
      }),
      press: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, n, name }),
        describe: 'Press a link, tab or button. Reading and going on works at once. Anything that would change something on the site is stopped and shown to you. A file the site gives is kept in the job.',
        summary: (a) => `Press "${a.name}"`, refuse: (a) => controlRefusal({ text: a.name }),
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.press', { page: inside(a.page), n: a.n, name: a.name }),
      }),
      type: defineAction({
        returns: all({ page: T, typed: z.array(T), wrong: z.array(T), notes: z.array(T) }), risk: 'D', args: z.strictObject({ page, values }), longText: true,
        describe: 'Fill in fields on the page, all in one go: text, dates, ticks (yes or no), and lists with one of their choices as written. Nothing leaves the page yet, so nobody is asked. Never for passwords, codes or cards.',
        summary: (a) => `Fill in ${plural(Object.keys(a.values).length, 'field')}: ${Object.keys(a.values).join(', ')}`.slice(0, 400),
        refuse: (a) => (Object.keys(a.values).some(isSecret) ? 'N02' : null),
        run: async (a, ctx) => {
          const where = whereOf(a.page)
          const { value: r, personal } = await p.hands.ask(ctx, where, 'site.type', { page: inside(a.page), values: a.values, most: see.room(ctx) }, typedShape)
          const notes = [
            r.wrong.length > 0 ? 'Not every value stands there as you gave it: see "wrong". The rest is filled in, so give only these again.' : null,
            r.sendsWhileTyping ? ours('The page tried to save while you typed. That was stopped.') : null,
            r.list ? `The site may wait for "${r.list.name}" (${r.list.n}) to fill the next list. Then use site__send with it: the person is asked. Or open the page afresh and use site__choose first.` : null,
            r.changed ? 'The page changed after typing: use the new numbers.' : null,
          ].filter((x) => x !== null)
          return { result: { page: named(where, r.page), typed: r.typed, wrong: r.wrong, notes, ...(r.changed ? { text: wholeText({ text: r.text ?? '', next: r.next ?? null, end: r.end, headings: r.headings, more: r.more }), next: r.next ?? null } : {}) }, label: where === 'own' && !personal ? 'work' : 'private', outsideText: true }
        },
      }),
      search: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, values, n, name }),
        describe: 'Search on this site: puts words into the search fields and presses the search button. Without a button, give the number and name of the search field: then Enter is pressed. For looking things up only.',
        summary: (a) => `Search the site for ${Object.values(a.values).map((v) => `"${v}"`).join(', ')}`.slice(0, 400),
        refuse: (a) => controlRefusal({ text: a.name }) ?? (Object.keys(a.values).some(isSecret) ? 'N02' : null),
        outgoing: (a) => Object.values(a.values).map((value) => ({ kind: 'search-words' as const, value })),
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.search', { page: inside(a.page), values: a.values, n: a.n, name: a.name }),
      }),
      choose: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, field: z.string().min(1).max(250).describe('The name of the list'), entry: z.string().min(1).max(300).describe('One of its choices, exactly as written') }),
        describe: 'Only for a list that fills the next one, such as State, then District. The site hears of it at once, so the person may be asked. Do all of these first, one by one, before you type anything. Any other list is filled in with site__type.',
        summary: (a) => `Choose "${a.entry}" in "${a.field}"`,
        refuse: (a) => (isSecret(a.field) ? 'N02' : null),
        outgoing: (a) => [{ kind: 'search-words', value: a.entry }],
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.choose', { page: inside(a.page), field: a.field, value: a.entry }),
      }),
      next: defineAction({
        returns: NEXT_GIVES, risk: 'R', args: z.strictObject({ page }), describe: 'Go to the next page of a list, or load more of one that grows on scrolling. Says so when it was the last one.', summary: () => 'Go to the next page',
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.next', { page: inside(a.page) }),
      }),
      escape: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page }), describe: 'Close a box that lies over the page, like the Esc key.', summary: () => 'Close the box over the page',
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.escape', { page: inside(a.page) }),
      }),
      back: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page }), describe: 'Go back one page. What was typed and not sent is lost.', summary: () => 'Go back one page',
        run: (a, ctx) => see.go(ctx, whereOf(a.page), 'site.back', {}),
      }),
      table: defineAction({
        returns: all({ columns: z.array(T), rows: z.array(z.array(T)), from: N, of: N }), risk: 'R', args: z.strictObject({ page, table: z.number().int().min(1).max(200).describe('Table 1, 2 …'), from: z.number().int().min(0).max(100_000).optional() }),
        describe: 'Read one table of the page as columns and rows, also when cells are joined.', summary: (a) => `Read table ${a.table}`,
        run: async (a, ctx) => {
          const where = whereOf(a.page)
          const { value: t, personal } = await p.hands.ask(ctx, where, 'site.table', { page: inside(a.page), table: a.table, from: a.from ?? 0, most: 200 }, tableShape)
          let used = JSON.stringify(t.columns).length
          const rows = t.rows.filter((r) => { used += JSON.stringify(r).length + 1; return used < see.room(ctx) })
          return { result: { ...t, rows, next: t.from + rows.length < t.of ? t.from + rows.length : null }, label: where === 'own' && !personal ? 'public' : 'private', outsideText: true }
        },
      }),
      attach: defineAction({
        returns: all({ page: T, attached: T, field: T }), risk: 'D', args: z.strictObject({ page, field: z.string().min(1).max(250).describe('The name of the file field'), file: z.string().min(1).max(100).describe('A file of this job, such as f2') }),
        describe: 'Put a file of this job into a file field. It does not leave the page yet.', summary: (a) => `Put ${a.file} into "${a.field}"`,
        run: async (a, ctx) => {
          const where = whereOf(a.page)
          const f = await p.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.file))
          if (!f || f.bytes.length === 0) throw new NotDoneError('no-such-file')
          const parts = Math.ceil(f.bytes.length / FILE_PART)
          let out: { page?: string; attached?: string; field?: string } = {}
          for (let part = 0; part < parts; part++) {
            // The mark comes from the file's own fingerprint, so the card can tell two files with one name apart.
            const args = { page: inside(a.page), field: a.field, name: f.name, type: 'application/octet-stream', part, parts, data: f.bytes.subarray(part * FILE_PART, (part + 1) * FILE_PART).toString('base64'), mark: parseInt(f.sha256.slice(0, 10), 16) }
            out = (await p.hands.ask(ctx, where, 'site.attach', args, z.object({ page: z.string().optional(), attached: z.string().optional(), field: z.string().optional() }), { part: `attach-${part}` })).value
          }
          return { result: { page: named(where, out.page ?? ''), attached: out.attached, field: out.field }, label: 'work', outsideText: true }
        },
      }),
      send: defineAction<SendArgs>({
        returns: all({ sent: YES, page: maybe(T), address: T, text: T, notes: z.array(T) }), risk: 'S', args: z.strictObject({ page, n, name }),
        describe: 'Press a button that sends or changes something on the site, or let the site take a list that waits for it. The person sees the site, the account and every value first.',
        summary: (a) => (a.card?.list ? `Let ${a.card.site} take your choice in "${a.card.button}": ${plural(Object.keys(a.card.values).length, 'value')} on the page${a.card.account ? `, as ${a.card.account}` : ''}` : a.card ? `Press "${a.card.button}"${a.card.nth > 0 ? ` (number ${a.card.nth + 1} with this name)` : ''}${a.card.row ? ` beside "${a.card.row.slice(0, 120)}"` : ''} on ${a.card.site}${a.card.account ? ` as ${a.card.account}` : ''}: ${plural(Object.keys(a.card.values).length, 'value')}${a.card.files.length > 0 ? `, ${plural(a.card.files.length, 'file')}` : ''}` : `Press "${a.name}"`),
        refuse: (a) => controlRefusal({ text: a.name }) ?? (a.card ? (refusePage(a.card.address) ?? refusePage(a.card.to) ?? controlRefusal({ text: a.card.button }) ?? (Object.keys(a.card.values).some(isSecret) ? 'N02' : null)) : null),
        outsideFirm: () => true,
        outgoing: (a) => (a.card ? [{ kind: 'address', value: a.card.address }, ...Object.values(a.card.values).map((value) => ({ kind: 'message' as const, value }))] : []),
        // The page has a new name after every look, a button another number, and some sites give each form a new hidden one.
        passing: ['page', 'n', 'hidden'],
        // A filled form sent twice is a mistake. A plain press is not, nor one of many equal buttons: they belong to the rows of a list.
        once: (a) => a.card?.of === 1 && !a.card.list && Object.keys(a.card.values).length + a.card.files.length > 0,
        form: (a) => (a.card?.of === 1 && !a.card.list && a.card.files.length === 0 ? a.card : null),
        toWhom: (a) => (a.card ? reached(a.card.values, a.card.address) : []),
        told: (a) => (a.card ? a.card.values : {}),
        prepare: async (a, ctx) => {
          const { hidden, ...card } = (await p.hands.ask(ctx, whereOf(a.page), 'site.ready', { page: inside(a.page), n: a.n, name: a.name }, readyShape)).value
          return { page: a.page, n: a.n, name: a.name, card, hidden }
        },
        recheck: async (a, ctx) => {
          try { return (await p.hands.ask(ctx, whereOf(a.page), 'site.same', { card: { ...a.card, hidden: a.hidden } }, z.object({ same: z.boolean() }))).value.same ? 'same' : 'changed' } catch (e) { if (e instanceof NotDoneError) return 'changed'; throw e }
        },
        run: async (a, ctx) => {
          if (!a.card) throw new NotDoneError('look-again')
          const where = whereOf(a.page)
          const { value, personal } = await p.hands.ask(ctx, where, 'site.send', { card: { ...a.card, hidden: a.hidden }, most: see.room(ctx) }, seen.extend({ sent: z.literal(true), fresh: z.string().max(20_000).optional() }), { effect: true })
          const proof = siteProof(value.fresh, value.said)
          // It is sent. A file that cannot be fetched afterwards must not turn that into "not sure".
          const out = await see.shown(ctx, where, value, personal, { sent: true }).catch(() => see.shown(ctx, where, { ...value, files: [], note: 'It was sent. A file the site gave could not be kept.' }, personal, { sent: true }))
          return { ...out, ...(proof ? { proof } : {}) }
        },
        check: (a, ctx) => p.hands.lookBack(ctx, whereOf(a.page)),
      }),
    },
  }]
}
