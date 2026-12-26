/** Opens one public page as text: web pages, plain text, PDFs and Office files. No sign-ins and nothing is run. Every way to open a page goes through here. */
import { hasWords, typeOf, type FileType } from './file-kinds'
import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import { kindNote, pageKind, type PageKind } from './page-kind'
import { pageText } from './page-text'
import { LEFT_OUT, PLANTED_NOTE, withoutOrders } from './planted'
import { NotDoneError, type ToolContext } from './tools'

export type Fetcher = (address: string, req?: OutboundRequest) => Promise<OutboundResponse>
export interface PageLink { n: number; text: string; address: string }
export interface Opened { address: string; title: string; text: string; links: PageLink[]; notes: string[]; kind: PageKind }
/** Reads a PDF or an Office file in the locked box. `why` is a fixed word. `who`: for this job a model may read the pages that are scans. */
export type PdfReader = (bytes: Buffer, signal: AbortSignal, type?: FileType, who?: ToolContext) => Promise<{ ok: true; text: string; notes: string[] } | { ok: false; why: string }>
/** 401: the page is for people with a sign-in. Said like any other refusal, but no copy of it is ever looked for. */
export class LoginWanted extends NotDoneError { constructor() { super('page-refused-us') } }
export type PageOpener = (address: string, signal: AbortSignal, who?: ToolContext) => Promise<Opened>

const MAX_PAGE = 5 * 1024 * 1024
const MAX_PDF = 40 * 1024 * 1024
const WHY: Partial<Record<OutboundError['why'], string>> = { 'not-found': 'no-such-site', 'too-large': 'page-too-large', timeout: 'page-too-slow', 'inside-address': 'inside-address' }

export function pageOpener(o: { fetcher: Fetcher; readPdf?: PdfReader; usable: (address: string) => boolean; /** Leaves out adverts, counters and clocks: for watching a page. */ calm?: boolean; /** The address is one of a service that keeps copies: which page is this a copy of? null: of none we may show. */ copyOf?: (final: string) => string | null }): PageOpener {
  return async (address, signal, who) => clean(await open(address, signal, who))
  async function open(address: string, signal: AbortSignal, who?: ToolContext): Promise<Opened> {
    let res: OutboundResponse
    try {
      res = await o.fetcher(address, { signal, maxBytes: o.readPdf ? MAX_PDF : MAX_PAGE, headers: { accept: 'text/html,application/pdf;q=0.9,text/plain;q=0.9,*/*;q=0.1' } })
    } catch (e) {
      if (e instanceof OutboundError) throw new NotDoneError(WHY[e.why] ?? 'page-not-reached')
      throw e
    }
    // A page may send us on to one that a coworker may never open.
    if (!o.usable(res.url)) throw new NotDoneError('page-not-allowed')
    if (res.status === 401) throw new LoginWanted()
    if (res.status >= 400) throw new NotDoneError(res.status === 404 || res.status === 410 ? 'page-not-there' : res.status === 403 || res.status === 429 ? 'page-refused-us' : 'page-broken')
    const itself = o.copyOf ? o.copyOf(res.url) : res.url
    if (itself === null || (o.copyOf && saysNoCopies(Object.entries(res.headers).filter(([k]) => k.endsWith('x-robots-tag')).map(([, v]) => String(v)).join(',')))) throw new NotDoneError('no-copy')
    const type = (res.headers['content-type'] ?? 'text/html').toLowerCase()
    if (o.readPdf && (/^application\/pdf/.test(type) || res.body.subarray(0, 5).toString('latin1') === '%PDF-')) {
      const r = await o.readPdf(res.body, signal, 'pdf', who)
      if (!r.ok) throw new NotDoneError(r.why)
      return { address: res.url, title: lastPart(itself), text: r.text, links: [], notes: r.notes, kind: 'page' }
    }
    const office = o.readPdf ? officeKind(res.body) : null
    if (o.readPdf && office) {
      const r = await o.readPdf(res.body, signal, office)
      if (!r.ok) throw new NotDoneError(r.why)
      return { address: res.url, title: lastPart(itself), text: r.text, links: [], notes: r.notes, kind: 'page' }
    }
    if (!/^(text\/|application\/(xhtml\+xml|json|xml))/.test(type)) throw new NotDoneError('not-a-text-page')
    if (res.body.length > MAX_PAGE) throw new NotDoneError('page-too-large')
    const body = decodePage(res.body, type)
    if (o.copyOf && (body.slice(0, 200_000).match(/<meta\b[^>]{0,500}>/gi) ?? []).some((m) => /name\s*=\s*["']?(?:robots|googlebot|archive)/i.test(m) && saysNoCopies(m))) throw new NotDoneError('no-copy')
    // It may say it is a text page and be a program or a picture.
    if ((body.slice(0, 2000).match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g) ?? []).length > 40) throw new NotDoneError('not-a-text-page')
    const p = /html/.test(type) ? readable(body, itself, o.calm) : { title: '', text: body, links: [], hiddenText: false }
    const kind = pageKind({ title: p.title, text: p.text })
    return {
      kind, address: res.url, title: p.title, text: p.text, links: p.links.map((l, i) => ({ n: i + 1, ...l })).filter((l) => o.usable(l.address)),
      notes: [p.hiddenText ? 'This page also holds text that visitors cannot see. It was left out.' : '', p.text.length < 200 && kind !== 'blank' ? 'Very little text: the page may need a real browser.' : '', kindNote(kind) ?? ''].filter(Boolean),
    }
  }
}

/** Words that speak to an AI program go out here, before anything is kept, shown or watched. */
function clean(p: Opened): Opened {
  const [text, title] = [withoutOrders(p.text), withoutOrders(p.title)]
  const links = p.links.map((l) => ({ ...l, text: withoutOrders(l.text).text }))
  if (text.found.length === 0 && title.found.length === 0 && !links.some((l) => l.text.includes(LEFT_OUT))) return p
  return { ...p, text: text.text, title: title.text, links, notes: [...p.notes, PLANTED_NOTE] }
}

function readable(html: string, address: string, calm?: boolean): ReturnType<typeof pageText> {
  try { return pageText(html, address, calm) } catch (e) { throw e instanceof Error && e.message === 'page-too-deep' ? new NotDoneError('page-broken') : e }
}
/** Word, Excel or PowerPoint, by what is inside and never by what the server says. A ZIP file or a picture is none of them. */
function officeKind(body: Buffer): FileType | null {
  if (body[0] !== 0x50 && body[0] !== 0xd0) return null
  const t = typeOf('', body)
  return 'type' in t && t.type !== 'txt' && hasWords(t.type) ? t.type : null
}
/** The page itself says that nobody may keep or show copies of it. */
const saysNoCopies = (rules: string): boolean => /\b(?:noarchive|nocache|none)\b/i.test(rules)
const lastPart = (address: string): string => { const p = /[^/]*$/.exec(new URL(address).pathname)![0]; try { return decodeURIComponent(p).slice(0, 200) } catch { return p.slice(0, 200) } }

/** The page's own letters: its first bytes, what the server says, what the page says, else UTF-8. */
export function decodePage(body: Buffer, contentType: string): string {
  const mark = body[0] === 0xff && body[1] === 0xfe ? 'utf-16le' : body[0] === 0xfe && body[1] === 0xff ? 'utf-16be' : undefined
  const said = mark ?? /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1]
  try {
    return new TextDecoder(said ?? 'utf-8').decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}
