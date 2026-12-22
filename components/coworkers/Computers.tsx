'use client'

import { Monitor } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { api, type Computers as Data } from './api'
import css from './coworkers.module.css'

/** The person's own Chrome: whether a coworker can reach it now, a code to connect one, and Remove. */
export default function Computers() {
  const [data, setData] = useState<Data | null>(null)
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => api<Data>('computers').then(setData, () => {}), [])
  useEffect(() => {
    void load()
    const timer = setInterval(() => { if (!document.hidden) void load() }, open ? 3000 : 20_000)
    return () => clearInterval(timer)
  }, [load, open])
  const count = data?.computers.length ?? 0
  // The code has done its work once another computer appears.
  useEffect(() => { setCode(null) }, [count])
  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    await fn().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong.'))
    await load()
  }
  if (!data?.canConnect) return null
  const online = data.computers.filter((c) => c.online).length
  return (
    <div className="border-t border-[color:var(--line)] p-3">
      <button type="button" className={css.row} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Monitor size={18} aria-hidden="true" />
        <span className="flex-1 text-sm">Your Chrome</span>
        <span className="text-[13px] text-[color:var(--soft)]">{online > 0 ? 'Connected' : count > 0 ? 'Not open' : 'Connect'}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-2.5 pb-1 pt-2 text-sm">
          {data.computers.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">{c.name}<span className="text-[color:var(--soft)]"> · {c.online ? 'connected' : 'not open'}</span></span>
              <button type="button" className={css.pill} onClick={() => void act(() => api('computers/remove', { id: c.id }))}>Remove</button>
            </div>
          ))}
          {code
            ? <p>Type this code in the Forge add-on within five minutes:<strong className="mt-1 block select-all text-xl tracking-[0.08em]">{code}</strong></p>
            : <button type="button" className={css.pill} onClick={() => void act(async () => setCode((await api<{ code: string }>('computers/begin', {})).code))}>{count > 0 ? 'Connect another' : 'Get a code'}</button>}
          {error && <p role="alert" className="text-[color:var(--bad)]">{error}</p>}
        </div>
      )}
    </div>
  )
}
