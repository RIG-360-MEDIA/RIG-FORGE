/**
 * Programs on the person's own Windows PC, through Forge Helper. Only programs the person ticked there. Looking,
 * opening and typing send nothing. A press that does something needs a yes to exactly what the window shows then.
 */
import { z } from 'zod'

import type { CommandSender } from './link'
import { controlRefusal, fieldKind, windowRefusal } from './refusals'
import { all, list, maybe, N, T, YES } from './gives'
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

const writeArgs = z.strictObject({ window, key, seen, field: name.describe('The exact name of the document'), find: z.string().min(1).max(200).nullable().describe('The words to replace, exactly as they stand and only once in the letter, or null to add at the end'), text: z.string().max(MAX_TEXT) })
const scrollArgs = z.strictObject({ window, key, seen, control: name.describe('Its exact name'), to: z.enum(['down', 'up', 'top', 'end']) })
const fillArgs = z.strictObject({ window, seen, fields: z.array(z.strictObject({ key, field: name.describe('The exact name of the field'), text: z.string().max(MAX_TEXT) })).min(2).max(25) })
const waitArgs = z.strictObject({ window: z.number().int().nullable().describe('The window number, or null for a window that is still to open'), text: z.string().trim().min(2).max(200).describe('Words in its title, or in the window'), gone: z.boolean().default(false).describe('Wait until they are gone'), seconds: z.number().int().min(1).max(40).default(15) })

const listed = z.object({ programs: z.array(z.string()), windows: z.array(z.object({ program: z.string(), window: z.number().int(), title: z.string(), behind: z.boolean().optional() })) })
const looked = z.object({
  program: z.string(), title: z.string(), seen: z.string(), filled: z.record(z.string(), z.string()), behind: z.boolean().optional(),
  items: z.array(z.object({ key: z.string(), role: z.string(), name: z.string(), id: z.string(), value: z.string().nullable(), enabled: z.boolean(), press: z.enum(['free', 'yes', 'person', 'never']).nullable(), fileBox: z.boolean(), content: z.boolean(),
    chosen: z.boolean().optional(), cell: z.boolean().optional(), scrolls: z.boolean().optional(), tip: z.string().optional(), more: z.number().int().optional(), options: z.array(z.string()).nullable().optional() })),
})
const HINT: Record<string, string> = { free: 'apps.click', yes: 'apps.press (needs a yes)', person: 'only the person presses it', never: 'never pressed' }
const HIDDEN = '(hidden)'
const typedOut = z.object({ typed: z.literal(true), now: z.string().nullable().optional() })
const pressedOut = z.object({ pressed: z.string(), now: z.string().nullable().optional() })
/** Left out when there is nothing to say. */
const andNow = <A extends object>(o: A & { now?: string | null }): A & { now?: string } => { const { now, ...rest } = o; return { ...(rest as unknown as A), ...(now ? { now } : {}) } }
const BEHIND = 'A box of the program stands in front of this window. Look at that box first (apps.list shows it): nothing can be pressed or typed here until it is closed.'
/** What a tick or a choice is on a card. "Remember my PIN: ticked" holds no PIN. */
const MARKS: ReadonlySet<string> = new Set(['ticked', 'not ticked', 'partly ticked', 'chosen'])
const holdsSecret = (filled: Record<string, string>): boolean => Object.entries(filled).some(([label, v]) => isSecret(label) && !MARKS.has(v))
const isSecret = (label: string): boolean => fieldKind({ type: 'text', label }) === 'secret'
const TYPED_IN = ['edit', 'document', 'combobox']

async function ask<T>(sender: CommandSender, ctx: ToolContext, what: string, args: unknown, effect: boolean, shape: z.ZodType<T>): Promise<T> {
  const out = shape.safeParse(await sender.send(ctx, 'windows', what, args, effect))
  if (out.success) return out.data
  if (effect) throw new Error('unreadable-answer')
  throw new NotDoneError('unreadable-answer')
}

const WAIT_MS = 1200
/** The window that holds these words, or null. One that does not answer for a moment is only busy. */
async function holds(sender: CommandSender, ctx: ToolContext, at: number | null, text: string): Promise<number | null> {
  const has = (s: string | null): boolean => s !== null && s.toLowerCase().includes(text.toLowerCase())
  const { windows } = await ask(sender, ctx, 'apps.list', {}, false, listed)
  const named = windows.find((w) => (at === null || w.window === at) && has(w.title))
  if (named || at === null) return named?.window ?? null
  if (!windows.some((w) => w.window === at)) return null
  try {
    const w = await ask(sender, ctx, 'apps.look', { window: at }, false, looked)
    if (windowRefusal(w.title)) throw new NotDoneError('private-window')
    return w.items.some((i) => has(i.name) || (!isSecret(i.name) && has(i.value))) ? at : null
  } catch (e) {
    if (e instanceof NotDoneError && /not-answering|window-gone/.test(e.message)) return null
    throw e
  }
}

/** `more`: looking at a window by picture (tools-window.ts). */
export function appTools(sender: CommandSender, more: ToolDef['actions'] = {}): ToolDef[] {
  return [{
    id: 'apps', name: 'Your Windows programs', about: 'work a program on the person’s Windows PC', oneAtATime: true,
    actions: {
      list: defineAction({
        returns: all({ programs: z.array(T), windows: list({ program: T, window: N, title: T, behind: YES.optional().describe('a box of the program stands in front of it') }) }),
        risk: 'R', describe: 'See which ticked programs and windows are open on this person’s PC.', args: z.strictObject({}), summary: () => 'See which programs are open on your PC',
        run: async (_a, ctx) => ({ result: await ask(sender, ctx, 'apps.list', {}, false, listed).then((r) => ({ ...r, windows: r.windows.map(({ behind, ...w }) => ({ ...w, ...(behind ? { behind } : {}) })) })), label: 'private', outsideText: true }),
      }),
      open: defineAction({
        returns: all({ started: N }),
        risk: 'D', describe: 'Start a ticked program, with a file from a ticked folder if wanted.', args: openArgs,
        summary: (a) => (a.file ? `Open ${a.file} in ${a.program}` : `Open ${a.program}`),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.open', a, false, z.object({ started: z.number() })), label: 'private', outsideText: false }),
      }),
      look: defineAction({
        returns: all({ program: T, title: T, seen: T, filled: z.record(T, T), note: T.optional(), items: list({ key: T, role: T, name: T, value: T.optional(), press: T.optional(), chosen: YES.optional(), options: z.array(T).optional().describe('what a dropdown offers'), more: N.optional().describe('rows below that are not listed here'), scrolls: YES.optional(), tip: T.optional() }) }),
        risk: 'R', describe: 'Read one window: its text, fields and buttons. Passwords, codes and card numbers are hidden, and a sign-in or bank window is not shown.', args: lookArgs, summary: () => 'Look at the window on your PC',
        run: async (a, ctx) => {
          const w = await ask(sender, ctx, 'apps.look', a, false, looked)
          // The helper says no by itself. An older one does not, so it is asked here too, before anything reaches the model.
          if (windowRefusal(w.title)) throw new NotDoneError('private-window')
          const told = (role: string, label: string, value: string | null): string | null => (value && role !== 'document' && isSecret(label) ? HIDDEN : value)
          const documents = new Set(w.items.filter((i) => i.role === 'document').map((i) => i.name.trim()))
          const filled = Object.fromEntries(Object.entries(w.filled).map(([l, v]) => [l, documents.has(l) ? v : told('edit', l, v)!]))
          // Bare layout boxes say nothing and would fill the model's memory.
          const items = w.items.filter((i) => i.name !== '' || i.value || i.press).map(({ key: k, role, name: n, value, enabled, press, chosen, cell, scrolls, tip, more: below, options }) => ({
            key: k, role, name: n, ...(value ? { value: told(role, n, value)! } : {}), ...(enabled ? {} : { off: true }), ...(press ? { press: HINT[press] } : {}), ...(TYPED_IN.includes(role) || cell ? { typeInto: true } : {}),
            ...(chosen ? { chosen } : {}), ...(options?.length ? { options } : {}), ...(below ? { more: below } : {}), ...(scrolls ? { scrolls } : {}), ...(tip ? { tip } : {}),
          }))
          return { result: { program: w.program, title: w.title, seen: w.seen, filled, ...(w.behind ? { note: BEHIND } : {}), items }, label: 'private', outsideText: true }
        },
      }),
      type: defineAction({
        returns: all({ typed: YES, now: T.optional().describe('what stands there now, when the program wrote it its own way') }),
        risk: 'D', describe: 'Put text in one field, in place of what is there. In a dropdown: the exact words of one of its options. Look again afterwards: the seen value has changed.', args: typeArgs,
        summary: (a) => `Type in "${a.field || 'the page'}" on your PC`,
        refuse: (a) => (isSecret(a.field) ? 'N02' : null),
        // No "leaving" check: the text stays in a program on this PC, and whatever sends it is a press with its own card.
        run: async (a, ctx) => ({ result: andNow(await ask(sender, ctx, 'apps.type', a, false, typedOut)), label: 'private', outsideText: false }),
      }),
      fill: defineAction({
        returns: all({ filled: list({ field: T, now: T.optional() }), notFilled: list({ field: T, why: T }) }),
        risk: 'D', describe: 'Fill several fields of one window at once, from one apps.look. For more than one field use this and not apps.type.', args: fillArgs,
        summary: (a) => `Fill in ${a.fields.length} fields on your PC: ${a.fields.map((f) => `"${f.field || 'no name'}"`).join(', ').slice(0, 300)}`,
        refuse: (a) => (a.fields.some((f) => isSecret(f.field)) ? 'N02' : null),
        run: async (a, ctx) => {
          const filled: Array<{ field: string; now?: string }> = []
          const notFilled: Array<{ field: string; why: string }> = []
          for (const f of a.fields) {
            ctx.signal?.throwIfAborted()
            try { filled.push(andNow({ field: f.field, now: (await ask(sender, ctx, 'apps.type', { window: a.window, seen: a.seen, ...f }, false, typedOut)).now })) }
            catch (e) { if (!(e instanceof NotDoneError)) throw e; notFilled.push({ field: f.field, why: e.message }) }
          }
          if (filled.length === 0) throw new NotDoneError(notFilled[0]!.why)
          return { result: { filled, notFilled }, label: 'private', outsideText: false }
        },
      }),
      write: defineAction({
        returns: all({ written: YES }),
        risk: 'D', describe: 'Change words in a letter that is open in Word, or add at its end. The rest of the letter stays as it is. Nothing is saved until Save is pressed.', args: writeArgs,
        summary: (a) => (a.find === null ? 'Add to the letter that is open on your PC' : `Change "${a.find.slice(0, 100)}" in the letter that is open on your PC`),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.write', a, false, z.object({ written: z.literal(true) })), label: 'private', outsideText: false }),
      }),
      scroll: defineAction({
        returns: all({ at: N.describe('how far down, 0 to 100') }),
        risk: 'D', describe: 'Move a long list or page that apps.look marks "scrolls". Then look again to see what stands there.', args: scrollArgs,
        summary: (a) => `Scroll "${a.control || 'the page'}" on your PC`,
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.scroll', a, false, z.object({ at: z.number() })), label: 'private', outsideText: false }),
      }),
      wait: defineAction({
        returns: all({ there: YES, window: maybe(N), seconds: N }),
        risk: 'R', describe: 'Wait until a program is ready: a window opens, or words show in it or go away. Better than looking again and again.', args: waitArgs,
        summary: (a) => `Wait until "${a.text}" ${a.gone ? 'is gone' : 'shows'} on your PC`,
        run: async (a, ctx) => {
          const from = Date.now()
          for (;;) {
            ctx.signal?.throwIfAborted()
            const at = await holds(sender, ctx, a.window, a.text)
            const seconds = Math.round((Date.now() - from) / 1000)
            if ((at !== null) !== a.gone) return { result: { there: true, window: at ?? a.window, seconds }, label: 'private', outsideText: false }
            if (seconds >= a.seconds) return { result: { there: false, window: a.window, seconds }, label: 'private', outsideText: false }
            await new Promise((r) => setTimeout(r, WAIT_MS))
          }
        },
      }),
      click: defineAction({
        returns: all({ pressed: T, now: T.optional() }),
        risk: 'D', describe: 'Press a button, tick a box or choose what apps.look marks "apps.click". For any other use apps.press.', args: clickArgs,
        summary: (a) => `Press "${a.control}" on your PC`, refuse: (a) => controlRefusal({ text: a.control }),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.click', a, false, pressedOut).then(andNow), label: 'private', outsideText: false }),
      }),
      press: defineAction({
        returns: all({ pressed: T, now: T.optional() }), passing: ['window', 'key'], passingAfterNo: ['seen'],
        risk: 'S', describe: 'Press a button that does something, such as Send or Save. Look first: the yes covers exactly what the window shows.', args: pressArgs,
        summary: (a) => `Press "${a.control}" in ${a.program} ("${a.title.slice(0, 120)}")`,
        refuse: (a) => controlRefusal({ text: a.control }) ?? (holdsSecret(a.filled) ? 'N02' : null),
        outsideFirm: () => true,
        outgoing: (a) => Object.values(a.filled).map((value) => ({ kind: 'message' as const, value })),
        run: async (a, ctx) => ({ result: await ask(sender, ctx, 'apps.press', a, true, pressedOut).then(andNow), label: 'private', outsideText: false }),
        cannotCheck: 'What a button did inside a program can only be seen in that program.',
      }),
      ...more,
    },
  }]
}
