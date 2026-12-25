/** What the person sees while an answer is being made: the steps, and pages of the library that may fit. */
import { pageLink } from './pages'
import type { DoorSource } from './reply'

const ALIVE_MS = 15_000
const MOST = 4

type Write = (frame: Record<string, unknown>) => void

/** Tells when the steps or pages change, and otherwise often enough to keep the line open. */
export function progress(write: Write): (steps: string[], pages?: DoorSource[]) => void {
  let last = ''
  let at = 0
  return (steps, pages = []) => {
    // Only library pages: an office file is never shown before the answer has been checked against the folder rules.
    const shown = pages.flatMap((p) => (p.origin === 'law' && p.piece ? [{ ...p, piece: p.piece }] : [])).slice(0, MOST)
      .map((p) => ({ name: p.page ? `${p.paper}, page ${p.page}` : p.paper, link: pageLink({ origin: 'law', piece: p.piece, page: p.page }) }))
    const now = JSON.stringify([steps, shown])
    if (now === last && Date.now() - at < ALIVE_MS) return
    last = now
    at = Date.now()
    // The person closed the chat: the answer is still fetched and kept for the next visit.
    try { write({ type: 'progress', steps, pages: shown }) } catch { /* nobody listens any more */ }
  }
}
