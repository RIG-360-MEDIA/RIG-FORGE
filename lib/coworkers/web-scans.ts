/**
 * Scanned pages of PDFs from public websites. Offices put orders, charters and lists of fees on the web as pictures of
 * paper: they opened, and held no word. Our own model that sees reads them here as it reads the scans of the firm, and
 * the page says that it was read from a scan. A long scan is read a part at a time: opening the address again reads on,
 * because what was read once is remembered by the file's own content.
 */
import { pageRuns } from './file-parts'
import { hashOf } from './files'
import { leftWhy, readPage, scanNotes, unread, type ScanConfig } from './scans'
import { NotDoneError, type ToolContext } from './tools'

const AT_ONCE = 3
const MOST_PAGES = 12
/** One full page takes the model up to a minute. After this long no new one is begun. */
const FOR_MS = 100_000
const REMEMBERED = 2000

export interface WebScansConfig extends Pick<ScanConfig, 'office' | 'reader' | 'now'> { most?: number; forMs?: number }

export class WebScans {
  private readonly had = new Map<string, string>()
  constructor(private readonly cfg: WebScansConfig) {}

  /** `ctx`: the job that opens it. Without one, only what is remembered is put in, and no model is asked. */
  async read(bytes: Uint8Array, page: { text: string; notes: string[] }, ctx?: ToolContext): Promise<{ text: string; notes: string[] }> {
    const waiting = unread({ type: 'pdf', text: page.text })
    if (waiting.length === 0) return page
    const now = this.cfg.now ?? Date.now
    const until = now() + (this.cfg.forMs ?? FOR_MS)
    const file = hashOf(Buffer.from(bytes)).slice(0, 32)
    let text = page.text
    let why: string | null = null
    const todo: number[] = []
    for (const n of waiting) {
      const had = this.had.get(`${file}:${n}`)
      if (had === undefined) todo.push(n)
      else text = had === '' ? text : swap(text, n, had)
    }
    const line = ctx ? todo.slice(0, this.cfg.most ?? MOST_PAGES) : []
    const one = async (n: number): Promise<void> => {
      try {
        const got = await readPage(this.cfg, ctx!, `scan:${ctx!.actionId}:${file}:${n}`, bytes, page.text, n)
        if ('why' in got) { why ??= got.why; return }
        text = got.put(text, n, got.words)
        this.remember(`${file}:${n}`, partOf(text, n))
      } catch (e) {
        // What was read stays. The page itself did open.
        if (!(e instanceof NotDoneError) && !ctx!.signal.aborted) throw e
        why ??= 'time'
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (line.length > 0 && why === null && now() < until && !ctx!.signal.aborted) await one(line.shift()!) }))
    const left = unread({ type: 'pdf', text })
    const notes = scanNotes({ type: 'pdf', text }, page.notes).filter((n) => !/ not read(?: yet)?[:,]/.test(n))
    return { text, notes: [...notes, ...(left.length > 0 ? [`Page ${pageRuns(left)} not read: ${why === null || why === 'time' ? 'they are scans that are not read yet. Open the same address again from the start to read on' : leftWhy(why)}. What is not found here may stand there.`] : [])] }
  }

  private remember(key: string, words: string): void {
    this.had.set(key, words)
    if (this.had.size > REMEMBERED) this.had.delete(this.had.keys().next().value!)
  }
}

const HEAD = (n: number): RegExp => new RegExp(`^\\[page ${n}\\][^\\n]*\\n`, 'm')
/** From the head of this page to the head of the next one. */
function span(text: string, n: number): { from: number; to: number } | null {
  const head = HEAD(n).exec(text)
  if (!head) return null
  const from = head.index + head[0].length
  const next = /^\[page \d+\]/m.exec(text.slice(from))
  return { from, to: next ? from + next.index : text.length }
}
const partOf = (text: string, n: number): string => { const s = span(text, n); return s ? text.slice(s.from, s.to) : '' }
const swap = (text: string, n: number, part: string): string => { const s = span(text, n); return s ? `${text.slice(0, s.from)}${part}${text.slice(s.to)}` : text }
