/** What a coworker gets to see of a page, the same after every step: the text with its numbers, what happened, and files kept in the job. */
import { z } from 'zod'

import { inside, named, type BrowserHands, type Where } from './browser-hands'
import { compare, sameWords, saidDone, seenBefore, stopWaiting, timesSame } from './browser-memory'
import { NOTHING_CHANGED, STOPPED } from './browser-steps'
import { faultNote } from './browser-words'
import type { CoworkerDb } from './db'
import { keep } from './files'
import { all, maybe, N, T, YES } from './gives'
import { kindNote, pageKind } from './page-kind'
import { ours } from './planted'
import type { ToolContext, ToolOutcome } from './tools'
import { shortName, SHOWN_CHARS } from './words'

const fileCame = z.object({ name: z.string(), size: z.number().optional(), key: z.string().optional(), why: z.string().optional() })
export const seen = z.object({
  page: z.string().nullable(), address: z.string().default(''), title: z.string().default(''), text: z.string().default(''), next: z.number().nullable().default(null), size: z.number().default(0),
  links: z.array(z.string()).default([]), rows: z.number().default(0), password: z.boolean().default(false), code: z.boolean().default(false), robot: z.boolean().default(false), hiddenText: z.boolean().default(false), partSilent: z.boolean().default(false), tooMany: z.boolean().default(false), tooLong: z.boolean().default(false),
  end: z.object({ from: z.number(), text: z.string() }).optional(), headings: z.array(z.object({ from: z.number(), title: z.string() })).optional(), more: z.number().optional(),
  files: z.array(fileCame).default([]), said: z.array(z.object({ type: z.string(), text: z.string() })).default([]), moved: z.boolean().optional(), fault: z.string().max(60).optional(), quietly: z.number().optional(), refuses: z.array(z.string().max(500)).max(10).optional(), last: z.boolean().optional(), note: z.string().optional(),
  stopped: z.object({ list: z.boolean().optional(), button: z.string().optional(), n: z.number().nullable().optional(), why: z.string().optional() }).optional(),
  cookies: z.object({ pressed: z.array(z.string()), hidden: z.number() }).optional(),
})
export type Seen = z.infer<typeof seen>
export const PAGE_GIVES = all({ page: T, address: T, title: T, kind: T, text: T, next: maybe(N), notes: z.array(T) })
/** Of a list that may be at its end. */
export const NEXT_GIVES = z.union([PAGE_GIVES, all({ last: YES, notes: z.array(T) })])
export const FILE_PART = 256 * 1024

/** The start, what was left out with its headings, and the end, as one text. The program writes the two lines in brackets. */
export function wholeText(s: Pick<Seen, 'text' | 'next' | 'end' | 'headings' | 'more'>): string {
  if (!s.end || s.next === null || s.end.from <= s.next) return `${s.text}${s.end?.text ?? ''}`
  const heads = s.headings ?? []
  const list = heads.length > 0 ? ` Its headings, each with the number to read from:\n${heads.map((h) => `- from ${h.from}: ${h.title}`).join('\n')}${s.more ? `\n- and ${s.more} smaller ones` : ''}\n` : ' '
  return `${s.text.trimEnd()}\n\n[… ${s.end.from - s.next} characters in the middle are not shown here.${list}Read them with site__look and "from". The end of the page follows. …]\n\n${s.end.text}`
}

/** What was really shown of it: from where to where, and the end by itself. */
export const spansOf = (s: Pick<Seen, 'next' | 'size' | 'end'>, from: number): Array<{ from: number; to: number; of: number }> => [
  { from, to: Math.max(from, s.next ?? s.size), of: s.size }, ...(s.end && s.next !== null && s.end.from > s.next ? [{ from: s.end.from, to: s.size, of: s.size }] : []),
]

export class SiteAnswers {
  constructor(private readonly p: { hands: BrowserHands; db: CoworkerDb }) {}

  room(ctx: ToolContext): number { return Math.max(2_000, (ctx.shown ?? SHOWN_CHARS) - 1_200) }

  /** Fetches the first file the site gave and keeps it in the job. A step keeps one file. */
  private async takeFiles(ctx: ToolContext, where: Where, files: Seen['files']): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = []
    for (const f of files) {
      if (!f.key) { out.push({ name: f.name, notKept: f.why ?? 'not-given' }); continue }
      if (out.some((o) => o.file)) { out.push({ name: f.name, notKept: 'one-file-at-a-time: press it again by itself' }); continue }
      const parts: Buffer[] = []
      for (let part = 0; part < 200; part++) {
        const { value } = await this.p.hands.ask(ctx, where, 'site.file', { key: f.key, part, size: FILE_PART }, z.object({ data: z.string(), last: z.boolean() }), { part: `file-${f.key}-${part}` })
        parts.push(Buffer.from(value.data, 'base64'))
        if (value.last) break
      }
      const kept = await keep(this.p.db, ctx, 'computer', f.name, Buffer.concat(parts))
      out.push(kept.ok ? { file: shortName(kept.file), name: kept.file.name, bytes: kept.file.size } : { name: f.name, notKept: kept.why })
    }
    return out
  }

  /** The same form for every action that shows a page. */
  async shown(ctx: ToolContext, where: Where, s: Seen, personal: boolean, more: Record<string, unknown> = {}, first: readonly string[] = []): Promise<ToolOutcome> {
    const text = wholeText(s)
    const kind = pageKind({ text: s.text, title: s.title, passwordField: s.password, robotBox: s.robot, rows: s.rows })
    const notes = [
      ...first,
      s.fault ? faultNote(s.fault, more.sent === true) : null,
      s.fault ? null : kindNote(kind),
      s.password || s.code ? ours('Passwords and codes are only for the person: ask with person__help.') : null,
      s.stopped ? (s.stopped.why === 'new-window' ? `${STOPPED}this button sends from a new window of its own, and what is in it cannot be shown to the person first. Nothing was sent. Only the person can press it: ask with person__help.` : s.stopped.why ? `${STOPPED}this button sends several things at once. Only the person can press it: ask with person__help.` : s.stopped.list ? `${STOPPED}the site wants "${s.stopped.button}" sent to it before it goes on. Nothing was sent. If that is wanted, use site__send with the number of this list.` : `${STOPPED}"${s.stopped.button}" would change something on the site. Nothing was sent. If that is what is wanted, use site__send.`) : null,
      s.cookies ? (s.cookies.pressed.length > 0 ? `A cookie box was closed with "${s.cookies.pressed[0]}".` : 'A cookie box was hidden. Nothing was accepted.') : null,
      s.refuses?.length ? `The form does not take these fields as they stand: ${s.refuses.map((x) => `"${x}"`).join('; ')}. Put them right first.` : null,
      s.moved === false && !s.stopped && s.files.length === 0 ? NOTHING_CHANGED : null,
      ...s.said.map((b) => `The page showed a box: "${b.text}"${b.type === 'prompt' ? ' It was closed without an answer.' : ''}`),
      s.hiddenText ? 'Some text here is hidden from people. It was left out.' : null,
      s.partSilent ? 'One part of this page, from another site, does not answer. It is missing here.' : null,
      s.tooMany ? 'The page has more buttons and fields than are numbered.' : null,
      s.tooLong ? 'The page is so long that its last part could not be read at all. Search on it, or open a narrower page.' : null,
      s.note ?? null,
    ].filter((x): x is string => x !== null)
    const files = await this.takeFiles(ctx, where, s.files)
    const before = more.from === undefined && s.address !== '' ? await this.p.db.tx((q) => seenBefore(q, ctx, s.address)) : null
    const news = before && compare(before.text, text, before.size === s.size)
    const same = more.from === undefined && s.address !== '' && (!before || news === 'same') ? await this.p.db.tx((q) => timesSame(q, ctx, s.address, { text, size: s.size })) : 0
    // The first look of this job, at a page another one of them waited for.
    const stands = before ? null : stopWaiting(same)
    return {
      result: {
        ...more, page: s.page ? named(where, s.page) : null, address: s.address, title: s.title, kind,
        ...(before && news === 'same' ? { sameAs: before.step, text: sameWords(before.step, s.next === null, same) } : { ...(before && news ? { newSince: { step: before.step, lines: news } } : {}), text }),
        next: s.next, size: s.size, notes: stands ? [stands, ...notes] : notes, ...(files.length > 0 ? { files } : {}),
      },
      label: where === 'own' && !personal ? 'public' : 'private', outsideText: true, known: [...s.links, ...(s.address ? [s.address] : [])],
      ...(s.address ? { cover: { opened: spansOf(s, Number(more.from ?? 0)).map((span) => ({ id: s.address, name: s.title || s.address, kind: 'page' as const, span })) } } : {}),
    }
  }
  async go(ctx: ToolContext, where: Where, what: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const { value, personal } = await this.p.hands.ask(ctx, where, what, { most: this.room(ctx), ...args }, seen)
    if (value.last) return { result: { last: true, notes: ['This is the last page.'] }, label: where === 'own' && !personal ? 'public' : 'private', outsideText: true }
    return this.shown(ctx, where, value, personal, args.from ? { from: args.from } : {})
  }
  /** Opening and looking are also how a coworker comes back after the person had the mouse. */
  async back(ctx: ToolContext): Promise<{ done?: string }> { const id = await this.p.db.tx((q) => saidDone(q, ctx)); return id ? { done: id } : {} }
}
