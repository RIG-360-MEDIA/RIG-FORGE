'use client'

import { useEffect, useState } from 'react'

import type { StateRow } from '@/lib/rag/forge-door/reply'

/** How far each state's rules can be relied on: papers held, last exam, known gaps. */
export default function StatesPage() {
  const [states, setStates] = useState<StateRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/forge-door/states', { credentials: 'include' })
      .then(async (res) => {
        const j = (await res.json().catch(() => null)) as { data?: StateRow[] | null; error?: string | null } | null
        if (!res.ok || !j?.data) throw new Error(j?.error || 'Could not load the states')
        setStates(j.data)
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load the states'))
  }, [])

  return (
    <div className="p-4 max-w-3xl">
      <h1 className="text-lg text-text-primary">Rules by state</h1>
      <p className="mt-1 text-xs text-text-muted">The papers were sorted by AI and not checked by a person. Open the page before you rely on a figure.</p>
      {error && <p className="mt-3 text-sm text-status-danger">{error}</p>}
      {!states && !error && <p className="mt-3 text-sm text-text-muted">Loading…</p>}
      {states && (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-text-muted">
              <th className="py-1 pr-3 font-normal">State</th>
              <th className="py-1 pr-3 font-normal">Rule parts held</th>
              <th className="py-1 pr-3 font-normal">Last exam</th>
              <th className="py-1 font-normal">Known gaps</th>
            </tr>
          </thead>
          <tbody>
            {states.map((s) => (
              <tr key={s.name} className="border-t border-border-default align-top text-text-primary">
                <td className="py-1 pr-3">{s.name}</td>
                <td className="py-1 pr-3">{s.papers}</td>
                <td className="py-1 pr-3">
                  {s.score ? `${s.score.right} of ${s.score.asked} right, ${s.score.dangerous} dangerously wrong (${s.score.when})` : 'not tested yet'}
                </td>
                <td className="py-1">{s.gaps.join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
