/**
 * Programs on the person's own Windows PC, through Forge Helper. Only programs the person ticked there. Looking,
 * opening and typing send nothing. A press that does something needs a yes to exactly what the window shows then.
 */
import { z } from 'zod'

import type { CommandSender } from './link'
import { controlRefusal, fieldKind, windowRefusal } from './refusals'
import { all, list, N, T, YES } from './gives'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'

const MAX_TEXT = 20_000
const window = z.number().int().describe('The window number from apps.list')
const seen = z.string().regex(/^[0-9a-f]{64}$/).describe('The seen value from the last apps.look')
const key = z.string().max(10).describe('The key of the control, from apps.look')
const name = z.string().max(500)
const lookArgs = z.strictObject({ window })
const openArgs = z.strictObject({ program: z.string().min(1).max(60).describe('A program id from apps.list'), file: z.string().max(240).nullable().describe('Full path of a file to open, or null') })
const typeArgs = z.strictObject({ window, key, seen, field: name.describe('The exact name of the field'), text: z.string().max(MAX_TEXT) })
const clickArgs = z.strictObject({ window, key, seen, control: name.min(1).describe('The exact name of the button') })
const pressArgs = z.strictObject({
  program: z.string().min(1).max(60), title: z.string().max(MAX_TEXT).describe('The title from apps.look'), control: name.min(1).describe('The exact name of the button'),
  filled: z.record(z.string().max(MAX_TEXT), z.string().max(MAX_TEXT)).describe('Exactly the filled value from the last apps.look: the person says yes to this'),
  window, key, seen,
})

const listed = z.object({ programs: z.array(z.string()), windows: z.array(z.object({ program: z.string(), window: z.number().int(), title: z.string() })) })
const looked = z.object({
  program: z.string(), title: z.string(), seen: z.string(), filled: z.record(z.string(), z.string()),
  items: z.array(z.object({ key: z.string(), role: z.string(), name: z.string(), id: z.string(), value: z.string().nullable(), enabled: z.boolean(), press: z.enum(['free', 'yes', 'person', 'never']).nullable(), fileBox: z.boolean(), content: z.boolean() })),
})
const HINT: Record<string, string> = { free: 'apps.click', yes: 'apps.press (needs a yes)', person: 'only the person presses it', never: 'never pressed' }
const HIDDEN = '(hidden)'
const isSecret = (label: string): boolean => fieldKind({ type: 'text', label }) === 'secret'
const TYPED_IN = ['edit', 'document', 'combobox']

async function ask<T>(sender: CommandSender, ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> {
  const out = shape.safeParse(await sender.send(ctx, 'windows', what, args, effect))
  if (out.success) return out.data
  if (effect) throw new Error('unreadable-answer')
  throw new NotDoneError('unreadable-answer')
}

/** `more`: looking at a window by picture (tools-window.ts). */
export function appTools(sender: CommandSender, more: ToolDef['actions'] = {}): ToolDef[] {
  return [{
    id: 'apps', name: 'Your Windows programs', about: 'work a program on the person’s Windows PC', oneAtATime: true,
    actions: {
      list: defineAction({
        returns: all({ programs: z.array(T), windows: list({ program: T, window: N, title: T }) }),
        risk: 'R', describe: 'See which ticked programs and windows are open on this person’s PC.', args: z.strictObject({}), summary: () => 'See which programs are open on your PC',
        run: async (_a, ctx) => ({ result: await ask(sender, ctx, 'apps.list', {}, false, listed), label: 'private', outsideText: true }),
      }),
      open: defineAction({
        returns: all({ started: N }),
        risk: 'D', describe: 'Start a ticked program, with a file from a ticked folder if wanted.', args: openArgs,
        summary: (a) => (a.file ? `Open ${a.file} in ${a.program}` : `Open ${a.program}`),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.open', a, false, z.object({ started: z.number() })), label: 'private', outsideText: false }),
      }),
      look: defineAction({
        returns: all({ program: T, title: T, seen: T, filled: z.record(T, T), items: list({ key: T, role: T, name: T, value: T.optional(), press: T.optional() }) }),
        risk: 'R', describe: 'Read one window: its text, fields and buttons. Passwords, codes and card numbers are hidden, and a sign-in or bank window is not shown.', args: lookArgs, summary: () => 'Look at the window on your PC',
        run: async (a, ctx) => {
          const w = await ask(sender, ctx, 'apps.look', a, false, looked)
          // The helper says no by itself. An older one does not, so it is asked here too, before anything reaches the model.
          if (windowRefusal(w.title)) throw new NotDoneError('private-window')
          const told = (role: string, label: string, value: string | null): string | null => (value && role !== 'document' && isSecret(label) ? HIDDEN : value)
          const documents = new Set(w.items.filter((i) => i.role === 'document').map((i) => i.name.trim()))
          const filled = Object.fromEntries(Object.entries(w.filled).map(([l, v]) => [l, documents.has(l) ? v : told('edit', l, v)!]))
          // Bare layout boxes say nothing and would fill the model's memory.
          const items = w.items.filter((i) => i.name !== '' || i.value || i.press).map(({ key: k, role, name: n, value, enabled, press }) => ({
            key: k, role, name: n, ...(value ? { value: told(role, n, value)! } : {}), ...(enabled ? {} : { off: true }), ...(press ? { press: HINT[press] } : {}), ...(TYPED_IN.includes(role) ? { typeInto: true } : {}),
          }))
          return { result: { program: w.program, title: w.title, seen: w.seen, filled, items }, label: 'private', outsideText: true }
        },
      }),
      type: defineAction({
        returns: all({ typed: YES }),
        risk: 'D', describe: 'Put text in one field, in place of what is there. Look again afterwards: the seen value has changed.', args: typeArgs,
        summary: (a) => `Type in "${a.field || 'the page'}" on your PC`,
        refuse: (a) => (isSecret(a.field) ? 'N02' : null),
        // No "leaving" check: the text stays in a program on this PC, and whatever sends it is a press with its own card.
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.type', a, false, z.object({ typed: z.literal(true) })), label: 'private', outsideText: false }),
      }),
      click: defineAction({
        returns: all({ pressed: T }),
        risk: 'D', describe: 'Press a button that apps.look marks "apps.click". For any other use apps.press.', args: clickArgs,
        summary: (a) => `Press "${a.control}" on your PC`, refuse: (a) => controlRefusal({ text: a.control }),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.click', a, false, z.object({ pressed: z.string() })), label: 'private', outsideText: false }),
      }),
      press: defineAction({
        returns: all({ pressed: T }), passing: ['window', 'key'], passingAfterNo: ['seen'],
        risk: 'S', describe: 'Press a button that does something, such as Send or Save. Look first: the yes covers exactly what the window shows.', args: pressArgs,
        summary: (a) => `Press "${a.control}" in ${a.program} ("${a.title.slice(0, 120)}")`,
        refuse: (a) => controlRefusal({ text: a.control }) ?? (Object.keys(a.filled).some(isSecret) ? 'N02' : null),
        outsideFirm: () => true,
        outgoing: (a) => Object.values(a.filled).map((value) => ({ kind: 'message' as const, value })),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.press', a, true, z.object({ pressed: z.string() })), label: 'private', outsideText: false }),
        cannotCheck: 'What a button did inside a program can only be seen in that program.',
      }),
      ...more,
    },
  }]
}
