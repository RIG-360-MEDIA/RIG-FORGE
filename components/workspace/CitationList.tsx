'use client'

import { ScrollText, SearchX } from 'lucide-react'

/** One cited passage (lib/rag/citations/build.ts), as the answer route sends it in the "citations" frame. */
export interface AnswerCitation {
  n: number
  file: string
  path: string
  edition: { label: string; superseded?: boolean }
  /** "page 18", "pages 18-19" or "page n/a". */
  pageLabel: string
  quote: string
  pdfUrl: string
}

/** The "not_found" frame: what was searched and why nothing is shown. */
export interface NotFoundInfo {
  text: string
  suggestion: string | null
  searched: { documents: string[]; states: string[] }
}

/** Under the answer: document, edition, page and the verbatim lines, for each passage the answer used. */
export function CitationList({ citations }: { citations: AnswerCitation[] }) {
  if (citations.length === 0) return null
  return (
    <section aria-label="Citations" className="space-y-2 pt-1">
      <p className="text-xs font-medium text-text-secondary">Cited in</p>
      <ol className="space-y-2">
        {citations.map((c) => (
          <li key={`${c.n}-${c.path}`} className="space-y-0.5 min-w-0">
            <a href={c.pdfUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-text-primary hover:underline [overflow-wrap:anywhere]" title={c.path}>
              <span className="font-mono text-text-secondary mr-1.5">[{c.n}]</span>
              <ScrollText className="inline h-4 w-4 mr-1 -mt-0.5 align-middle" aria-hidden="true" />{c.file}
            </a>
            <p className="text-xs text-text-secondary [overflow-wrap:anywhere]">
              {c.edition.label} · <span className={c.pageLabel === 'page n/a' ? 'italic' : 'font-medium text-text-primary'}>{c.pageLabel}</span>
            </p>
            {c.quote && <blockquote className="text-xs text-text-secondary border-l-2 border-border-default pl-2 [overflow-wrap:anywhere]">{c.quote}</blockquote>}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Shown instead of an answer when the bylaws searched do not state it. */
export function NotFoundCard({ info }: { info: NotFoundInfo }) {
  const [headline, ...rest] = info.text.split('\n\n')
  return (
    <section role="status" aria-label="Not found in the documents" className="rounded border border-amber-200 bg-amber-50 p-3 space-y-2 text-sm text-amber-900">
      <p className="font-medium flex items-start gap-1.5"><SearchX className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /><span>{headline}</span></p>
      {rest.map((line) => <p key={line} className="text-xs [overflow-wrap:anywhere]">{line}</p>)}
    </section>
  )
}
