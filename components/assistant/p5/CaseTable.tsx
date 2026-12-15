'use client'

import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'

import { parseSource, sortRows, sourceColumn, type CaseTableModel, type SortDir } from '@/lib/ui/p5/case-table'
import { sanitizeCellParts } from '@/lib/ui/p5/sanitize-cell'

/** One sanitised cell: text, same-origin links and same-origin images only (gap A7). */
function Cell({ raw }: { raw: string }) {
  return (
    <>
      {sanitizeCellParts(raw).map((p, i) =>
        p.kind === 'text' ? <span key={i}>{p.text}</span>
        : p.kind === 'link' ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
        // eslint-disable-next-line @next/next/no-img-element
        : <img key={i} src={p.src} alt={p.alt} loading="lazy" />)}
    </>
  )
}

/** Case table with sortable columns and the source (document, page, status) per row. */
export default function CaseTable({ table }: { table: CaseTableModel }) {
  const [sort, setSort] = useState<{ col: number; dir: SortDir } | null>(null)
  const rows = useMemo(() => (sort ? sortRows(table.rows, sort.col, sort.dir) : table.rows), [table.rows, sort])
  const srcCol = sourceColumn(table.headers)
  const toggle = (col: number) => setSort((s) => (s?.col === col ? (s.dir === 'asc' ? { col, dir: 'desc' } : null) : { col, dir: 'asc' }))

  return (
    <div className="not-prose my-2 overflow-x-auto rounded-md border border-border-default">
      <table className="w-full text-xs">
        <thead className="bg-surface-raised text-left">
          <tr>
            {table.headers.map((h, c) => (
              <th key={c} scope="col" aria-sort={sort?.col === c ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-2 py-1.5 font-medium">
                <button type="button" onClick={() => toggle(c)} className="inline-flex items-center gap-1">
                  <Cell raw={h} />
                  {sort?.col === c ? (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />) : <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-subtle">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((cell, c) => {
                if (c === srcCol) {
                  const s = parseSource(cell)
                  return (
                    <td key={c} className="px-2 py-1.5 align-top text-text-secondary">
                      <span className="text-text-primary">{s.document}</span>
                      {s.page ? <span>, p. {s.page}</span> : null}
                      {s.status ? <span className="ml-1 rounded-full border border-border-default px-1.5 text-[10px]">{s.status}</span> : null}
                      {s.cite ? <span className="ml-1 font-mono">[{s.cite}]</span> : null}
                    </td>
                  )
                }
                return <td key={c} className="px-2 py-1.5 align-top"><Cell raw={cell} /></td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
