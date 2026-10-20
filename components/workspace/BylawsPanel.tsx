'use client'

import { type ReactNode, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ScrollText, Search, X } from 'lucide-react'

interface BylawsMatch {
  server: string
  path: string
  fileName: string
  score: number
  excerpt: string
  /** The table row (or line) that answers the question, as printed. */
  matchedRow?: string
  /** The clause it is in, e.g. "3.2.4.1 Residential – Plotted Development". */
  section?: string
  /** The row against its column labels, e.g. "Front 3 m, Rear 1.5 m, Side-1 0 m, Side-2 0 m". */
  values?: string
}

interface BylawsResult {
  query: string
  /** What every result had to satisfy, e.g. "FAR and a 2,000 sq m plot". */
  requirement: string | null
  /** False: nothing satisfied all of it; the matches are only the closest. */
  allMatched: boolean
  matches: BylawsMatch[]
}

/** Read the NDJSON frames of /api/nas/bylaws/answer as they arrive. */
async function readFrames(res: Response, onFrame: (frame: Record<string, unknown>) => void): Promise<void> {
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) onFrame(JSON.parse(line))
    }
  }
}

// Questions the owner uses to test the tab; offered as starting points.
const EXAMPLES = [
  'What is the setback for a 200 sq m residential plot?',
  'FAR for shops on an 18 m road',
  'Parking requirement for a hospital',
]

const LABEL = 'font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted'
const PILL = 'inline-flex items-center justify-center rounded bg-accent/15 font-mono text-accent-ink tabular-nums no-underline'

// [1] (and 【1】, as some models write it) become links to the numbered passage cards.
const CITE = /\[(\d{1,2})\]|【(\d{1,2})】/g
const passageId = (n: number | string) => `bylaws-passage-${n}`
// Models (gpt-oss) put narrow no-break spaces between numbers and units ("10 m").
// Outfit has no glyph for U+202F, so "10 m × 5 m" rendered as "10m×5m"; use a
// normal no-break space instead, which keeps the number and unit together.
const NNBSP = new RegExp(String.fromCharCode(0x202f), 'g')
const NBSP = String.fromCharCode(0xa0)
const linkCitations = (md: string) => md.replace(NNBSP, NBSP).replace(CITE, (_m, a, b) => `[${a ?? b}](#${passageId(a ?? b)})`)
const citedNumbers = (md: string) => new Set(Array.from(md.matchAll(CITE), (m) => Number(m[1] ?? m[2])))

function jumpTo(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
  el.focus({ preventScroll: true })
}

/** Grey bars the size of a short answer, so the card does not jump when text arrives. */
function AnswerSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-2.5 pt-1">
      <div className="h-3.5 w-11/12 rounded bg-text-primary/[0.07]" />
      <div className="h-3.5 w-4/5 rounded bg-text-primary/[0.07]" />
      <div className="h-3.5 w-2/3 rounded bg-text-primary/[0.07]" />
    </div>
  )
}

/** One numbered source. The number matches the citation pills in the answer. */
function PassageCard({ m, n, cited, href }: { m: BylawsMatch; n: number; cited: boolean; href: string }) {
  const [open, setOpen] = useState(false)
  const excerpt = m.excerpt.replace(/[ \t]+\n/g, '\n').trim()
  const long = excerpt.length > 280 || excerpt.split('\n').length > 4
  return (
    <li
      id={passageId(n)}
      tabIndex={-1}
      className="scroll-mt-24 rounded-lg border border-border-default bg-background-secondary p-3 sm:p-4 space-y-2"
    >
      <div className="flex items-center gap-2">
        <span className={`${PILL} h-6 min-w-6 px-1.5 text-xs shrink-0`}><span className="sr-only">Passage </span>{n}</span>
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title={m.path}
          className="inline-flex min-w-0 flex-1 items-center gap-1.5 max-lg:min-h-10 text-sm font-medium text-text-primary hover:underline"
        >
          <ScrollText className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
          <span className="truncate">{m.fileName}</span>
        </a>
        {cited && <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.1em] text-accent-ink">Cited</span>}
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-muted">{Math.round(m.score * 100)}%<span className="max-sm:sr-only"> match</span></span>
      </div>
      {m.section && (
        <p className="text-[13px] text-text-secondary">
          Clause <span className="font-medium text-text-primary">{m.section}</span>
        </p>
      )}
      {m.values && (
        <p className="rounded-md border border-border-default bg-surface-raised px-3 py-2 text-[15px] font-semibold tabular-nums text-text-primary break-words">
          {m.values}
        </p>
      )}
      {m.matchedRow && (
        <p className="font-mono text-xs text-text-secondary break-words">
          {m.values ? 'Row as printed: ' : 'Matching line: '}<span className="text-text-primary">{m.matchedRow}</span>
        </p>
      )}
      {excerpt && (
        <div>
          <p className={`whitespace-pre-line break-words text-[13px] leading-relaxed text-text-secondary ${open ? '' : 'line-clamp-4'}`}>{excerpt}</p>
          {long && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="mt-1 inline-flex items-center max-lg:min-h-10 text-xs font-medium text-accent-ink hover:underline"
            >
              {open ? 'Show less' : 'Show full passage'}
            </button>
          )}
        </div>
      )}
    </li>
  )
}

// Search over the separate bylaws RAG index (own Qdrant collection — see
// lib/rag/index-bylaws-file.ts) with the whole question, then a written answer
// from the passages found, citing them by number. The answer is the primary
// block; the passages are numbered supporting cards beneath it. Without an LLM
// (ASSISTANT_ENABLED off) the passages are shown alone.
export default function BylawsPanel() {
  const [q, setQ] = useState('')
  const [matches, setMatches] = useState<BylawsMatch[] | null>(null)
  const [meta, setMeta] = useState<{ requirement: string | null; allMatched: boolean } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [notConfigured, setNotConfigured] = useState(false)
  const [answer, setAnswer] = useState('')
  const [answering, setAnswering] = useState(false)
  const [asked, setAsked] = useState('')
  // A newer search makes the frames of an older one stale.
  const searchId = useRef(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const runSearch = async (text: string = q) => {
    const query = text.trim()
    if (!query) return
    const id = ++searchId.current
    setLoading(true); setErr(null); setNotConfigured(false); setAnswer(''); setMatches(null); setMeta(null); setAsked(query)
    try {
      const res = await fetch('/api/nas/bylaws/answer', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || 'Request failed')
      }
      await readFrames(res, (f) => {
        if (id !== searchId.current) return
        if (f.type === 'matches') {
          const r = f as unknown as BylawsResult
          setMatches(r.matches || [])
          setMeta({ requirement: r.requirement ?? null, allMatched: r.allMatched !== false })
          setLoading(false)
          setAnswering((r.matches || []).length > 0)
        } else if (f.type === 'text') {
          setAnswer((a) => a + String(f.delta ?? ''))
        } else if (f.type === 'error') {
          // The passages arrived first and are listed below the answer here.
          setErr('Could not write an answer this time. The passages below are still from the bylaws.')
        }
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Search failed'
      if (/not configured/i.test(msg)) setNotConfigured(true)
      else setErr(msg)
    } finally {
      if (id === searchId.current) { setLoading(false); setAnswering(false) }
    }
  }

  const clear = () => {
    searchId.current++
    setMatches(null); setMeta(null); setAnswer(''); setAnswering(false); setLoading(false); setErr(null); setAsked('')
    inputRef.current?.focus()
  }

  const askExample = (text: string) => { setQ(text); void runSearch(text) }

  const viewUrl = (server: string, path: string) =>
    `/api/nas/download?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}&inline=1`

  const cited = citedNumbers(answer)
  const busy = loading || answering
  const hasMatches = !!matches && matches.length > 0

  // What the answer card shows, in order of precedence.
  let answerBody: ReactNode
  if (notConfigured) {
    answerBody = <p className="text-[15px] text-text-secondary">Bylaws search isn&apos;t configured for this deployment yet.</p>
  } else if (answer) {
    answerBody = (
      <div className="prose max-w-none text-[15px] leading-relaxed tabular-nums text-text-primary dark:prose-invert break-words prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-strong:font-semibold prose-strong:text-text-primary prose-headings:mt-4 prose-headings:mb-1 prose-headings:text-[15px] prose-headings:font-semibold prose-headings:text-text-primary prose-table:text-sm">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: ({ href, children }) =>
              href?.startsWith(`#${passageId('')}`) ? (
                <a
                  href={href}
                  onClick={(e) => { e.preventDefault(); jumpTo(href.slice(1)) }}
                  aria-label={`Passage ${String(children)}`}
                  className={`${PILL} mx-0.5 h-[1.15rem] min-w-[1.25rem] px-1 align-[0.1em] text-[11px] leading-none hover:bg-accent/25 transition-colors`}
                >
                  {children}
                </a>
              ) : (
                <a href={href} target="_blank" rel="noreferrer" className="text-accent-ink underline">{children}</a>
              ),
          }}
        >
          {linkCitations(answer)}
        </ReactMarkdown>
      </div>
    )
  } else if (loading) {
    answerBody = (
      <>
        <p role="status" className="text-sm text-text-secondary">Searching the bylaws for passages…</p>
        <AnswerSkeleton />
      </>
    )
  } else if (matches && matches.length === 0 && !err) {
    answerBody = (
      <div className="space-y-1">
        <p className="text-[15px] font-medium text-text-primary">Nothing in the bylaws matches this question.</p>
        <p className="text-sm text-text-secondary">Try naming the use (residential, commercial, hospital), the plot size or the road width.</p>
      </div>
    )
  } else if (answering) {
    answerBody = (
      <>
        <p role="status" className="text-sm text-text-secondary">Writing the answer from {matches?.length ?? 0} passage{matches?.length === 1 ? '' : 's'}…</p>
        <AnswerSkeleton />
      </>
    )
  } else if (!err && hasMatches) {
    answerBody = <p className="text-[15px] text-text-secondary">No written answer this time. The closest passages from the bylaws are below.</p>
  }

  return (
    <div className="space-y-4">
      {/* Ask */}
      <section aria-labelledby="bylaws-ask-title" className="rounded-xl border border-border-default bg-surface-raised p-4 sm:p-5">
        <p className={LABEL}>Bylaws search</p>
        <h2 id="bylaws-ask-title" className="mt-0.5 text-base sm:text-lg font-semibold text-text-primary">Ask the bylaws</h2>
        <p className="mt-0.5 text-sm text-text-secondary">Ask a full question. The answer cites the bylaws passages it is based on.</p>
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(e) => { e.preventDefault(); void runSearch() }}
        >
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. FAR for a 2000 sq m plot"
            aria-label="Ask a question about the bylaws"
            enterKeyHint="search"
            className="h-11 min-w-0 flex-1 rounded-lg border border-border-strong bg-surface-raised px-3 text-[15px] text-text-primary placeholder:text-text-muted outline-none focus:border-accent-ink"
          />
          <button
            type="submit"
            data-bylaws-submit
            disabled={busy || !q.trim()}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-accent-on hover:bg-accent-hover disabled:opacity-50 transition-colors"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            {loading ? 'Searching…' : 'Ask'}
          </button>
        </form>
        {!asked && (
          <div className="mt-4">
            <p className={LABEL}>Try</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => askExample(ex)}
                  className="min-h-10 rounded-full border border-border-default px-3 py-1.5 text-left text-sm text-text-primary hover:border-accent-ink transition-colors"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {!asked && (
        <p className="px-1 text-sm text-text-secondary">
          The answer appears here, with the bylaws passages it cites listed underneath.
        </p>
      )}

      {/* Answer: the one block marked with the accent rule */}
      {asked && (
        <section
          aria-labelledby="bylaws-answer-title"
          aria-busy={busy}
          className="rounded-xl border border-border-default border-l-[3px] border-l-accent bg-surface-raised p-4 sm:p-5 shadow-sm"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className={LABEL}>Answer{answer && answering ? <span className="ml-2 normal-case tracking-normal text-accent-ink">writing…</span> : null}</p>
              <h2 id="bylaws-answer-title" className="mt-0.5 text-base sm:text-lg font-semibold text-text-primary break-words">{asked}</h2>
            </div>
            <button
              type="button"
              onClick={clear}
              className="inline-flex shrink-0 items-center gap-1 max-lg:min-h-10 -mr-1 px-1 text-xs font-medium text-text-secondary hover:text-text-primary transition-colors"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          </div>

          <div className="mt-3 min-h-[4.5rem]">
            {answerBody}
            {err && (
              <div role="alert" className={`${answerBody ? 'mt-3' : ''} space-y-2`}>
                <p className="text-sm text-red-700 dark:text-red-400">{err}</p>
                <button
                  type="button"
                  onClick={() => void runSearch(asked)}
                  className="inline-flex h-9 max-lg:h-10 items-center rounded-lg border border-border-default px-3 text-xs font-medium text-text-primary hover:border-accent-ink transition-colors"
                >
                  Try again
                </button>
              </div>
            )}
          </div>

          {answer && (
            <p className="mt-4 border-t border-border-default pt-3 text-xs text-text-secondary">
              The numbered tags link to the passages below. Check a figure in the document before relying on it.
            </p>
          )}
        </section>
      )}

      {/* Sources: quieter numbered cards */}
      {asked && hasMatches && (
        <section aria-labelledby="bylaws-sources-title" className="space-y-2">
          <div className="px-1">
            <p className={LABEL}>Sources</p>
            <h2 id="bylaws-sources-title" className="mt-0.5 text-[15px] font-semibold text-text-primary">
              {matches!.length} passage{matches!.length === 1 ? '' : 's'} from the bylaws
            </h2>
            {meta?.requirement && meta.allMatched && (
              <p className="mt-0.5 text-[13px] text-text-secondary">
                Every passage covers <span className="font-medium text-text-primary">{meta.requirement}</span>.
              </p>
            )}
          </div>
          {meta?.requirement && !meta.allMatched && (
            <p className="rounded-lg px-3 py-2 text-[13px] text-amber-800 bg-amber-50 dark:text-amber-300 dark:bg-amber-500/10">
              No passage covers <span className="font-medium">{meta.requirement}</span> together. These are the closest
              passages; check the figure for your case in the document.
            </p>
          )}
          <ol className="space-y-2">
            {matches!.map((m, i) => (
              <PassageCard key={`${m.path}-${i}`} m={m} n={i + 1} cited={cited.has(i + 1)} href={viewUrl(m.server, m.path)} />
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}
