'use client'

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'

interface Doc { id: string; fileName: string; title: string | null; status: string; docType: string; year: number | null; jurisdictionState: string | null; supersedesId: string | null; amendsId: string | null }
type Part = { op: 'eq' | 'del' | 'ins'; text: string }
type Seg =
  | { kind: 'same'; paras: string[]; hidden?: number; hiddenAt?: number }
  | { kind: 'changed'; before: string; after: string; parts: Part[] }
  | { kind: 'removed'; paras: string[]; hidden?: number; hiddenAt?: number }
  | { kind: 'added'; paras: string[]; hidden?: number; hiddenAt?: number }
interface NumberChange { segment: number; context: string; from: string[]; to: string[] }
interface Result {
  older: Doc; newer: Doc; passages: [number, number]; segments: Seg[]; numbers: NumberChange[]; truncated: boolean; rewritten: boolean; incomplete?: boolean
  stats: { paragraphsA: number; paragraphsB: number; same: number; changed: number; removed: number; added: number; unchangedShareA: number; unchangedShareB: number }
}

const label = (d: Doc) => `${d.fileName} (${d.status}${d.year ? `, ${d.year}` : ''})`

/** The sibling to compare with by default: the notified text of a draft, the replacement of a superseded edition, else another version. */
function defaultOther(doc: Doc, family: Doc[]): Doc | null {
  if (doc.status === 'draft') return family.find((f) => f.status === 'notified' && f.docType === doc.docType) ?? family.find((f) => f.status !== 'draft') ?? null
  return family.find((f) => f.supersedesId === doc.id) ?? family.find((f) => doc.supersedesId === f.id) ?? family.find((f) => f.docType === doc.docType && f.year !== doc.year) ?? family[0] ?? null
}

const KIND_BAR: Record<Seg['kind'], string> = { same: 'bg-border-default', changed: 'bg-status-warning', removed: 'bg-status-danger', added: 'bg-status-success' }

function units(s: Seg): number {
  if (s.kind === 'changed') return 1
  return s.paras.length + (s.hidden ?? 0)
}

/**
 * Draft vs notified redline (feature 5). The ribbon at the top is the whole
 * newer document drawn to scale, one sliver per sentence run, coloured by what
 * happened to it, so where the changes cluster is visible before any reading.
 * Numbers that changed are listed first: for a bylaw that is usually the news.
 */
function Redline() {
  const params = useSearchParams()
  const [doc, setDoc] = useState<Doc | null>(null)
  const [family, setFamily] = useState<Doc[]>([])
  const [other, setOther] = useState<string>('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refs = useRef<Record<number, HTMLElement | null>>({})

  useEffect(() => {
    const q = params.get('id') ? `id=${encodeURIComponent(params.get('id')!)}` : params.get('path') ? `path=${encodeURIComponent(params.get('path')!)}` : ''
    if (!q) { setError('Open this from a bylaws document list ("Compare versions").'); return }
    fetch(`/api/redline/family?${q}`, { credentials: 'include' }).then((r) => r.json()).then((j) => {
      if (j.error) { setError(j.error); return }
      setDoc(j.data.document); setFamily(j.data.family)
      const d = defaultOther(j.data.document, j.data.family)
      if (d) setOther(d.id)
    }).catch(() => setError('Could not load the document'))
  }, [params])

  useEffect(() => {
    if (!doc || !other) return
    setBusy(true); setError(null); setResult(null)
    fetch(`/api/redline?a=${encodeURIComponent(doc.id)}&b=${encodeURIComponent(other)}`, { credentials: 'include' }).then((r) => r.json()).then((j) => {
      setBusy(false)
      if (j.error) setError(j.error); else setResult(j.data)
    }).catch(() => { setBusy(false); setError('Could not compare the documents') })
  }, [doc, other])

  const total = useMemo(() => (result ? result.segments.reduce((n, s) => n + units(s), 0) : 0), [result])
  const jump = (i: number) => refs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'center' })

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-5">
      <header className="space-y-2">
        <h1 className="font-mono text-xs uppercase tracking-widest text-text-muted">What changed</h1>
        {doc && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-text-primary">{label(doc)}</span>
            <span className="text-text-muted">compared with</span>
            {family.length ? (
              <select className="bg-surface-raised border border-border-default rounded-card px-2 py-1 text-xs" value={other} onChange={(e) => setOther(e.target.value)}>
                {family.map((f) => <option key={f.id} value={f.id}>{label(f)}</option>)}
              </select>
            ) : <span className="text-text-secondary text-xs">no other version of this document in the registry</span>}
          </div>
        )}
      </header>

      {error && <p className="text-sm text-status-danger">{error}</p>}
      {busy && <p className="text-xs text-text-secondary">Reading both documents and comparing them sentence by sentence…</p>}

      {result && (
        <>
          <section className="space-y-1">
            <p className="text-xs text-text-secondary">
              From <b className="text-text-primary">{label(result.older)}</b> to <b className="text-text-primary">{label(result.newer)}</b>.{' '}
              {Math.round(result.stats.unchangedShareA * 100)}% of the older text is unchanged; {result.stats.changed} sentences edited, {result.stats.removed} removed, {result.stats.added} added.
              {result.truncated ? ' Very long document: compared up to the first 900,000 characters.' : ''}
              {result.incomplete ? ' Some very full pages could not be read whole, so a difference there may be missing or wrong.' : ''}
              {result.rewritten ? ' This is a rewritten edition rather than an amended one: unchanged sentences are matched wherever they sit, and only excerpts of the removed and added text are shown.' : ''}
            </p>
            <div className="flex h-3 w-full overflow-hidden rounded-sm" role="img" aria-label="Where in the document the changes are">
              {result.segments.map((s, i) => (
                <button key={i} title={s.kind} onClick={() => jump(i)} className={`${KIND_BAR[s.kind]} h-full`} style={{ width: `${(units(s) / Math.max(1, total)) * 100}%`, minWidth: s.kind === 'same' ? 0 : 2 }} />
              ))}
            </div>
            <p className="text-[10px] text-text-muted font-mono">grey unchanged · amber edited · red removed · green added</p>
          </section>

          {result.numbers.length > 0 && (
            <section>
              <h2 className="font-mono text-[10px] uppercase tracking-widest text-text-muted mb-1">Numbers that changed ({result.numbers.length})</h2>
              <ol className="divide-y divide-border-default border border-border-default rounded-card">
                {result.numbers.map((n, i) => (
                  <li key={i}>
                    <button onClick={() => jump(n.segment)} className="w-full text-left px-3 py-1.5 text-xs hover:bg-surface-raised grid grid-cols-[minmax(7rem,max-content)_1fr] gap-3">
                      <span className="font-mono tabular-nums"><span className="line-through text-status-danger">{n.from.join(', ')}</span> <span className="text-text-muted">to</span> <span className="text-status-success font-medium">{n.to.join(', ')}</span></span>
                      <span className="text-text-secondary">…{n.context}…</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}

          <article className="text-sm leading-relaxed space-y-2">
            {result.segments.map((s, i) => (
              <div key={i} ref={(el) => { refs.current[i] = el }}>
                {s.kind === 'same' && (
                  <div className="text-text-secondary">
                    {s.paras.map((p, j) => (
                      <div key={j}>
                        {s.hidden && j === s.hiddenAt && <p className="my-1 text-[11px] font-mono text-text-muted">… {s.hidden} unchanged sentences …</p>}
                        <p>{p}</p>
                      </div>
                    ))}
                  </div>
                )}
                {s.kind === 'changed' && (
                  <p className="border-l-2 border-status-warning pl-2 text-text-primary">
                    {s.parts.map((p, j) => p.op === 'eq' ? <span key={j}>{p.text}</span>
                      : p.op === 'del' ? <del key={j} className="text-status-danger decoration-1 px-0.5">{p.text}</del>
                        : <ins key={j} className="text-status-success no-underline bg-status-success/10 px-0.5">{p.text}</ins>)}
                  </p>
                )}
                {s.kind === 'removed' && (
                  <div className="border-l-2 border-status-danger pl-2">
                    <p className="text-[10px] font-mono uppercase tracking-widest text-status-danger">Removed</p>
                    {s.paras.map((p, j) => <div key={j}>{s.hidden && j === s.hiddenAt && <p className="text-[11px] font-mono text-text-muted">… {s.hidden} more removed …</p>}<p><del className="text-text-secondary decoration-1">{p}</del></p></div>)}
                  </div>
                )}
                {s.kind === 'added' && (
                  <div className="border-l-2 border-status-success pl-2">
                    <p className="text-[10px] font-mono uppercase tracking-widest text-status-success">Added</p>
                    {s.paras.map((p, j) => <div key={j}>{s.hidden && j === s.hiddenAt && <p className="text-[11px] font-mono text-text-muted">… {s.hidden} more added …</p>}<p className="text-text-primary">{p}</p></div>)}
                  </div>
                )}
              </div>
            ))}
          </article>
        </>
      )}
    </div>
  )
}

export default function RedlinePage() {
  return <Suspense fallback={null}><Redline /></Suspense>
}
