'use client'

import { useState } from 'react'

const BOX = 'w-full rounded-card border border-border-default bg-transparent px-2 py-1 text-sm text-text-primary'

/** The architect's figures in, an Excel area statement with formulas out. */
export default function AreaStatementPage() {
  const [head, setHead] = useState({ project: '', plotArea: '', permittedFar: '', permittedCoverage: '', groundCovered: '', source: '' })
  const [floors, setFloors] = useState([{ name: 'Ground floor', builtUp: '', exempt: '' }])
  const [note, setNote] = useState('')
  const fields: Array<[keyof typeof head, string]> = [
    ['project', 'Project'], ['plotArea', 'Plot area (sq m)'], ['permittedFar', 'Permitted FAR'], ['permittedCoverage', 'Permitted ground coverage (%)'],
    ['groundCovered', 'Ground covered area (sq m)'], ['source', 'Where the permitted figures are from (paper and page)'],
  ]
  const set = (i: number, key: 'name' | 'builtUp' | 'exempt', value: string) => setFloors((all) => all.map((f, n) => (n === i ? { ...f, [key]: value } : f)))

  async function make() {
    setNote('Making the file…')
    const res = await fetch('/api/forge-door/area-statement', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project: head.project, source: head.source,
        plotArea: Number(head.plotArea), permittedFar: Number(head.permittedFar), permittedCoverage: Number(head.permittedCoverage), groundCovered: Number(head.groundCovered),
        floors: floors.map((f) => ({ name: f.name, builtUp: Number(f.builtUp), exempt: Number(f.exempt) })),
      }),
    }).catch(() => null)
    if (!res?.ok) {
      const j = (await res?.json().catch(() => null)) as { error?: string } | null | undefined
      setNote(j?.error ?? 'The file could not be made.')
      return
    }
    const url = URL.createObjectURL(await res.blob())
    const link = document.createElement('a')
    link.href = url
    link.download = 'area-statement.xlsx'
    link.click()
    URL.revokeObjectURL(url)
    setNote('')
  }

  return (
    <div className="p-4 max-w-2xl space-y-3">
      <h1 className="text-lg text-text-primary">Area statement</h1>
      {fields.map(([key, label]) => (
        <label key={key} className="block text-xs text-text-muted">{label}
          <input className={BOX} value={head[key]} inputMode={key === 'project' || key === 'source' ? 'text' : 'decimal'} onChange={(e) => setHead({ ...head, [key]: e.target.value })} />
        </label>
      ))}
      <p className="text-xs text-text-muted">Floors: name, built-up area, area not counted in FAR (sq m)</p>
      {floors.map((floor, i) => (
        <div key={i} className="flex gap-2">
          <input aria-label="Floor" className={BOX} value={floor.name} onChange={(e) => set(i, 'name', e.target.value)} />
          <input aria-label="Built-up area" className={BOX} inputMode="decimal" value={floor.builtUp} onChange={(e) => set(i, 'builtUp', e.target.value)} />
          <input aria-label="Not counted in FAR" className={BOX} inputMode="decimal" value={floor.exempt} onChange={(e) => set(i, 'exempt', e.target.value)} />
        </div>
      ))}
      <div className="flex gap-4 text-sm">
        <button type="button" className="underline" onClick={() => setFloors([...floors, { name: `Floor ${floors.length}`, builtUp: '', exempt: '' }])}>Add a floor</button>
        <button type="button" className="underline" onClick={() => void make()}>Make the Excel file</button>
      </div>
      {note && <p className="text-xs text-text-muted">{note}</p>}
    </div>
  )
}
