'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { RegisterView } from '@/lib/coworkers/register-page'

import { api, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'
import RegisterMake from './RegisterMake'
import RegisterTable from './RegisterTable'

export type OneRegister = Sent<RegisterView>
/** Lists that live on after a job, such as tenders or drawings. Coworkers and people both write into them. */
export default function Registers({ projects, isAdmin, first }: { projects: ReadonlyArray<{ id: string; name: string }>; isAdmin: boolean; first?: string }) {
  const { data, busy, error, act } = useLoad<{ registers: OneRegister[] }>('registers')
  const [open, setOpen] = useState<string | null>(first ?? null)
  const [make, setMake] = useState(false)
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className="mt-4 text-sm text-[color:var(--soft)]">Opening</p>
  const one = data.registers.find((r) => r.id === open)
  if (one) return <RegisterTable key={one.id} register={one} onBack={() => { setOpen(null); void act(async () => {}) }} />
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">Lists that stay, such as tenders or drawings. You can also say to a coworker: “Keep a list of all tenders.”</p>
      <Trouble words={error} />
      {make ? <RegisterMake projects={projects} isAdmin={isAdmin} onCancel={() => setMake(false)} onMade={(id) => { setMake(false); void act(async () => setOpen(id)) }} /> : <button type="button" className={cn(css.pill, css.solid, 'mt-5')} onClick={() => setMake(true)}>New list</button>}
      <ul className="mt-2">
        {data.registers.map((r) => (
          <li key={r.id} className={cn(LINE, 'flex flex-wrap items-center gap-x-4 gap-y-1')}>
            <button type="button" className="min-w-0 flex-1 basis-52 text-left" onClick={() => setOpen(r.id)}><span className="block break-words font-semibold"><Plain text={r.name} /></span><span className={SOFT}>{r.whose} · {r.open} open{r.closed > 0 && `, ${r.closed} closed`}</span></button>
            {r.waits && <p className="order-last w-full text-sm">{r.mayAgree ? 'Somebody wants the whole company to use this list.' : 'Waits for an admin. Until then only you see it.'}{r.mayAgree && <button type="button" className={cn(css.pill, css.solid, 'ml-3')} disabled={busy} onClick={() => void act(() => api('registers', { what: 'agree', id: r.id }))}>Let everyone use it</button>}</p>}
            <span className="flex flex-wrap gap-x-4 text-[13px]"><a className={css.text} href={`/api/coworkers/registers/${encodeURIComponent(r.id)}`} download>Save as Excel</a>{r.mayDelete && <Small off={busy} sure={`Delete “${r.name}” with its ${r.open + r.closed} rows for good?`} label={`Delete ${r.name}`} onClick={() => void act(() => api('registers', { what: 'delete', id: r.id }))}>Delete</Small>}</span>
          </li>
        ))}
      </ul>
      {data.registers.length === 0 && !make && <p className="mt-4 text-[color:var(--soft)]">No lists yet.</p>}
    </>
  )
}
