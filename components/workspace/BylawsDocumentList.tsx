'use client'

import { useEffect, useState } from 'react'

/** One document the tab searches (lib/rag/document-list.ts). */
export interface BylawsDocumentEntry {
  path: string
  fileName: string
  date: string | null
  year: number | null
  dateSource: string | null
  estimated: boolean
  status: string | null
  superseded: boolean
  supersededBy: string | null
  amendedBy: string[]
  latest: boolean
  /** New library: how the paper stands, when it is not simply the one that counts. */
  note?: string
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "07 Jan 2022", "2016", or "date not known"; "(estimated)" when guessed from a name. */
export function documentDateText(d: Pick<BylawsDocumentEntry, 'date' | 'year' | 'estimated'>): string {
  const base = d.date
    ? `${d.date.slice(8, 10)} ${MONTHS[Number(d.date.slice(5, 7)) - 1]} ${d.date.slice(0, 4)}`
    : d.year ? String(d.year) : 'date not known'
  return d.estimated && (d.date || d.year) ? `${base} (estimated)` : base
}

/**
 * The documents a Bylaws or Central search covers, newest first, each with
 * its date and a "Superseded" badge for an older version (client brief step
 * 5). `state` set: that state's documents; otherwise `area`.
 */
export default function BylawsDocumentList({ state, area }: { state?: string; area: 'central' | 'all-states' }) {
  const [docs, setDocs] = useState<BylawsDocumentEntry[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    setDocs(null)
    setFailed(false)
    const q = state ? `state=${encodeURIComponent(state)}` : `area=${area}`
    fetch(`/api/nas/bylaws/documents?${q}`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => { if (live && Array.isArray(j?.data?.documents)) setDocs(j.data.documents) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [state, area])

  if (failed) return <p className="text-xs text-text-secondary">The document list could not be loaded; search still works.</p>
  if (!docs) return null
  const superseded = docs.filter((d) => d.superseded).length
  const where = state ? `${state}'s` : area === 'central' ? 'central' : "every state's"
  return (
    <details className="text-xs text-text-secondary">
      <summary className="cursor-pointer select-none hover:text-text-primary">
        Searches {docs.length} {where} document{docs.length === 1 ? '' : 's'}, newest first{superseded ? ` (${superseded} superseded: used only when asked, or when no newer one covers the question)` : ''}
      </summary>
      <ul className="mt-1 ml-1 space-y-0.5">
        {docs.map((d) => (
          <li key={d.path} title={d.path} className="flex flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
            <span className="tabular-nums text-text-secondary min-w-[6.5rem]">{documentDateText(d)}</span>
            <span className={d.superseded ? 'text-text-secondary line-through decoration-1' : 'text-text-primary'}>{d.fileName}</span>
            {d.superseded && (
              <span className="rounded border border-amber-300 bg-amber-50 px-1 text-[10px] font-medium uppercase tracking-wide text-amber-800" title={d.supersededBy ? `Replaced by ${d.supersededBy}` : 'An older version'}>
                Superseded
              </span>
            )}
            {!d.superseded && d.amendedBy.length > 0 && (
              <span className="rounded border border-border-default px-1 text-[10px] uppercase tracking-wide" title={`Amended by ${d.amendedBy.join(', ')}`}>Amended</span>
            )}
            {d.note && !d.superseded && <span className="text-[10px] text-text-secondary">{d.note}</span>}
            {d.latest && <span className="text-[10px] uppercase tracking-wide text-emerald-700">Latest</span>}
            {(d.superseded || d.latest || d.amendedBy.length > 0) && (
              <a href={`/dashboard/redline?path=${encodeURIComponent(d.path)}`} className="text-[10px] uppercase tracking-wide text-text-secondary underline hover:text-text-primary">Compare versions</a>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
