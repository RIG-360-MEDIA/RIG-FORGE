/**
 * Table-cell sanitiser for the case table (plan S5.11, gap A7, HARD).
 * A cell comes from a document or a model, so it is untrusted: any link or
 * image that is not a same-origin path is dropped (link text is kept as
 * plain text), and no raw URL survives as text.
 */
import { isSameOriginPath } from '@/lib/security/safe-url'

export type CellPart =
  | { kind: 'text'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'image'; src: string; alt: string }

const TOKEN = /(!?)\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g
const RAW_URL = /\b(?:https?|ftp|javascript|data|vbscript|file):[^\s)]*/gi

function cleanText(s: string): string {
  return s.replace(/<[^>]*>/g, '').replace(RAW_URL, '').replace(/\s{2,}/g, ' ')
}

export function sanitizeCellParts(raw: string): CellPart[] {
  const parts: CellPart[] = []
  const push = (text: string) => { const t = cleanText(text); if (t.trim()) parts.push({ kind: 'text', text: t }) }
  let last = 0
  for (const m of raw.normalize('NFC').matchAll(TOKEN)) {
    const at = m.index ?? 0
    push(raw.normalize('NFC').slice(last, at))
    last = at + m[0].length
    const [, bang, label, url] = m
    const href = (url ?? '').trim()
    const ok = isSameOriginPath(href)
    if (bang) {
      if (ok) parts.push({ kind: 'image', src: href, alt: cleanText(label ?? '') })
    } else if (ok) {
      parts.push({ kind: 'link', text: cleanText(label ?? '') || href, href })
    } else {
      push(label ?? '')
    }
  }
  push(raw.normalize('NFC').slice(last))
  return parts
}

/** The plain text of a cell after sanitising (for sorting and tests). */
export function cellText(raw: string): string {
  return sanitizeCellParts(raw).map((p) => (p.kind === 'image' ? '' : p.text)).join(' ').replace(/\s{2,}/g, ' ').trim()
}
