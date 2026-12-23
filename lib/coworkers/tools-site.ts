/**
 * Working through a website page by page, in the coworker's own browser or in the person's Chrome. Looking and going on run
 * freely. What would change something on the site is stopped by the browser guard and comes back as "stopped"; only
 * `site.send` lets it out, after a yes to a card the program itself read from the page.
 */
import { z } from 'zod'

import { BrowserHands, inside, named, PAGE, whereOf, type Where } from './browser-hands'
import type { CoworkerDb } from './db'
import { keep, openFile } from './files'
import { all, list, maybe, N, T, YES } from './gives'
import { kindNote, pageKind } from './page-kind'
import { controlRefusal, fieldKind, pageRefusal, type RefusalId } from './refusals'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'
import { shortName, SHOWN_CHARS } from './words'
import { compare, sameWords, saidDone, seenBefore } from './browser-memory'

const address = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address').describe('Full web address, starting with https://')
const page = z.string().regex(PAGE).describe('The page name from your last look, such as o-p4k2x')
const n = z.number().int().min(1).max(5000).describe('The number in front of it')
const name = z.string().min(1).max(200).describe('Its words, exactly as they stand after the number')
const values = z.record(z.string().min(1).max(250), z.string().max(20_000)).refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 100, '1 to 100 fields').describe('Field name → value. Ticks are "yes" or "no". Choices exactly as written.')

const cardShape = z.strictObject({
  site: z.string().max(300), address: z.string().max(4000), account: z.string().max(100).nullable(), button: z.string().max(300), method: z.string().max(10), to: z.string().max(8000),
  values: z.record(z.string(), z.string()), files: z.array(z.strictObject({ field: z.string(), name: z.string(), bytes: z.number(), mark: z.string() })), hidden: z.string().max(100),
})
/** What the person says yes to: read from the page by the program, never written by the model. */
export type SiteCard = z.infer<typeof cardShape>
interface SendArgs { page: string; n: number; name: string; card?: SiteCard }

const fileCame = z.object({ name: z.string(), size: z.number().optional(), key: z.string().optional(), why: z.string().optional() })
const seen = z.object({
  page: z.string().nullable(), address: z.string().default(''), title: z.string().default(''), text: z.string().default(''), next: z.number().nullable().default(null), size: z.number().default(0),
  links: z.array(z.string()).default([]), rows: z.number().default(0), password: z.boolean().default(false), code: z.boolean().default(false), robot: z.boolean().default(false), hiddenText: z.boolean().default(false), tooMany: z.boolean().default(false),
  files: z.array(fileCame).default([]), said: z.array(z.object({ type: z.string(), text: z.string() })).default([]), moved: z.boolean().optional(), quietly: z.number().optional(), last: z.boolean().optional(), note: z.string().optional(),
  stopped: z.object({ button: z.string().optional(), n: z.number().nullable().optional(), why: z.string().optional() }).optional(),
  cookies: z.object({ pressed: z.array(z.string()), hidden: z.number() }).optional(),
})
type Seen = z.infer<typeof seen>
const typedShape = seen.partial().extend({ page: z.string(), typed: z.array(z.string()), wrong: z.array(z.string()), changed: z.boolean(), sendsWhileTyping: z.boolean() })
const tableShape = z.object({ columns: z.array(z.string()), rows: z.array(z.array(z.string())), from: z.number(), of: z.number() })

const PAGE_GIVES = all({ page: T, address: T, title: T, kind: T, text: T, next: maybe(N), notes: z.array(T) })
const FILE_PART = 256 * 1024
const isSecret = (label: string): boolean => fieldKind({ label, type: 'text' }) !== 'ordinary'
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

export function siteTools(p: { hands: BrowserHands; db: CoworkerDb; forgeHosts: readonly string[] }): ToolDef[] {
  if (p.forgeHosts.length === 0) throw new Error("Forge's own addresses are needed, so coworkers can be kept off them")
  const refusePage = (a: string): RefusalId | null => pageRefusal(a, p.forgeHosts)
  const room = (ctx: ToolContext): number => Math.max(2_000, (ctx.shown ?? SHOWN_CHARS) - 1_200)

  /** Fetches the first file the site gave and keeps it in the job. A step keeps one file. */
  const takeFiles = async (ctx: ToolContext, where: Where, files: Seen['files']): Promise<Array<Record<string, unknown>>> => {
    const out: Array<Record<string, unknown>> = []
    for (const f of files) {
      if (!f.key) { out.push({ name: f.name, notKept: f.why ?? 'not-given' }); continue }
      if (out.some((o) => o.file)) { out.push({ name: f.name, notKept: 'one-file-at-a-time: press it again by itself' }); continue }
      const parts: Buffer[] = []
      for (let part = 0; part < 200; part++) {
        const { value } = await p.hands.ask(ctx, where, 'site.file', { key: f.key, part, size: FILE_PART }, z.object({ data: z.string(), last: z.boolean() }), { part: `file-${f.key}-${part}` })
        parts.push(Buffer.from(value.data, 'base64'))
        if (value.last) break
      }
      const kept = await keep(p.db, ctx, 'computer', f.name, Buffer.concat(parts))
      out.push(kept.ok ? { file: shortName(kept.file), name: kept.file.name, bytes: kept.file.size } : { name: f.name, notKept: kept.why })
    }
    return out
  }

  /** The same form for every action that shows a page. */
  const shown = async (ctx: ToolContext, where: Where, s: Seen, personal: boolean, more: Record<string, unknown> = {}): Promise<ToolOutcome> => {
    const kind = pageKind({ text: s.text, title: s.title, passwordField: s.password, robotBox: s.robot, rows: s.rows })
    const notes = [
      kindNote(kind),
      s.password || s.code ? 'Passwords and codes are only for the person: ask with person__help.' : null,
      s.stopped ? (s.stopped.why ? 'Stopped: this button sends several things at once. Only the person can press it: ask with person__help.' : `Stopped: "${s.stopped.button}" would change something on the site. Nothing was sent. If that is what is wanted, use site__send.`) : null,
      s.cookies ? (s.cookies.pressed.length > 0 ? `A cookie box was closed with "${s.cookies.pressed[0]}".` : 'A cookie box was hidden. Nothing was accepted.') : null,
      s.moved === false && !s.stopped && s.files.length === 0 ? 'Nothing on the page changed.' : null,
      ...s.said.map((b) => `The page showed a box: "${b.text}"${b.type === 'prompt' ? ' It was closed without an answer.' : ''}`),
      s.hiddenText ? 'Some text here is hidden from people. It was left out.' : null,
      s.tooMany ? 'The page has more buttons and fields than are numbered.' : null,
      s.note ?? null,
    ].filter((x): x is string => x !== null)
    const files = await takeFiles(ctx, where, s.files)
    const before = more.from === undefined && s.address !== '' ? await p.db.tx((q) => seenBefore(q, ctx, s.address)) : null
    const news = before && compare(before.text, s.text)
    return {
      result: {
        ...more, page: s.page ? named(where, s.page) : null, address: s.address, title: s.title, kind,
        ...(before && news === 'same' ? { sameAs: before.step, text: sameWords(before.step) } : { ...(before && news ? { newSince: { step: before.step, lines: news } } : {}), text: s.text }),
        next: s.next, size: s.size, notes, ...(files.length > 0 ? { files } : {}),
      },
      label: where === 'own' && !personal ? 'public' : 'private', outsideText: true, known: [...s.links, ...(s.address ? [s.address] : [])],
      ...(s.address ? { cover: { opened: [{ id: s.address, name: s.title || s.address, kind: 'page' as const, span: { from: 0, to: s.next ?? s.size, of: s.size } }] } } : {}),
    }
  }
  const go = async (ctx: ToolContext, where: Where, what: string, args: Record<string, unknown>): Promise<ToolOutcome> => {
    const { value, personal } = await p.hands.ask(ctx, where, what, { most: room(ctx), ...args }, seen)
    if (value.last) return { result: { last: true, notes: ['This is the last page.'] }, label: where === 'own' && !personal ? 'public' : 'private', outsideText: true }
    return shown(ctx, where, value, personal, args.from ? { from: args.from } : {})
  }
  /** Opening and looking are also how a coworker comes back after the person had the mouse. */
  const back = async (ctx: ToolContext): Promise<{ done?: string }> => { const id = await p.db.tx((q) => saidDone(q, ctx)); return id ? { done: id } : {} }

  return [{
    id: 'site', name: 'Websites', about: 'work through a website: open, read, press, fill in, send, get files', oneAtATime: true,
    actions: {
      open: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ address, browser: z.enum(['own', 'person']).optional().describe('own: your own browser (normal). person: their Chrome, only when their sign-ins there are needed') }),
        describe: 'Open a page to work on it. You get its text; what can be pressed or filled has a number in front.',
        summary: (a) => `Open ${a.address}${a.browser === 'person' ? ' in your Chrome' : ''}`,
        refuse: (a) => refusePage(a.address), outgoing: (a) => [{ kind: 'address', value: a.address }],
        run: async (a, ctx) => {
          if (a.browser !== 'person') await p.hands.bringSignIn(ctx, a.address)
          return go(ctx, a.browser ?? 'own', 'site.open', { address: a.address, ...(await back(ctx)) })
        },
      }),
      look: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, from: z.number().int().min(0).max(1_000_000).optional().describe('Read on from here: the number "next"') }),
        describe: 'Look at the open page again, or read its next part. After the person used the browser, always look first.',
        summary: (a) => `Look at the page${a.from ? ` from ${a.from}` : ' again'}`,
        run: async (a, ctx) => go(ctx, whereOf(a.page), 'site.look', { ...(a.from ? { page: inside(a.page), from: a.from } : {}), ...(await back(ctx)) }),
      }),
      press: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, n, name }),
        describe: 'Press a link, tab or button. Reading and going on works at once. Anything that would change something on the site is stopped and shown to you. A file the site gives is kept in the job.',
        summary: (a) => `Press "${a.name}"`, refuse: (a) => controlRefusal({ text: a.name }),
        run: (a, ctx) => go(ctx, whereOf(a.page), 'site.press', { page: inside(a.page), n: a.n, name: a.name }),
      }),
      type: defineAction({
        returns: all({ page: T, typed: z.array(T), wrong: z.array(T), notes: z.array(T) }), risk: 'D', args: z.strictObject({ page, values }), longText: true,
        describe: 'Fill in fields on the page. Nothing leaves the page yet. Never for passwords, codes or cards.',
        summary: (a) => `Fill in ${plural(Object.keys(a.values).length, 'field')}: ${Object.keys(a.values).join(', ')}`.slice(0, 400),
        refuse: (a) => (Object.keys(a.values).some(isSecret) ? 'N02' : null),
        run: async (a, ctx) => {
          const where = whereOf(a.page)
          const { value: r, personal } = await p.hands.ask(ctx, where, 'site.type', { page: inside(a.page), values: a.values, most: room(ctx) }, typedShape)
          const notes = [
            r.wrong.length > 0 ? 'The page changed or refused some values. See "wrong".' : null,
            r.sendsWhileTyping ? 'The page tried to save while you typed. That was stopped.' : null,
            r.changed ? 'The page changed after typing: use the new numbers.' : null,
          ].filter((x) => x !== null)
          return { result: { page: named(where, r.page), typed: r.typed, wrong: r.wrong, notes, ...(r.changed ? { text: r.text ?? '', next: r.next ?? null } : {}) }, label: where === 'own' && !personal ? 'work' : 'private', outsideText: true }
        },
      }),
      search: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page, values, n, name }),
        describe: 'Search on this site: puts words into the search fields and presses the search button. For looking things up only.',
        summary: (a) => `Search the site for ${Object.values(a.values).map((v) => `"${v}"`).join(', ')}`.slice(0, 400),
        refuse: (a) => controlRefusal({ text: a.name }) ?? (Object.keys(a.values).some(isSecret) ? 'N02' : null),
        outgoing: (a) => Object.values(a.values).map((value) => ({ kind: 'search-words' as const, value })),
        run: (a, ctx) => go(ctx, whereOf(a.page), 'site.search', { page: inside(a.page), values: a.values, n: a.n, name: a.name }),
      }),
      next: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page }), describe: 'Go to the next page of a list. Says so when it was the last one.', summary: () => 'Go to the next page',
        run: (a, ctx) => go(ctx, whereOf(a.page), 'site.next', { page: inside(a.page) }),
      }),
      back: defineAction({
        returns: PAGE_GIVES, risk: 'R', args: z.strictObject({ page }), describe: 'Go back one page. What was typed and not sent is lost.', summary: () => 'Go back one page',
        run: (a, ctx) => go(ctx, whereOf(a.page), 'site.back', {}),
      }),
      table: defineAction({
        returns: all({ columns: z.array(T), rows: z.array(z.array(T)), from: N, of: N }), risk: 'R', args: z.strictObject({ page, table: z.number().int().min(1).max(200).describe('Table 1, 2 …'), from: z.number().int().min(0).max(100_000).optional() }),
        describe: 'Read one table of the page as columns and rows, also when cells are joined.', summary: (a) => `Read table ${a.table}`,
        run: async (a, ctx) => {
          const where = whereOf(a.page)
          const { value: t, personal } = await p.hands.ask(ctx, where, 'site.table', { page: inside(a.page), table: a.table, from: a.from ?? 0, most: 200 }, tableShape)
          let used = JSON.stringify(t.columns).length
          const rows = t.rows.filter((r) => { used += JSON.stringify(r).length + 1; return used < room(ctx) })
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
        describe: 'Press a button that sends or changes something on the site. The person sees the site, the account and every value first.',
        summary: (a) => (a.card ? `Press "${a.card.button}" on ${a.card.site}${a.card.account ? ` as ${a.card.account}` : ''}: ${plural(Object.keys(a.card.values).length, 'value')}${a.card.files.length > 0 ? `, ${plural(a.card.files.length, 'file')}` : ''}` : `Press "${a.name}"`),
        refuse: (a) => controlRefusal({ text: a.name }) ?? (a.card ? (refusePage(a.card.address) ?? refusePage(a.card.to) ?? controlRefusal({ text: a.card.button }) ?? (Object.keys(a.card.values).some(isSecret) ? 'N02' : null)) : null),
        outsideFirm: () => true,
        outgoing: (a) => (a.card ? [{ kind: 'address', value: a.card.address }, ...Object.values(a.card.values).map((value) => ({ kind: 'message' as const, value }))] : []),
        prepare: async (a, ctx) => ({ page: a.page, n: a.n, name: a.name, card: (await p.hands.ask(ctx, whereOf(a.page), 'site.ready', { page: inside(a.page), n: a.n, name: a.name }, cardShape)).value }),
        recheck: async (a, ctx) => {
          try { return (await p.hands.ask(ctx, whereOf(a.page), 'site.same', { card: a.card }, z.object({ same: z.boolean() }))).value.same ? 'same' : 'changed' } catch (e) { if (e instanceof NotDoneError) return 'changed'; throw e }
        },
        run: async (a, ctx) => {
          if (!a.card) throw new NotDoneError('look-again')
          const where = whereOf(a.page)
          const { value, personal } = await p.hands.ask(ctx, where, 'site.send', { card: a.card, most: room(ctx) }, seen.extend({ sent: z.literal(true) }), { effect: true })
          // It is sent. A file that cannot be fetched afterwards must not turn that into "not sure".
          return shown(ctx, where, value, personal, { sent: true }).catch(() => shown(ctx, where, { ...value, files: [], note: 'It was sent. A file the site gave could not be kept.' }, personal, { sent: true }))
        },
        check: (a, ctx) => p.hands.lookBack(ctx, whereOf(a.page)),
      }),
    },
  }]
}
