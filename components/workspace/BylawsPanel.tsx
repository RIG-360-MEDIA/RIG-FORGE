'use client'

import { useEffect, useRef, useState } from 'react'
import { FileSearch, ScrollText, Search } from 'lucide-react'

import SourceDetails from '@/components/assistant/SourceDetails'
import FeedbackBar from '@/components/assistant/FeedbackBar'
import ClarifyTurn from '@/components/assistant/p5/ClarifyTurn'
import P5Markdown from '@/components/assistant/p5/P5Markdown'
import { parseClarifyTurn } from '@/lib/ui/p5/clarify-turn'
import { useP5Features } from '@/lib/ui/p5/use-p5-flags'
import BylawsDocumentList, { documentDateText } from '@/components/workspace/BylawsDocumentList'
import PassageText from '@/components/workspace/PassageText'
import { CitationList, NotFoundCard, type AnswerCitation, type NotFoundInfo } from '@/components/workspace/CitationList'
import { tidy } from '@/lib/rag/highlight'
import { stateOfPath } from '@/lib/rag/regions'

/** Where the chosen state is remembered in this browser. */
const STATE_KEY = 'forge.bylaws.state'

interface BylawsMatch {
  server: string
  path: string
  fileName: string
  /** Position in its document: with server + path, the passage's id for the source view. */
  chunkIndex?: number
  score: number
  excerpt: string
  /** The table row (or line) that answers the question, as printed. */
  matchedRow?: string
  /** The clause it is in, e.g. "3.2.4.1 Residential – Plotted Development". */
  section?: string
  /** The row against its column labels, e.g. "Front 3 m, Rear 1.5 m, Side-1 0 m, Side-2 0 m". */
  values?: string
  /** The document's year, when known (lib/rag/years.ts). */
  year?: number
  /** From the document registry (lib/rag/versions.ts), when synced. */
  docDate?: string
  dateSource?: string
  superseded?: boolean
  supersededBy?: string
}

/** A document the answer cited (answerReferences in lib/rag/answer.ts). */
interface AnswerSource {
  n: number
  fileName: string
  path: string
  section?: string
  year?: number
  quote: string
  pdfUrl: string
  /** The source view link: SourceDetails reads the exact lines and position from it. */
  sourceUrl: string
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

/** Passages above this length start collapsed. */
const COLLAPSE_CHARS = 700

/** The passage text, readable, with the row that answers the question marked. */
function Excerpt({ text, row }: { text: string; row?: string }) {
  const [open, setOpen] = useState(false)
  const body = tidy(text)
  const long = body.length > COLLAPSE_CHARS
  return (
    <div className="mt-1 rounded border border-border-default bg-surface-raised/60">
      <p className="px-3 pt-2 text-[11px] font-medium uppercase tracking-wide text-text-secondary">From the document</p>
      <div className={`relative px-3 pb-2 pt-1 ${long && !open ? 'max-h-48 overflow-hidden' : ''}`}>
        <PassageText text={body} marks={row ? [row] : []} />
        {long && !open && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-surface-raised to-transparent" />
        )}
      </div>
      {long && (
        <button
          onClick={() => setOpen((o) => !o)}
          className="w-full border-t border-border-default px-3 py-1.5 text-left text-xs font-medium text-text-secondary hover:text-text-primary"
        >
          {open ? 'Show less' : 'Show full passage'}
        </button>
      )}
    </div>
  )
}

// Search over the separate bylaws RAG index (own Qdrant collection — see
// lib/rag/index-bylaws-file.ts) with the whole question, then a written answer
// from the passages found, citing them by number. The passages come first and
// stay visible; without an LLM (ASSISTANT_ENABLED off) they are shown alone.
//
// mode "states" (the Bylaws tab): state documents only, one state or all;
// never a central document. mode "central" (the Central tab): the central
// codes only (NBC, MBBL, the BIS master, ...); never a state's document.
export default function BylawsPanel({ mode = 'states' }: { mode?: 'states' | 'central' }) {
  const central = mode === 'central'
  const [q, setQ] = useState('')
  const p5 = useP5Features()
  const [matches, setMatches] = useState<BylawsMatch[] | null>(null)
  const [meta, setMeta] = useState<{ requirement: string | null; allMatched: boolean } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [notConfigured, setNotConfigured] = useState(false)
  const [answer, setAnswer] = useState('')
  const [answering, setAnswering] = useState(false)
  // The passages do not answer the question: the answer is written without them.
  const [general, setGeneral] = useState(false)
  const [asked, setAsked] = useState('')
  // The documents the answer cited (the "sources" frame).
  const [sources, setSources] = useState<AnswerSource[]>([])
  // RAG_CITATIONS: document + edition + page + quote per cited passage, or the not-found card.
  const [citations, setCitations] = useState<AnswerCitation[]>([])
  const [notFound, setNotFound] = useState<NotFoundInfo | null>(null)
  // The answer's query log row, for thumbs up/down (gap G4).
  const [queryLogId, setQueryLogId] = useState<string | null>(null)
  // What the server is doing before the answer arrives ("status" frames).
  const [status, setStatus] = useState('')
  // The State dropdown: '' searches every document. With a state, only its
  // own documents are searched: no national codes, no BIS model copies.
  const [states, setStates] = useState<string[]>([])
  // States with bylaws of their own in the library; null: not reported.
  const [withBylaws, setWithBylaws] = useState<Set<string> | null>(null)
  const [state, setState] = useState('')
  const [askedState, setAskedState] = useState('')
  // A newer search makes the frames of an older one stale.
  const searchId = useRef(0)

  useEffect(() => {
    if (central) return
    let saved = ''
    try { saved = localStorage.getItem(STATE_KEY) ?? '' } catch { /* storage blocked */ }
    let live = true
    fetch('/api/nas/bylaws/states', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live) return
        const list: string[] = Array.isArray(j?.data?.states) ? j.data.states : Array.isArray(j?.states) ? j.states : []
        setStates(list)
        if (Array.isArray(j?.data?.withBylaws)) setWithBylaws(new Set(j.data.withBylaws as string[]))
        if (saved && list.includes(saved)) setState(saved)
      })
      .catch(() => { /* no dropdown; search still works */ })
    return () => { live = false }
  }, [central])

  const chooseState = (s: string) => {
    setState(s)
    try { if (s) localStorage.setItem(STATE_KEY, s); else localStorage.removeItem(STATE_KEY) } catch { /* storage blocked */ }
  }

  const runSearch = async (override?: string) => {
    const query = (override ?? q).trim()
    if (!query) return
    const id = ++searchId.current
    const chosen = central ? '' : state
    setLoading(true); setErr(null); setNotConfigured(false); setAnswer(''); setQueryLogId(null); setStatus(''); setSources([]); setCitations([]); setNotFound(null); setGeneral(false); setMatches(null); setMeta(null); setAsked(query); setAskedState(chosen)
    try {
      const res = await fetch('/api/nas/bylaws/answer', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(central ? { query, area: 'central' } : chosen ? { query, state: chosen } : { query }),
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
          setAnswering(true)
        } else if (f.type === 'status') {
          setStatus(String(f.text ?? ''))
        } else if (f.type === 'general') {
          setGeneral(true)
          setSources([])
        } else if (f.type === 'sources') {
          setSources(Array.isArray(f.sources) ? (f.sources as AnswerSource[]) : [])
        } else if (f.type === 'citations') {
          setCitations(Array.isArray(f.citations) ? (f.citations as AnswerCitation[]) : [])
        } else if (f.type === 'not_found') {
          setNotFound({ text: String(f.text ?? ''), suggestion: typeof f.suggestion === 'string' ? f.suggestion : null, searched: (f.searched as NotFoundInfo['searched']) ?? { documents: [], states: [] } })
        } else if (f.type === 'text') {
          setAnswer((a) => a + String(f.delta ?? ''))
        } else if (f.type === 'done') {
          setQueryLogId(typeof f.queryLogId === 'string' ? f.queryLogId : null)
        } else if (f.type === 'error') {
          setErr(String(f.error ?? 'Could not write an answer'))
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

  // The source view: this passage and the PDF page it is on, the row highlighted.
  const sourceUrl = (m: BylawsMatch) =>
    `/dashboard/source?${new URLSearchParams({ c: 'bylaws', s: m.server, p: m.path, i: String(m.chunkIndex), k: m.matchedRow ?? '' })}`

  const viewUrl = (server: string, path: string) =>
    `/api/nas/download?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}&inline=1`

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        {!central && states.length > 0 && (
          <select
            value={state}
            onChange={(e) => chooseState(e.target.value)}
            aria-label="State"
            title="Search only state bylaws: one state's, or all states'. Central codes are in the Central tab."
            className="px-2 py-1 text-sm border border-border-default rounded bg-surface-raised text-text-primary"
          >
            <option value="">All states</option>
            {withBylaws ? (
              <>
                <optgroup label="Bylaws in the library">
                  {states.filter((s) => withBylaws.has(s)).map((s) => <option key={s} value={s}>{s}</option>)}
                </optgroup>
                {states.some((s) => !withBylaws.has(s)) && (
                  <optgroup label="No bylaws in the library yet">
                    {states.filter((s) => !withBylaws.has(s)).map((s) => <option key={s} value={s}>{s}</option>)}
                  </optgroup>
                )}
              </>
            ) : states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void runSearch() }}
          placeholder={central ? 'Ask about the central codes, e.g. “minimum stair width for a hospital as per NBC”…' : 'Ask a full question, e.g. “FAR for a 2000 sq m plot”…'}
          className="px-2 py-1 text-sm border border-border-default rounded bg-transparent text-text-primary flex-1 min-w-[200px]"
        />
        <button
          onClick={() => void runSearch()}
          disabled={loading || !q.trim()}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-sm border border-border-default rounded text-text-secondary disabled:opacity-50"
        >
          {loading ? 'Searching…' : <><Search className="h-4 w-4" aria-hidden="true" />Search</>}
        </button>
      </div>

      {/* The documents searched, newest first, older versions marked Superseded (brief step 5). */}
      {central ? <BylawsDocumentList area="central" /> : <BylawsDocumentList state={state || undefined} area="all-states" />}
      {err && <div className="text-sm text-red-500">{err}</div>}
      {notConfigured && (
        <div className="text-sm text-text-secondary p-4 border border-border-default rounded text-center">
          Bylaws content search isn&apos;t configured for this deployment yet.
        </div>
      )}

      {matches && (
        <div className="border border-border-default rounded divide-y divide-border-default">
          <div className="px-3 py-2 text-xs font-mono text-text-secondary flex justify-between">
            <span>{general ? <>Answer for “{asked}”</> : <>
              {matches.length} result{matches.length === 1 ? '' : 's'} for “{asked}”
              {central ? <> in the central codes only</> : askedState ? <> in {askedState}&apos;s own bylaws only</> : <> in state bylaws (all states)</>}
            </>}</span>
            <button onClick={() => { searchId.current++; setMatches(null); setMeta(null); setAnswer(''); setSources([]); setCitations([]); setNotFound(null); setGeneral(false); setAnswering(false) }} className="hover:text-text-primary">✕ clear</button>
          </div>
          {notFound && <div className="px-3 py-3"><NotFoundCard info={notFound} /></div>}
          {!notFound && (answer || answering) && (
            <div className="px-3 py-3 text-sm text-text-primary space-y-2">
              <p className="text-xs font-medium text-text-secondary">Answer</p>
              {answer ? (
                <div className="prose prose-sm max-w-none text-text-primary prose-p:my-1 prose-ul:my-1 prose-li:my-0 prose-strong:text-text-primary">
                  {(() => {
                    // P5 clarify turn (RAG_CLARIFY_V2): the answer is a question; chips and the
                    // all-cases button re-ask with the answer appended to the original question.
                    const turn = p5.clarifyTurn && !answering ? parseClarifyTurn(answer) : null
                    return turn
                      ? <ClarifyTurn turn={turn} onSend={(t) => { const next = `${asked} ${t}`.trim(); setQ(next); void runSearch(next) }} disabled={loading} />
                      : <P5Markdown features={p5}>{answer}</P5Markdown>
                  })()}
                </div>
              ) : (
                <p className="text-xs text-text-secondary">{status || 'Writing an answer…'}</p>
              )}
              {!general && citations.length > 0 && <CitationList citations={citations} />}
              {!general && citations.length === 0 && sources.length > 0 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-medium text-text-secondary">Sources</p>
                  {sources.map((s) => (
                    <div key={`${s.n}-${s.path}`} className="space-y-1">
                      <a href={s.pdfUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-text-primary hover:underline [overflow-wrap:anywhere]" title={s.path}>
                        <span className="font-mono text-text-secondary mr-1.5">[{s.n}]</span>
                        <ScrollText className="inline h-4 w-4 mr-1 -mt-0.5 align-middle" aria-hidden="true" />{s.fileName}
                      </a>
                      {s.year && <span className="text-xs text-text-secondary"> ({s.year})</span>}
                      {s.section && <span className="text-xs text-text-secondary"> — clause {s.section}</span>}
                      {/* Exact line / Paragraph / Page dropdowns, as in the chat. */}
                      <SourceDetails href={s.sourceUrl} />
                    </div>
                  ))}
                </div>
              )}
              {answer && queryLogId && !answering && <FeedbackBar queryLogId={queryLogId} />}
              {!general && matches.length > 0 && (
                <p className="text-xs text-text-secondary">Numbers in brackets refer to the sources above and the passages below. Check the figure in the document before relying on it.</p>
              )}
            </div>
          )}
          {!general && meta?.requirement && (
            meta.allMatched ? (
              <div className="px-3 py-2 text-xs text-text-secondary">
                Every result covers <span className="font-medium text-text-primary">{meta.requirement}</span>.
              </div>
            ) : (
              <div className="px-3 py-2 text-xs text-amber-700 bg-amber-50 border-amber-200">
                No passage covers <span className="font-medium">{meta.requirement}</span> together. Showing the
                closest passages instead; check the figure for your plot size in the document.
              </div>
            )
          )}
          {!general && matches.map((m, i) => (
            <div key={`${m.path}-${i}`} className="px-3 py-3 text-sm space-y-1">
              <div className="flex items-center justify-between gap-2">
                <a
                  href={viewUrl(m.server, m.path)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-text-primary font-medium truncate hover:underline"
                  title={m.path}
                >
                  <span className="font-mono text-text-secondary mr-1.5">[{i + 1}]</span>
                  <ScrollText className="inline h-4 w-4 mr-1.5 -mt-0.5 align-middle" aria-hidden="true" />{m.fileName}
                </a>
                <span className="flex items-center gap-2 shrink-0">
                  {(central || stateOfPath(m.path)) && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-border-default text-text-secondary">
                      {central ? 'Central' : stateOfPath(m.path)}
                    </span>
                  )}
                  {(m.docDate || m.year) && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-border-default text-text-secondary" title="Date of the document">
                      {documentDateText({ date: m.docDate ?? null, year: m.year ?? null, estimated: m.dateSource === 'file_name_estimated' || m.dateSource === 'folder_estimated' || m.dateSource === 'estimated' })}
                    </span>
                  )}
                  {m.superseded && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 font-medium" title={m.supersededBy ? `Replaced by ${m.supersededBy}` : 'An older version'}>
                      Superseded
                    </span>
                  )}
                  <span className="text-text-secondary text-xs font-mono">{Math.round(m.score * 100)}% match</span>
                </span>
              </div>
              {m.section && (
                <p className="text-xs text-text-secondary">
                  Clause <span className="text-text-primary">{m.section}</span>
                </p>
              )}
              {m.values && (
                <p className="text-sm px-2 py-1 rounded bg-surface-raised text-text-primary font-medium">{m.values}</p>
              )}
              {m.matchedRow && (
                <p className="text-xs font-mono px-2 py-1 rounded bg-surface-raised text-text-primary">
                  <span className="text-text-secondary">{m.values ? 'Row as printed:' : 'Matching line:'}</span> {m.matchedRow}
                </p>
              )}
              <Excerpt text={m.excerpt} row={m.matchedRow} />
              {typeof m.chunkIndex === 'number' && (
                <a
                  href={sourceUrl(m)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary hover:underline"
                >
                  <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />Show page in the PDF
                </a>
              )}
            </div>
          ))}
          {matches.length === 0 && !loading && !answering && !answer && (
            <div className="px-3 py-3 text-sm text-text-secondary">No matching passages found.</div>
          )}
        </div>
      )}

      {!matches && !err && !notConfigured && !loading && (
        <div className="px-3 py-6 text-sm text-text-secondary text-center">
          {central
            ? 'Search the central codes (NBC, Model Building Bye-Laws, BIS model regulations, …) by meaning — ask a question above.'
            : 'Search the state bylaws by meaning — choose a state, then ask a question above. Central codes are in the Central tab.'}
        </div>
      )}
    </div>
  )
}
