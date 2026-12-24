import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import css from './coworkers.module.css'

export interface Ready { id: string; name: string; about: string; key: string; actions: Array<{ name: string; describe: string; risk: string }> }

/** Services Forge knows already: only a key is missing. */
export default function ReadyTools({ ready, busy, onAdd }: { ready: readonly Ready[]; busy: boolean; onAdd: (id: string, secret: string) => Promise<boolean> }) {
  const [open, setOpen] = useState<string | null>(null)
  const [key, setKey] = useState('')
  if (ready.length === 0) return null
  return (
    <section aria-label="Ready to use" className="mt-6">
      <h3 className="font-semibold">Ready to use</h3>
      <ul>{ready.map((r) => (
        <li key={r.id} className="border-b border-[color:var(--line)] py-3">
          <div className="flex items-center gap-3"><span className="min-w-0 flex-1"><span className="block font-medium">{r.name}</span><span className="block text-[13px] text-[color:var(--soft)]">{r.about}</span></span>{open !== r.id && <button type="button" className={css.pill} aria-label={`Add ${r.name}`} onClick={() => { setKey(''); setOpen(r.id) }}>Add</button>}</div>
          {open === r.id && (
            <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void onAdd(r.id, key).then((ok) => { setKey(''); if (ok) setOpen(null) }) }}>
              <p className="text-sm text-[color:var(--soft)]">{r.key}</p>
              <label className={css.label}>Key<input autoFocus type="password" autoComplete="off" required maxLength={4000} className={css.field} value={key} onChange={(e) => setKey(e.target.value)} /></label>
              <p className="text-[13px] text-[color:var(--soft)]">It stays off until you turn on what coworkers may do with it.</p>
              <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Add {r.name}</button><button type="button" className={css.pill} onClick={() => { setKey(''); setOpen(null) }}>Cancel</button></span>
            </form>
          )}
        </li>
      ))}</ul>
    </section>
  )
}
