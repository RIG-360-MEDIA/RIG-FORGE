'use client'

import { Monitor } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { api, type Computers as Data } from './api'
import css from './coworkers.module.css'

type One = Data['computers'][number]
/** What stands in the way there, if anything does. */
export const stateOf = (c: Pick<One, 'online' | 'state' | 'kind'>): string => (!c.online ? (c.kind === 'chrome' ? 'not open' : 'off or not connected') : { open: 'connected', locked: 'the screen is locked', permission: 'Windows is asking something there', paused: 'you paused it there' }[c.state])

/** The person's own Chrome: whether a coworker can reach it now, a code to connect one, and Remove. */
export default function Computers() {
  const [data, setData] = useState<Data | null>(null)
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null)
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
        <span className="flex-1 text-sm">{data.computers.some((c) => c.kind === 'windows') ? 'Your computers' : 'Your Chrome'}</span>
        <span className="text-[13px] text-[color:var(--soft)]">{online > 0 ? 'Connected' : count > 0 ? 'Not open' : 'Connect'}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-3 px-2.5 pb-1 pt-2 text-sm">
          {data.computers.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
              {rename?.id === c.id
                ? <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => api('computers/rename', rename)).then(() => setRename(null)) }}><input autoFocus required maxLength={60} aria-label={`New name of ${c.name}`} className={css.field} value={rename.name} onChange={(e) => setRename({ id: c.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') setRename(null) }} /><button type="submit" className={css.pill}>Save</button></form>
                : <button type="button" className="min-w-0 flex-1 text-left" title="Give it another name" onClick={() => setRename({ id: c.id, name: c.name })}><span className="block truncate">{c.name}</span><span className="block text-[13px] text-[color:var(--soft)]">{stateOf(c)}</span></button>}
              <button type="button" className={css.pill} onClick={() => void act(() => api('computers/remove', { id: c.id }))}>Remove</button>
              {c.old && <p className="w-full text-[13px]">Update Forge Helper on this PC.</p>}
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
