'use client'

import { useState } from 'react'
import useDoorOn from './useDoorOn'

/** Save an answer of the new system as a PDF, or as a checklist to tick, to keep or to send on. */
export default function SaveAnswer({ content }: { content: string }) {
  const [note, setNote] = useState('')
  const on = useDoorOn()
  if (!on || !content.includes('/api/forge-door/') && !content.includes('From Forge ')) return null

  async function save(as: 'answer' | 'checklist') {
    setNote('Making the file…')
    try {
      const res = await fetch('/api/forge-door/save', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: content, as }) })
      if (!res.ok) throw new Error()
      const url = URL.createObjectURL(await res.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = `forge-${as}.pdf`
      link.click()
      URL.revokeObjectURL(url)
      setNote('')
    } catch {
      setNote('The file could not be made.')
    }
  }

  return (
    <div className="max-w-[85%] px-1 font-mono text-[10px] text-text-muted">
      <button type="button" className="underline hover:text-text-primary" onClick={() => void save('answer')}>Save as PDF</button>
      <button type="button" className="ml-3 underline hover:text-text-primary" onClick={() => void save('checklist')}>Save as checklist</button>
      {note && <span className="ml-2">{note}</span>}
    </div>
  )
}
