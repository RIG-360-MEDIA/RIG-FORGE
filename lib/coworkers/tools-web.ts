/** Searching the web and reading public pages, from Forge's side: no sign-ins, only checked public addresses (T01, T02). */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import type { KeptPages } from './kept'
import { pageOpener, type Fetcher, type PdfReader } from './open-page'
import { OutboundError } from './outbound'
import { placesOf, restOf, type Heading } from './page-outline'
import { pageText } from './page-text'
import { lawsIn } from './law'
import { ours } from './planted'
import type { AskReader } from './reader'
import { pageRefusal } from './refusals'
import { all, list, maybe, N, T } from './gives'
import { partEnd, SHOWN_CHARS } from './words'
import { defineAction, NotDoneError, type ToolDef } from './tools'
import { wasSeen } from './page-kind'
import { andShorter, withoutTail } from './web-address'
import { askPageAction } from './web-ask'
import { checkAction } from './web-check'
import { copiesFrom, withCopies } from './web-copies'
import { findAction } from './web-find'

export { decodePage, type Fetcher } from './open-page'
export interface Found { title: string; address: string; about: string; date: string | null }
export type SearchKind = 'web' | 'news' | 'images'
/** One search service. Another can be put in its place without touching the tool. */
export type SearchService = (words: string, kind: SearchKind, signal: AbortSignal) => Promise<Found[]>

const PAGE_CHARS = 11_000
const LONG_PAGE = ours('This page is long. Reading it part by part takes a round for each part: look for words in it with "find", or ask it your questions with web__ask.')
const NOWHERE = ours('Reading on will not bring them. Try another word for it, or say that it is not there.')
const OLD_LAW = ours('This is the text of a law. Before you use it, search once whether it was repealed or replaced by a newer one.')
const AROUND = ours('To read more around a place, ask again with its "from" and without "find".')
const MAX_RESULTS = 10
/** Fewer than this, and the second page is asked for too. */
const FEW = 8
const webAddress = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address')

const searxAnswer = z.object({
  results: z.array(z.object({ url: z.string(), title: z.string().nullish(), content: z.string().nullish(), publishedDate: z.string().nullish(), img_src: z.string().nullish() })),
  unresponsive_engines: z.array(z.unknown()).nullish(),
})
/** The news lists of the free engines were empty for every question we tried; the web search of the last month was not. */
const CATEGORY: Record<SearchKind, Record<string, string>> = { web: { categories: 'general' }, news: { categories: 'general', time_range: 'month' }, images: { categories: 'images' } }

/** SearXNG: a free search service RIG runs itself. `fetcher` may reach that one machine and nothing else. */
export function searxng(base: string, fetcher: Fetcher): SearchService {
  const page = async (words: string, kind: SearchKind, signal: AbortSignal, no: number): Promise<Found[]> => {
    const u = new URL('search', base.endsWith('/') ? base : `${base}/`)
    u.search = new URLSearchParams({ q: words, format: 'json', ...CATEGORY[kind], safesearch: '1', ...(no > 1 ? { pageno: String(no) } : {}) }).toString()
    const res = await fetcher(u.href, { signal, maxRedirects: 0, timeoutMs: 20_000 })
    if (res.status !== 200) throw new NotDoneError('search-not-working')
    let raw: unknown
    try { raw = JSON.parse(res.body.toString('utf8')) } catch { throw new NotDoneError('search-not-working') }
    const answer = searxAnswer.safeParse(raw)
    if (!answer.success) throw new NotDoneError('search-not-working')
    // Nothing found because nobody could be asked is not "nothing found".
    if (answer.data.results.length === 0 && (answer.data.unresponsive_engines?.length ?? 0) > 0) throw new NotDoneError('search-not-working')
    return answer.data.results.map((r) => ({ title: r.title ?? '', address: withoutTail(r.url), about: r.content ?? '', date: r.publishedDate ?? null }))
  }
  return async (words, kind, signal) => {
    const first = await page(words, kind, signal, 1)
    if (first.length === 0 || first.length >= FEW) return first
    const more = await page(words, kind, signal, 2).catch((e: unknown) => { if (signal.aborted) throw e; return [] })
    return [...new Map([...first, ...more].reverse().map((f) => [f.address, f])).values()].reverse()
  }
}

const clean = (s: string, max: number): string => pageText(s, 'https://x.invalid/').text.replace(/\s+/g, ' ').slice(0, max)

export interface WebToolsConfig {
  search: SearchService
  fetcher: Fetcher
  forgeHosts: readonly string[]
  /** Keeps every page that was read. Without it nothing can be checked afterwards. */
  kept?: KeptPages
  readPdf?: PdfReader
  /** The address of a service that keeps old pages. null: no copies. */
  copiesUrl?: string | null
  /** The reader without tools. */
  ask?: AskReader
  /** For research in rounds: what earlier rounds of this job found. */
  db?: CoworkerDb
  /** How long one round may read. */
  findMs?: number
}

export function webTools(o: WebToolsConfig): ToolDef[] {
  if (o.forgeHosts.length === 0) throw new Error("Forge's own addresses are needed, so coworkers can be kept off them")
  const usable = (a: string): boolean => webAddress.safeParse(a).success && pageRefusal(a, o.forgeHosts) === null
  const live = pageOpener({ fetcher: o.fetcher, readPdf: o.readPdf, usable })
  const opener = withCopies(live, o.copiesUrl ? copiesFrom({ base: o.copiesUrl, fetcher: o.fetcher, readPdf: o.readPdf, usable, now: o.kept?.now }) : null)
  /** What a search gives that may be opened, each address once. */
  const searched = async (words: string, kind: SearchKind, signal: AbortSignal): Promise<Array<{ title: string; address: string; about: string; date: string | null }>> => {
    const found = await o.search(words, kind, signal).catch((e: unknown) => { throw e instanceof OutboundError ? new NotDoneError('search-not-working') : e })
    const seen = new Set<string>()
    return found.filter((r) => usable(r.address) && !seen.has(r.address) && seen.add(r.address)).slice(0, MAX_RESULTS).map((r) => ({ title: clean(r.title, 200), address: r.address, about: clean(r.about, 400), date: r.date }))
  }
  return [{
    id: 'web', name: 'Web', about: 'search the web and read pages',
    actions: {
      search: defineAction({
        returns: all({ results: list({ title: T, address: T, about: T, date: maybe(T), read: T.optional().describe('its short name, if this job read it') }) }),
        risk: 'R', describe: 'Search the web. Gives titles, addresses and a short text for each. Open the page before you rely on it.',
        args: z.strictObject({ words: z.string().trim().min(1).max(300), kind: z.enum(['web', 'news', 'images']).default('web') }),
        summary: (a) => `Search the web for "${a.words}"`,
        outgoing: (a) => [{ kind: 'search-words', value: a.words }],
        run: async (a, ctx) => {
          const results = await searched(a.words, a.kind, ctx.signal)
          if (results.length > 0 && o.kept) {
            const [read, before] = [await o.kept.readBefore(ctx, results.map((r) => r.address)), await o.kept.foundBefore(ctx, results.map((r) => r.address))]
            const fresh = results.filter((r) => !before.has(r.address)).length
            const marked = results.map((r) => ({ ...r, ...(read.has(r.address) ? { read: read.get(r.address) } : {}) }))
            return { result: { results: marked, ...(before.size > 0 ? { note: fresh === 0 ? 'Nothing new: earlier searches of this job already gave all of these. Stop searching for this, or use quite different words.' : `${fresh} of these ${results.length} are new.` } : {}) }, label: 'public', outsideText: true, known: andShorter(results.map((r) => r.address)) }
          }
          return { result: results.length > 0 ? { results } : { results, note: 'Nothing found.' }, label: 'public', outsideText: true, known: andShorter(results.map((r) => r.address)) }
        },
      }),
      read: defineAction({
        returns: all({ page: maybe(T).describe('its short name: P1, P2 …'), address: T, title: T, kind: T.describe('page, or what the site showed instead'), text: T, links: list({ n: N, address: T }), next: maybe(N), rest: list({ title: T, from: N }).optional().describe('headings after this part'), notes: z.array(T) }),
        // The pages of a scan are read by a model, and that takes longer than opening a page.
        asksModel: true, risk: 'R', describe: 'Read a public web page as text. A long page comes in parts, with the headings of the rest: ask again with the "from" of the part you need, or with the words to "find" in it. Links are numbered.',
        args: z.strictObject({ address: webAddress, from: z.number().int().min(0).max(5_000_000).default(0), find: z.string().trim().min(2).max(100).optional().describe('Words to look for in the whole page, such as "Table I": shows every place where they stand') }),
        summary: (a) => (a.find ? `Look for "${a.find}" in ${a.address}` : `Read ${a.address}`),
        prepare: async (a, ctx) => (o.kept ? { ...a, address: await o.kept.asSeen(ctx, a.address) } : a),
        refuse: (a) => pageRefusal(a.address, o.forgeHosts),
        outgoing: (a) => [{ kind: 'address', value: a.address }],
        run: async (a, ctx) => {
          // Reading on stays in the copy that was begun: the page may have changed since, and it need not be asked twice.
          const begun = (a.from > 0 || a.find) && o.kept ? await o.kept.find(ctx, a.address) : null
          const p = begun ?? await opener(a.address, ctx.signal, ctx)
          const kept = begun ? { page: begun.page, same: null } : (await o.kept?.keep(ctx, a.address, p)) ?? null
          const linksIn = (t: string) => p.links.filter((l) => t.includes(`[${l.n}]`))
          if (a.find && wasSeen(p.kind)) {
            const { text, found } = placesOf(p.text, a.find)
            const notes = found === 0 ? [`These words stand nowhere in this page: all ${p.text.length} letters of it were looked through.`, NOWHERE] : [`These words stand in ${found} place${found === 1 ? '' : 's'}.`, AROUND]
            return { result: { ...(o.kept ? { page: kept?.page ?? null } : {}), address: p.address, title: p.title, kind: p.kind, text, links: [], next: null, notes }, label: 'public', outsideText: true, known: andShorter([p.address]) }
          }
          // The links take room too. A part with its links is never longer than what the coworker is shown.
          let size = PAGE_CHARS
          // With the first part go the headings of what follows, so that the right part can be opened at once.
          const restAt = (end: number): Heading[] => (a.from === 0 && end < p.text.length ? restOf(p.text, end) : [])
          const most = (ctx.shown ?? SHOWN_CHARS) - 700 - p.title.length
          const extra = (n: number): number => { const stop = partEnd(p.text, a.from, n); return JSON.stringify([linksIn(p.text.slice(a.from, stop)), restAt(stop)]).length }
          while (size > 1000 && size + extra(size) > most) size = Math.max(1000, Math.floor(size * 0.8))
          const end = partEnd(p.text, a.from, size)
          const text = p.text.slice(a.from, end)
          const next = end < p.text.length ? end : null
          const links = linksIn(text)
          const rest = restAt(end)
          const notes = [...(p.text.length > 4 * PAGE_CHARS && next !== null ? [LONG_PAGE] : []), ...(a.from === 0 && lawsIn(p.title).length > 0 ? [OLD_LAW] : []), ...p.notes.filter((n) => a.from === 0 || !n.startsWith('Very little')), ...(kept?.same ? [`This page says exactly the same as ${kept.same}. It is not a second source.`] : [])]
          return { result: { ...(o.kept ? { page: kept?.page ?? null } : {}), address: p.address, title: p.title, kind: p.kind, text, links, next, ...(rest.length > 0 ? { rest } : {}), notes }, label: 'public', outsideText: true, known: andShorter([p.address, ...links.map((l) => l.address)]), cover: !wasSeen(p.kind) ? {} : { opened: [{ id: a.address, name: p.title || a.address, kind: 'page', span: { from: a.from, to: a.from + text.length, of: p.text.length } }] } }
        },
      }),
      ...(o.kept && o.ask ? { ask: askPageAction({ kept: o.kept, opener, ask: o.ask, webAddress, refuse: (a) => pageRefusal(a, o.forgeHosts) }) } : {}),
      ...(o.kept && o.ask && o.db ? { find: findAction({ db: o.db, kept: o.kept, opener, ask: o.ask, search: (words, signal) => searched(words, 'web', signal), readMs: o.findMs }) } : {}),
      ...(o.kept ? { check: checkAction({ kept: o.kept, opener: live, ask: o.ask ?? null }) } : {}),
    },
  }]
}
