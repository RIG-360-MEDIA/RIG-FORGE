'use client'

import { useEffect, useRef, useState } from 'react'

/** "Ask with a photo or plan": the words on it are read at the office and put into the question box, to be seen and edited first. */
export default function PictureWords({ onWords }: { onWords: (text: string) => void }) {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/api/forge-door/words', { credentials: 'include' }).then((res) => setOn(res.ok)).catch(() => setOn(false))
  }, [])
  if (!on) return null

  async function read(file: File) {
    setBusy(true); setNote('')
    try {
      const form = new FormData()
      form.set('picture', file)
      const res = await fetch('/api/forge-door/words', { method: 'POST', credentials: 'include', body: form })
      const j = (await res.json().catch(() => null)) as { data?: { text?: string } | null; error?: string | null } | null
      if (!res.ok || typeof j?.data?.text !== 'string') throw new Error(j?.error || 'The picture could not be read')
      if (!j.data.text) setNote('No words could be read on that picture.')
      else onWords(`Words read from my picture (check them):\n${j.data.text}\nMy question: `)
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'The picture could not be read')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="px-1 pb-1 font-mono text-[10px] text-text-muted">
      <label className="cursor-pointer underline hover:text-text-primary">
        {busy ? 'Reading the picture…' : 'Add a photo of a paper or plan'}
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/tiff" className="sr-only" disabled={busy}
          onChange={(e) => { const file = e.target.files?.[0]; if (file) void read(file) }} />
      </label>
      {note && <span className="ml-2">{note}</span>}
    </div>
  )
}
