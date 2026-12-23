/** Opens one public page as text: web pages, plain text and PDFs. No sign-ins and nothing is run. Every way to open a page goes through here. */
import { OutboundError, type OutboundRequest, type OutboundResponse } from './outbound'
import { pageText } from './page-text'
import { NotDoneError } from './tools'

export type Fetcher = (address: string, req?: OutboundRequest) => Promise<OutboundResponse>
export interface PageLink { n: number; text: string; address: string }
export interface Opened { address: string; title: string; text: string; links: PageLink[]; notes: string[] }
/** Reads a PDF in the locked box. `why` is a fixed word. */
export type PdfReader = (bytes: Buffer, signal: AbortSignal) => Promise<{ ok: true; text: string; notes: string[] } | { ok: false; why: string }>
export type PageOpener = (address: string, signal: AbortSignal) => Promise<Opened>

const MAX_PAGE = 5 * 1024 * 1024
const MAX_PDF = 15 * 1024 * 1024
const WHY: Partial<Record<OutboundError['why'], string>> = { 'not-found': 'no-such-site', 'too-large': 'page-too-large', timeout: 'page-too-slow', 'inside-address': 'inside-address' }

export function pageOpener(o: { fetcher: Fetcher; readPdf?: PdfReader; usable: (address: string) => boolean }): PageOpener {
  return async (address, signal) => {
    let res: OutboundResponse
    try {
      res = await o.fetcher(address, { signal, maxBytes: o.readPdf ? MAX_PDF : MAX_PAGE, headers: { accept: 'text/html,application/pdf;q=0.9,text/plain;q=0.9,*/*;q=0.1' } })
    } catch (e) {
      if (e instanceof OutboundError) throw new NotDoneError(WHY[e.why] ?? 'page-not-reached')
      throw e
    }
    // A page may send us on to one that a coworker may never open.
    if (!o.usable(res.url)) throw new NotDoneError('page-not-allowed')
    if (res.status >= 400) throw new NotDoneError(res.status === 404 || res.status === 410 ? 'page-not-there' : res.status === 401 || res.status === 403 || res.status === 429 ? 'page-refused-us' : 'page-broken')
    const type = (res.headers['content-type'] ?? 'text/html').toLowerCase()
    if (o.readPdf && (/^application\/pdf/.test(type) || res.body.subarray(0, 5).toString('latin1') === '%PDF-')) {
      const r = await o.readPdf(res.body, signal)
      if (!r.ok) throw new NotDoneError(r.why)
      return { address: res.url, title: lastPart(res.url), text: r.text, links: [], notes: r.notes }
    }
    if (!/^(text\/|application\/(xhtml\+xml|json|xml))/.test(type)) throw new NotDoneError('not-a-text-page')
    if (res.body.length > MAX_PAGE) throw new NotDoneError('page-too-large')
    const body = decodePage(res.body, type)
    // It may say it is a text page and be a program or a picture.
    if ((body.slice(0, 2000).match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g) ?? []).length > 40) throw new NotDoneError('not-a-text-page')
    const p = /html/.test(type) ? readable(body, res.url) : { title: '', text: body, links: [], hiddenText: false }
    return {
      address: res.url, title: p.title, text: p.text, links: p.links.map((l, i) => ({ n: i + 1, ...l })).filter((l) => o.usable(l.address)),
      notes: [p.hiddenText ? 'This page also holds text that visitors cannot see. It was left out.' : '', p.text.length < 200 ? 'Very little text: the page may need a real browser.' : '', notReally(p.title, p.text) ? 'This looks like an error or sign-in page, not the page itself.' : ''].filter(Boolean),
    }
  }
}

function readable(html: string, address: string): ReturnType<typeof pageText> {
  try { return pageText(html, address) } catch (e) { throw e instanceof Error && e.message === 'page-too-deep' ? new NotDoneError('page-broken') : e }
}
const lastPart = (address: string): string => { const p = /[^/]*$/.exec(new URL(address).pathname)![0]; try { return decodeURIComponent(p).slice(0, 200) } catch { return p.slice(0, 200) } }

const ERROR = /\b(?:40[134]|50[0234])\b|not found|unavailable|under maintenance|access denied|forbidden|session (?:has )?expired|(?:log|sign) ?in\b|captcha|just a moment|are you (?:a )?(?:human|robot)|रखरखाव|उपलब्ध नहीं/i
/** Many sites answer "all well" with a page that only says it is closed. Short, and says so near its top. */
export const notReally = (title: string, text: string): boolean => text.length < 1200 && ERROR.test(`${title}\n${text.slice(0, 300)}`)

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
