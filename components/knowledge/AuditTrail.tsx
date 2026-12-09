'use client'

import { useCallback, useEffect, useState } from 'react'

import { Empty, Notice, Shimmer, api, btn } from './ui'

interface Ev { id: string; source: string; at: string; actorId: string | null; actorName: string | null; action: string; targetId: string | null; summary: string; before: unknown; after: unknown }

const SOURCES: Array<[string, string]> = [['admin', 'People and roles'], ['registry', 'Registry'], ['rules', 'Rules'], ['folders', 'Folder access'], ['payments', 'Payments'], ['assistant', 'Forgie actions']]

function show(v: unknown): string {
  if (v === null || v === undefined) return 'none'
  if (typeof v === 'string') return v
  return JSON.stringify(v)
}

/** Field-level changes, old struck through, new beside it. */
function Changes({ before, after }: { before: unknown; after: unknown }) {
  const b = before && typeof before === 'object' && !Array.isArray(before) ? (before as Record<string, unknown>) : null
  const a = after && typeof after === 'object' && !Array.isArray(after) ? (after as Record<string, unknown>) : null
  if (!b && !a) return null
  const keys = [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])].filter((k) => JSON.stringify(b?.[k]) !== JSON.stringify(a?.[k]))
  if (keys.length === 0) return null
  return (
    <dl className="mt-1 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-[11px]">
      {keys.slice(0, 12).map((k) => (
        <div key={k} className="contents">
          <dt className="font-mono text-text-muted">{k}</dt>
          <dd className="text-text-primary break-all">
            {b && k in b && <span className="line-through text-text-muted mr-2">{show(b[k]).slice(0, 200)}</span>}
            {a && k in a && <span>{show(a[k]).slice(0, 200)}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The audit trail (feature 12): a ledger of every recorded admin change,
 * newest first, grouped by day. Click a person to follow only their changes,
 * or a target to see its whole history.
 */
export default function AuditTrail() {
  const [sources, setSources] = useState<string[]>(SOURCES.map(([k]) => k))
  const [actor, setActor] = useState<{ id: string; name: string } | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const [events, setEvents] = useState<Ev[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const query = useCallback((before: string | null) => {
    const p = new URLSearchParams({ sources: sources.join(','), limit: '50' })
    if (actor) p.set('actor', actor.id)
    if (target) p.set('target', target)
    if (before) p.set('before', before)
    return `/api/admin/audit?${p}`
  }, [sources, actor, target])

  useEffect(() => {
    setEvents(null)
    void (async () => {
      const r = await api<{ events: Ev[]; next: string | null }>(query(null))
      if (r.error) { setError(r.error); setEvents([]); return }
      setError(null); setEvents(r.data?.events ?? []); setNext(r.data?.next ?? null)
    })()
  }, [query])

  async function more() {
    if (!next) return
    const r = await api<{ events: Ev[]; next: string | null }>(query(next))
    if (r.error) { setError(r.error); return }
    setEvents((e) => [...(e ?? []), ...(r.data?.events ?? [])]); setNext(r.data?.next ?? null)
  }

  const days = new Map<string, Ev[]>()
  for (const e of events ?? []) {
    const d = new Date(e.at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    days.set(d, [...(days.get(d) ?? []), e])
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {SOURCES.map(([k, label]) => (
          <label key={k} className="flex items-center gap-1.5 text-text-secondary">
            <input type="checkbox" checked={sources.includes(k)} onChange={(e) => setSources((s) => (e.target.checked ? [...s, k] : s.filter((x) => x !== k)))} />
            {label}
          </label>
        ))}
      </div>
      {(actor || target) && (
        <div className="text-xs text-text-secondary flex gap-3 items-center">
          Showing only {actor ? <>changes by <b className="text-text-primary">{actor.name}</b></> : null}{actor && target ? ' to ' : ''}{target ? <>the history of <span className="font-mono text-text-primary">{target}</span></> : null}
          <button className={btn.subtle} onClick={() => { setActor(null); setTarget(null) }}>Show all</button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {events === null ? <Shimmer rows={5} /> : events.length === 0 ? <Empty>No recorded changes for this filter.</Empty> : (
        <div className="space-y-5">
          {[...days.entries()].map(([d, list]) => (
            <section key={d}>
              <h3 className="font-mono text-[10px] uppercase tracking-widest text-text-muted border-b border-border-default pb-1 mb-2">{d}</h3>
              <ol className="space-y-2">
                {list.map((e) => (
                  <li key={`${e.source}-${e.id}`} className="grid grid-cols-[52px_1fr] gap-3 text-xs">
                    <time className="font-mono text-text-muted pt-0.5">{new Date(e.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
                    <div>
                      <div className="text-text-primary">
                        {e.actorId ? <button className="underline decoration-dotted hover:text-text-primary" onClick={() => setActor({ id: e.actorId!, name: e.actorName ?? e.actorId! })}>{e.actorName ?? 'unknown user'}</button> : <span className="text-text-muted">system</span>}
                        <span className="text-text-secondary"> · </span>{e.summary}
                      </div>
                      <div className="font-mono text-[10px] text-text-muted">
                        {e.action}{e.targetId ? <> · <button className="underline decoration-dotted" onClick={() => setTarget(e.targetId)}>{e.targetId}</button></> : null}
                      </div>
                      <Changes before={e.before} after={e.after} />
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {next && <button className={btn.subtle} onClick={() => void more()}>Older</button>}
        </div>
      )}
    </div>
  )
}
