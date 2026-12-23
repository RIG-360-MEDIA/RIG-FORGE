/** Searching the web and reading public pages, from Forge's side: no sign-ins, only checked public addresses (T01, T02). */
import { z } from 'zod'

import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import { pageText } from './page-text'
import { pageRefusal } from './refusals'
import { all, list, maybe, N, T } from './gives'
import { partEnd, SHOWN_CHARS } from './words'
import { defineAction, NotDoneError, type ToolDef } from './tools'

export type Fetcher = (address: string, req?: OutboundRequest) => Promise<OutboundResponse>
export interface Found { title: string; address: string; about: string; date: string | null }
export type SearchKind = 'web' | 'news' | 'images'
/** One search service. Another can be put in its place without touching the tool. */
export type SearchService = (words: string, kind: SearchKind, signal: AbortSignal) => Promise<Found[]>

const PAGE_CHARS = 11_000
const MAX_RESULTS = 10
const webAddress = z.string().max(2000).refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'a full web address')

const searxAnswer = z.object({
  results: z.array(z.object({ url: z.string(), title: z.string().nullish(), content: z.string().nullish(), publishedDate: z.string().nullish(), img_src: z.string().nullish() })),
})
const CATEGORY: Record<SearchKind, string> = { web: 'general', news: 'news', images: 'images' }

/** SearXNG: a free search service RIG runs itself. `fetcher` may reach that one machine and nothing else. */
export function searxng(base: string, fetcher: Fetcher): SearchService {
  return async (words, kind, signal) => {
    const u = new URL('search', base.endsWith('/') ? base : `${base}/`)
    u.search = new URLSearchParams({ q: words, format: 'json', categories: CATEGORY[kind], safesearch: '1' }).toString()
    const res = await fetcher(u.href, { signal, maxRedirects: 0, timeoutMs: 20_000 })
    if (res.status !== 200) throw new NotDoneError('search-not-working')
    let raw: unknown
    try { raw = JSON.parse(res.body.toString('utf8')) } catch { throw new NotDoneError('search-not-working') }
    const answer = searxAnswer.safeParse(raw)
    if (!answer.success) throw new NotDoneError('search-not-working')
    return answer.data.results.map((r) => ({ title: r.title ?? '', address: r.url, about: r.content ?? '', date: r.publishedDate ?? null }))
  }
}

/** The page's own letters: what the server says, else what the page says, else UTF-8. */
export function decodePage(body: Buffer, contentType: string): string {
  const said = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1]
  try {
    return new TextDecoder(said ?? 'utf-8').decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}

const clean = (s: string, max: number): string => pageText(s, 'https://x.invalid/').text.replace(/\s+/g, ' ').slice(0, max)
const WHY: Partial<Record<OutboundError['why'], string>> = { 'not-found': 'no-such-site', 'too-large': 'page-too-large', timeout: 'page-too-slow', 'inside-address': 'inside-address' }

export function webTools(o: { search: SearchService; fetcher: Fetcher; forgeHosts: readonly string[] }): ToolDef[] {
  if (o.forgeHosts.length === 0) throw new Error("Forge's own addresses are needed, so coworkers can be kept off them")
  const usable = (a: string): boolean => webAddress.safeParse(a).success && pageRefusal(a, o.forgeHosts) === null
  return [{
    id: 'web', name: 'Web', about: 'search the web and read pages',
    actions: {
      search: defineAction({
        returns: all({ results: list({ title: T, address: T, about: T, date: maybe(T) }) }),
        risk: 'R', describe: 'Search the web. Gives titles, addresses and a short text for each. Open the page before you rely on it.',
        args: z.strictObject({ words: z.string().trim().min(1).max(300), kind: z.enum(['web', 'news', 'images']).default('web') }),
        summary: (a) => `Search the web for "${a.words}"`,
        outgoing: (a) => [{ kind: 'search-words', value: a.words }],
        run: async (a, ctx) => {
          let found: Found[]
          try {
            found = await o.search(a.words, a.kind, ctx.signal)
          } catch (e) {
            if (e instanceof OutboundError) throw new NotDoneError('search-not-working')
            throw e
          }
          const seen = new Set<string>()
          const results = found.filter((r) => usable(r.address) && !seen.has(r.address) && seen.add(r.address)).slice(0, MAX_RESULTS)
            .map((r) => ({ title: clean(r.title, 200), address: r.address, about: clean(r.about, 400), date: r.date }))
          return { result: results.length > 0 ? { results } : { results, note: 'Nothing found.' }, label: 'public', outsideText: true, known: results.map((r) => r.address) }
        },
      }),
      read: defineAction({
        returns: all({ address: T, title: T, text: T, links: list({ n: N, address: T }), next: maybe(N), notes: z.array(T) }),
        risk: 'R', describe: 'Read a public web page as text. Long pages come in parts: ask again with "from". Links are numbered.',
        args: z.strictObject({ address: webAddress, from: z.number().int().min(0).max(5_000_000).default(0) }),
        summary: (a) => `Read ${a.address}`,
        refuse: (a) => pageRefusal(a.address, o.forgeHosts),
        outgoing: (a) => [{ kind: 'address', value: a.address }],
        run: async (a, ctx) => {
          let res: OutboundResponse
          try {
            res = await o.fetcher(a.address, { signal: ctx.signal, headers: { accept: 'text/html,text/plain;q=0.9,*/*;q=0.1' } })
          } catch (e) {
            if (e instanceof OutboundError) throw new NotDoneError(WHY[e.why] ?? 'page-not-reached')
            throw e
          }
          if (res.status >= 400) throw new NotDoneError(res.status === 404 || res.status === 410 ? 'page-not-there' : res.status === 401 || res.status === 403 || res.status === 429 ? 'page-refused-us' : 'page-broken')
          const type = (res.headers['content-type'] ?? 'text/html').toLowerCase()
          if (!/^(text\/|application\/(xhtml\+xml|json|xml))/.test(type)) throw new NotDoneError('not-a-text-page')
          const body = decodePage(res.body, type)
          const p = /html/.test(type) ? pageText(body, res.url) : { title: '', text: body, links: [], hiddenText: false }
          const linksIn = (t: string) => p.links.map((l, i) => ({ n: i + 1, ...l })).filter((l) => t.includes(`[${l.n}]`) && usable(l.address))
          // The links take room too. A part with its links is never longer than what the coworker is shown.
          let size = PAGE_CHARS
          const most = (ctx.shown ?? SHOWN_CHARS) - 700 - p.title.length
          while (size > 1000 && size + JSON.stringify(linksIn(p.text.slice(a.from, a.from + size))).length > most) size = Math.max(1000, Math.floor(size * 0.8))
          const end = partEnd(p.text, a.from, size)
          const text = p.text.slice(a.from, end)
          const next = end < p.text.length ? end : null
          const links = linksIn(text)
          const notes = [p.hiddenText ? 'This page also holds text that visitors cannot see. It was left out.' : '', p.text.length < 200 && a.from === 0 ? 'Very little text: the page may need a real browser.' : ''].filter(Boolean)
          return { result: { address: res.url, title: p.title, text, links, next, notes }, label: 'public', outsideText: true, known: [res.url, ...links.map((l) => l.address)], cover: { opened: [{ id: a.address, name: p.title || a.address, kind: 'page', span: { from: a.from, to: a.from + text.length, of: p.text.length } }] } }
        },
      }),
    },
  }]
}
