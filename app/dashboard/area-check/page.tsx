'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'

interface Check { sheet: string; label: string; kind: string; stated: number; computed: number; status: 'ok' | 'wrong' | 'unreconciled'; how: string; row: number; col: number }
interface Report { fileName: string; path: string; sheets: Array<{ name: string; rows: string[][]; checks: Check[] }>; checked: number; wrong: number; unreconciled: number; incomplete?: boolean }

const fmt = (n: number) => (Math.abs(n) >= 100 ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : String(Math.round(n * 10000) / 10000))

/** One cell of the sheet as the firm wrote it, with the checker's mark on it. */
function Cell({ text, check }: { text: string; check?: Check }) {
  if (!check) return <td className="px-2 py-0.5 whitespace-nowrap text-text-secondary">{text}</td>
  if (check.status === 'ok') {
    return <td className="px-2 py-0.5 whitespace-nowrap text-text-primary" title={`Checked: ${check.how}`}>{text}<span className="ml-1 text-status-success" aria-label="checked">✓</span></td>
  }
  if (check.status === 'wrong') {
    return (
      <td className="px-2 py-0.5 whitespace-nowrap bg-status-danger/10" title={check.how}>
        <del className="text-status-danger decoration-1">{text}</del>
        <span className="ml-1 font-medium text-text-primary">{fmt(check.computed)}</span>
      </td>
    )
  }
  return <td className="px-2 py-0.5 whitespace-nowrap text-text-primary underline decoration-dotted decoration-text-muted" title={check.how}>{text}</td>
}

/**
 * Area statement checker (feature 8). The sheet is shown as written; every
 * number the checker could recompute carries its verdict in place: a tick,
 * a struck number with the right one beside it, or a dotted underline where
 * the layout did not let it reconcile a total. Nothing is rewritten.
 */
function AreaCheck() {
  const params = useSearchParams()
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const server = params.get('server'), path = params.get('path')
    if (!server || !path) { setError('Open this from a spreadsheet in Files ("Check the arithmetic").'); return }
    fetch(`/api/area-check?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`, { credentials: 'include' })
      .then((r) => r.json()).then((j) => (j.error ? setError(j.error) : setReport(j.data)))
      .catch(() => setError('Could not check this file'))
  }, [params])

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <header className="space-y-1">
        <h1 className="font-mono text-xs uppercase tracking-widest text-text-muted">Arithmetic check</h1>
        {report && <p className="text-sm text-text-primary">{report.fileName}</p>}
      </header>
      {error && <p className="text-sm text-status-danger">{error}</p>}
      {!report && !error && <p className="text-xs text-text-secondary">Reading the sheet and recomputing its numbers…</p>}
      {report && (
        <>
          <p className="text-sm">
            {report.checked === 0
              ? 'No totals, sq m / sq ft pairs or FAR and coverage figures found to check in this file.'
              : <>
                  <b>{report.checked - report.wrong - report.unreconciled}</b> numbers check out
                  {report.wrong > 0 ? <>, <b className="text-status-danger">{report.wrong} do not match their own arithmetic</b> (the computed value is beside each; a sq ft column may also hold a different quantity, so check the cell)</> : ', none disagree with their arithmetic'}
                  {report.unreconciled > 0 ? <>; {report.unreconciled} totals could not be traced to the rows above them (dotted), so check those by hand</> : ''}.
                </>}
          </p>
          {report.incomplete && <p className="text-sm text-status-danger">This file is very long: only its first part was checked.</p>}
          <p className="text-[11px] text-text-muted">Checks totals against the rows above them, sq m against sq ft (x 10.7639), and the FAR and ground-coverage arithmetic. It does not check the numbers against the bylaws.</p>
          {report.sheets.filter((s) => s.rows.length).map((s) => {
            const at = new Map(s.checks.map((c) => [`${c.row}:${c.col}`, c]))
            const wrong = s.checks.filter((c) => c.status === 'wrong')
            return (
              <section key={s.name} className="space-y-2">
                <h2 className="font-mono text-[10px] uppercase tracking-widest text-text-muted">Sheet: {s.name} · {s.checks.length} checked{wrong.length ? ` · ${wrong.length} not matching` : ''}</h2>
                {wrong.length > 0 && (
                  <ul className="text-xs space-y-0.5">
                    {wrong.map((c, i) => <li key={i}><span className="text-text-primary">{c.label}</span>: says {fmt(c.stated)}, computes to <b>{fmt(c.computed)}</b> ({c.how})</li>)}
                  </ul>
                )}
                <div className="overflow-x-auto border border-border-default rounded-card">
                  <table className="text-xs tabular-nums">
                    <tbody>
                      {s.rows.map((r, i) => (
                        <tr key={i} className="border-b border-border-default last:border-0">
                          {r.map((cell, j) => <Cell key={j} text={cell} check={at.get(`${i}:${j}`)} />)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}

export default function AreaCheckPage() {
  return <Suspense fallback={null}><AreaCheck /></Suspense>
}
