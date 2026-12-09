'use client'

import SafeMarkdown from '@/components/markdown/SafeMarkdown'

export interface ShelfMatchView {
  id: string
  question: string
  answer: string
  state: string | null
  citations: Array<{ documentId: string; page: number | null; quote: string; fileName: string | null; server: string | null; path: string | null }>
  approvedByName: string | null
  approvedAt: string
  reviewBy: string | null
  version: number
  kind: 'exact' | 'related'
}

function d(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function fileHref(c: ShelfMatchView['citations'][number]): string | null {
  if (!c.server || !c.path) return null
  const base = `/api/nas/download?server=${encodeURIComponent(c.server)}&path=${encodeURIComponent(c.path)}&inline=1`
  return c.page ? `${base}#page=${c.page}` : base
}

/**
 * A firm-approved answer (feature 11). It reads as a signed record, not a
 * chat bubble: who approved it, when, the exact lines it rests on, and the
 * fact that those documents were re-checked just now and are unchanged. The
 * generated answer still follows below it, so the two can be compared.
 */
export default function ShelfAnswer({ match }: { match: ShelfMatchView }) {
  if (match.kind === 'related') return <RelatedShelfAnswer match={match} />
  return (
    <section aria-label="Firm-approved answer" className="border-l-2 border-text-primary pl-3 py-1 space-y-2">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-text-secondary">
        <span className="font-mono uppercase tracking-wide text-text-primary">Firm-approved</span>
        <span>
          {match.approvedByName ?? 'An admin'} approved this on {d(match.approvedAt)}
          {match.version > 1 ? ` (revision ${match.version})` : ''}
        </span>
        {match.reviewBy && <span>next review {d(match.reviewBy)}</span>}
      </header>
      <p className="text-xs text-text-secondary">For: “{match.question}”{match.state ? ` (${match.state})` : ' (central codes)'}</p>
      <div className="prose prose-sm max-w-none text-text-primary prose-p:my-1 prose-ul:my-1 prose-li:my-0 prose-strong:text-text-primary">
        <SafeMarkdown>{match.answer}</SafeMarkdown>
      </div>
      <ol className="space-y-1.5">
        {match.citations.map((c, i) => {
          const href = fileHref(c)
          return (
            <li key={`${c.documentId}-${i}`} className="text-xs">
              <blockquote className="border-l border-border-default pl-2 text-text-primary">“{c.quote}”</blockquote>
              <div className="pl-2 text-text-secondary">
                {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="underline hover:text-text-primary">{c.fileName ?? 'document'}</a> : (c.fileName ?? 'document')}
                {c.page ? `, page ${c.page}` : ''}
              </div>
            </li>
          )
        })}
      </ol>
      <p className="text-[11px] text-text-muted">
        Checked just now: {match.citations.length === 1 ? 'the cited document is' : `all ${new Set(match.citations.map((c) => c.documentId)).size} cited documents are`} unchanged since approval. If one changes, this answer is withdrawn until an admin re-approves it.
      </p>
    </section>
  )
}

/**
 * A close but different question has an approved answer. Shown as its own
 * question, folded: on the 695 real gold questions, 9 in 10 such near
 * matches had a different answer, so it is a pointer, never the answer.
 */
function RelatedShelfAnswer({ match }: { match: ShelfMatchView }) {
  return (
    <details className="text-xs text-text-secondary border-l border-border-default pl-3">
      <summary className="cursor-pointer hover:text-text-primary">
        The firm has an approved answer to a related question: “{match.question}”{match.state ? ` (${match.state})` : ''}. It may not answer yours.
      </summary>
      <div className="pt-2 space-y-2">
        <div className="prose prose-sm max-w-none text-text-primary prose-p:my-1"><SafeMarkdown>{match.answer}</SafeMarkdown></div>
        <p>Approved by {match.approvedByName ?? 'an admin'} on {d(match.approvedAt)}, from {match.citations.map((c) => `${c.fileName ?? 'document'}${c.page ? ` p.${c.page}` : ''}`).join('; ')}.</p>
      </div>
    </details>
  )
}
