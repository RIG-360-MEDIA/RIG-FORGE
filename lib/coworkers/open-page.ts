/** Opens one public page as text: web pages, plain text and PDFs. No sign-ins and nothing is run. */
import { OutboundError, type OutboundResponse } from './outbound'
import { pageText } from './page-text'
import { decodePage, type Fetcher } from './tools-web'
import { NotDoneError } from './tools'

export interface Opened { address: string; title: string; text: string; links: Array<{ n: number; text: string; address: string }>; notes: string[] }
/** Reads a PDF in the locked box. `why` is a fixed word. */
export type PdfReader = (bytes: Buffer, signal: AbortSignal) => Promise<{ ok: true; text: string; notes: string[] } | { ok: false; why: string }>

const MAX_PAGE = 5 * 1024 * 1024
const MAX_PDF = 15 * 1024 * 1024
const WHY: Partial<Record<OutboundError['why'], string>> = { 'not-found': 'no-such-site', 'too-large': 'page-too-large', timeout: 'page-too-slow', 'inside-address': 'inside-address' }

export function pageOpener(o: { fetcher: Fetcher; readPdf?: PdfReader; usable: (address: string) => boolean }) {
  return async (address: string, signal: AbortSignal): Promise<Opened> => {
    let res: OutboundResponse
    try {
      res = await o.fetcher(address, { signal, maxBytes: o.readPdf ? MAX_PDF : MAX_PAGE, headers: { accept: 'text/html,application/pdf;q=0.9,text/plain;q=0.9,*/*;q=0.1' } })
    } catch (e) {
      if (e instanceof OutboundError) throw new NotDoneError(WHY[e.why] ?? 'page-not-reached')
      throw e
    }
    if (res.status >= 400) throw new NotDoneError(res.status === 404 || res.status === 410 ? 'page-not-there' : res.status === 401 || res.status === 403 || res.status === 429 ? 'page-refused-us' : 'page-broken')
    const type = (res.headers['content-type'] ?? 'text/html').toLowerCase()
    if (o.readPdf && (/^application\/pdf/.test(type) || res.body.subarray(0, 5).toString('latin1') === '%PDF-')) {
      const r = await o.readPdf(res.body, signal)
      if (!r.ok) throw new NotDoneError(r.why)
      return { address: res.url, title: decodeURIComponent(/[^/]*$/.exec(new URL(res.url).pathname)![0].replace(/%(?![\da-f]{2})/gi, '')).slice(0, 200), text: r.text, links: [], notes: r.notes }
    }
    if (!/^(text\/|application\/(xhtml\+xml|json|xml))/.test(type)) throw new NotDoneError('not-a-text-page')
    if (res.body.length > MAX_PAGE) throw new NotDoneError('page-too-large')
    const body = decodePage(res.body, type)
    const p = /html/.test(type) ? pageText(body, res.url) : { title: '', text: body, links: [], hiddenText: false }
    return {
      address: res.url, title: p.title, text: p.text, links: p.links.map((l, i) => ({ n: i + 1, ...l })).filter((l) => o.usable(l.address)),
      notes: [p.hiddenText ? 'This page also holds text that visitors cannot see. It was left out.' : '', p.text.length < 200 ? 'Very little text: the page may need a real browser.' : ''].filter(Boolean),
    }
  }
}
