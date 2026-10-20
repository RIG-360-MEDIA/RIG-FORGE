'use client'

import { useState } from 'react'

// Lets a member set/clear their personal email. Used by the Workspace "Work"
// mail filter so mail from a teammate's personal address still counts as work mail.
export default function PersonalEmailCard({ initial, onSaved }: { initial: string | null; onSaved: () => void }) {
  const [value, setValue] = useState(initial ?? '')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  const dirty = value.trim().toLowerCase() !== (initial ?? '').toLowerCase()

  async function save() {
    setSaving(true)
    setMsg('')
    try {
      const res = await fetch('/api/users/me/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ personalEmail: value.trim() || null }),
      })
      const j = await res.json()
      if (!res.ok || j.error) {
        setMsg(j.error || 'Failed to save')
        return
      }
      setMsg('Saved')
      onSaved()
    } catch {
      setMsg('Network error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          id="personal-email"
          type="email"
          value={value}
          onChange={(e) => { setValue(e.target.value); setMsg('') }}
          placeholder="you@personal.com"
          className="flex-1 min-w-0 h-10 px-3 bg-background-primary border border-border-default rounded-lg text-sm text-text-primary placeholder:text-text-muted focus:border-accent transition-colors"
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !dirty}
          className="h-10 px-4 rounded-lg bg-accent text-accent-on font-mono text-xs tracking-[0.12em] hover:bg-accent-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {saving ? 'SAVING…' : 'SAVE'}
        </button>
      </div>
      <p role="status" className="text-xs text-text-secondary empty:hidden">{msg}</p>
    </div>
  )
}
