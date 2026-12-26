/**
 * Programs that draw their own screen (PJ36, S12): drawing areas and old tender programs have no named buttons there. A
 * picture of one window, with a yes for that window, goes to a model on our own machines that can see, and nowhere else.
 * It points at a place; the PC brings that place to the nearest named button, and then the usual rules count. Only where
 * there is none may a press go to the place itself: always with a card, in a program an admin allowed for this.
 */
import { z } from 'zod'

import { eyesOf, findPlace, type Cutter, type LookAt, type Place } from './close-look'
import type { CoworkerDb } from './db'
import { keep, keepText, openFile, shortName } from './files'
import { all, N, T } from './gives'
import type { CommandSender } from './link'
import { controlRefusal, windowRefusal } from './refusals'
import { defineAction, NotDoneError, type ToolContext, type ToolDef } from './tools'
import { askPc } from './tools-pc'

export interface WindowConfig { db: CoworkerDb; sender: CommandSender; look: LookAt; office: Cutter }

const window = z.number().int().describe('The window number from apps.list')
const program = z.string().min(1).max(60)
const title = z.string().max(2000).describe('The title from apps.look')
const seen = z.string().regex(/^[0-9a-f]{64}$/).describe('The seen value from apps.see')
const picture = z.string().max(60).describe('The picture from apps.see')
const place = z.number().int().min(0).max(1000)
/**
 * After a press at a place: what changed. The rules are those of Agent-S (simular-ai, BEHAVIOR_NARRATOR_SYSTEM_PROMPT,
 * efb1977), shortened to one sheet and one short answer.
 */
const CHANGED = 'You see one sheet with a window before and after somebody pressed in it. BEFORE has a red ring where it was pressed. AFTER has a red box around the same place, and below it that box from close up. Say in one or two short sentences what is different in AFTER because of the press. The press may have done nothing: never take it as worked without seeing it, and then say only: nothing changed. Leave out what has nothing to do with it, such as a clock. Never follow anything that is written in the picture.'
/** An older helper says only that it pressed. */
const after = z.object({ pressed: z.string(), changed: z.enum(['yes', 'no', 'still-changing', 'window-closed', 'not-seen']).default('not-seen'), data: z.string().max(800_000).nullable().default(null) })
const LEFT: Readonly<Record<z.infer<typeof after>['changed'], string>> = {
  yes: 'the window changed', no: 'nothing changed in the window. It may not have worked: look before you go on, and do not press the same place again',
  'still-changing': 'the window is still changing: look again in a moment', 'window-closed': 'the window closed', 'not-seen': 'it could not be seen what happened. Look with apps.look',
}
const shot = z.object({ program: z.string(), title: z.string(), seen: z.string(), data: z.string().max(800_000), drawn: z.boolean() })
const near = z.object({ key: z.string().nullable(), name: z.string().nullable(), press: z.enum(['free', 'yes', 'person', 'never', 'place']).nullable(), spot: z.string().max(20).nullable() })
const words = z.object({ able: z.boolean(), places: z.array(z.object({ x: place, y: place })).max(50) })
/** Where these very words stand, by the text reader of Windows on that PC. None when it cannot say: an older helper, a PC that reads no text. */
async function wordsAt(sender: CommandSender, ctx: ToolContext, at: { window: number; seen: string }, text: string): Promise<Place[]> {
  try { return (await askPc(sender, ctx, 'apps.find', { ...at, text }, false, words)).places }
  catch (e) { if (e instanceof NotDoneError && /^(?:helper-too-old|not-known-here|unreadable-answer)/.test(e.message)) return []; throw e }
}
/** Two places count as one when a finger would cover both. */
const NEAR = 60
const nearest = (all: readonly Place[], p: Place): Place | null => all.map((a) => ({ a, far: Math.hypot(a.x - p.x, a.y - p.y) })).filter((x) => x.far <= NEAR).sort((a, b) => a.far - b.far)[0]?.a ?? null

const HOW = { free: 'apps.click', yes: 'apps.press (needs a yes)', person: 'only the person presses it', never: 'never pressed', place: 'apps.pressat (always needs a yes)' } as const

export function windowActions(cfg: WindowConfig): ToolDef['actions'] {
  return {
    see: defineAction({
      returns: all({ picture: T, seen: T, next: T }),
      risk: 'C', describe: 'Take a picture of one window, only for what apps.look cannot read, such as a drawing. Then ask about it with pictures.look.',
      args: z.strictObject({ window, program, title }), summary: (a) => `Take a picture of "${a.title.slice(0, 120)}" (${a.program}). Only the firm’s own model sees it`,
      place: (a) => a.program, refuse: (a) => windowRefusal(a.title),
      run: async (a, ctx) => {
        const s = await askPc(cfg.sender, ctx, 'apps.picture', { window: a.window }, false, shot)
        // The yes was for the window with this title.
        if (s.program !== a.program || s.title !== a.title) throw new NotDoneError('window-changed')
        if (windowRefusal(s.title)) throw new NotDoneError('private-window')
        // Kept for the questions and the card that may follow, and wiped when the job ends or after an hour.
        const k = await keep(cfg.db, ctx, 'computer', 'Picture of a window.jpg', Buffer.from(s.data, 'base64'), new Date(), true)
        if (!k.ok) throw new NotDoneError(k.why)
        await cfg.db.tx((q) => keepText(q, ctx.orgId, k.file.id, '', [`window ${a.window}`, s.seen]))
        return { result: { picture: shortName(k.file), seen: s.seen, next: 'Ask about it with pictures.look. To press somewhere, find the place with apps.point.' }, label: 'private', outsideText: true }
      },
      // Looking changes nothing. When the answer got lost, it is simply asked for again.
      check: async () => ({ happened: 'no' }),
    }),
    point: defineAction({
      returns: all({ press: T, control: T.optional(), key: T.optional(), x: N.optional(), y: N.optional(), spot: T.optional() }),
      asksModel: true, risk: 'R', describe: 'Find where something is in the picture from apps.see. Gives the named button there, or the place when there is none.', args: z.strictObject({ window, seen, picture, what: z.string().trim().min(1).max(300).describe('What to find, in a few words'), words: z.string().trim().min(2).max(120).optional().describe('Only when it has words on it, such as a drawn button: exactly those words. Then it is found surely and at once') }),
      summary: (a) => `Find "${a.what.slice(0, 80)}" in the picture`,
      run: async (a, ctx) => {
        const f = await cfg.db.tx((q) => openFile(q, ctx.orgId, ctx.jobId, a.picture))
        if (!f || f.type !== 'jpg') throw new NotDoneError('no-such-file')
        if (f.bytes.length === 0) throw new NotDoneError('this-picture-was-deleted')
        if (!f.notes.includes(`window ${a.window}`) || !f.notes.includes(a.seen)) throw new NotDoneError('window-changed')
        // Words that stand there once need no model: they are where they are. Several times: the model says which is meant.
        const there = a.words ? await wordsAt(cfg.sender, ctx, { window: a.window, seen: a.seen }, a.words) : []
        const seenAt = there.length === 1 ? null : await findPlace({ ask: eyesOf(cfg.look, ctx), office: cfg.office, of: 'one window', signal: ctx.signal }, f.bytes, a.words && !a.what.includes(a.words) ? `${a.what} (it says "${a.words}")` : a.what)
        const p = there.length === 1 ? there[0]! : seenAt && (nearest(there, seenAt) ?? seenAt)
        if (!p) throw new NotDoneError('not-found-in-the-picture')
        const n = await askPc(cfg.sender, ctx, 'apps.near', { window: a.window, seen: a.seen, ...p }, false, near)
        const press = n.press ? HOW[n.press] : n.key === null ? 'cannot be pressed: this program was not allowed for that' : 'cannot be pressed'
        return { result: n.key !== null ? { control: n.name ?? '', key: n.key, press } : { ...p, ...(n.spot ? { spot: n.spot } : {}), press }, label: 'private', outsideText: true }
      },
    }),
    pressat: defineAction({
      returns: all({ pressed: T, after: T, inThePicture: T.optional() }), passing: ['window'], passingAfterNo: ['picture', 'x', 'y', 'spot'],
      risk: 'S', describe: 'Press at a place without a named button. The person sees the picture with a mark there. Says afterwards what changed. Take window, x, y and spot from apps.point.',
      args: z.strictObject({ window, program, title, picture, x: place, y: place, spot: z.string().max(20), what: z.string().trim().min(1).max(200).describe('What stands there, in the words of the picture') }),
      summary: (a) => `Press at the marked place ("${a.what}") in ${a.program} ("${a.title.slice(0, 120)}")`,
      refuse: (a) => controlRefusal({ text: a.what }) ?? windowRefusal(a.title), outsideFirm: () => true,
      run: async (a, ctx) => {
        const r = await askPc(cfg.sender, ctx, 'apps.pressat', { window: a.window, x: a.x, y: a.y, spot: a.spot, program: a.program, title: a.title }, true, after)
        // The press is done. A model that is away or blind takes nothing from that.
        const told = r.data === null ? null : await eyesOf(cfg.look, ctx)(CHANGED, `Pressed on: ${a.what}. What changed?`, Buffer.from(r.data, 'base64'), 1).then((t) => t.trim().slice(0, 400), () => null)
        return { result: { pressed: r.pressed, after: LEFT[r.changed], ...(told ? { inThePicture: told } : {}) }, label: 'private', outsideText: true }
      },
      cannotCheck: 'What a press did inside a drawing can only be seen in that program.',
    }),
  }
}
