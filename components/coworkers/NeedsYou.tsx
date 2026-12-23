'use client'

import { useEffect, useRef } from 'react'

import { cn } from '@/components/ui/cn'

import type { JobFile, Waiting } from './api'
import css from './coworkers.module.css'
import WaitCard from './WaitCard'

interface NeedsProps { cards: Waiting[]; /** The bell leads to the cards of one job. */ first: string | null; onJob: (id: string) => void; hasDevice: boolean; canSayDone: boolean; nameOf: (id: string) => string; onDone: () => void; onAddDevice: () => void; onFile: (f: JobFile) => void }

/** Everything that waits for this person, from all their jobs, oldest first. */
export default function NeedsYou({ cards, first, onJob, ...more }: NeedsProps) {
  const came = useRef(false)
  const wanted = cards.find((c) => c.jobId === first)?.id ?? null
  useEffect(() => {
    if (came.current || !wanted) return
    came.current = true
    const card = document.getElementById(`card-${wanted}`)
    card?.scrollIntoView({ block: 'center' })
    card?.focus({ preventScroll: true })
  }, [wanted])
  return (
    <div className={cn('mx-auto flex w-full max-w-2xl flex-col items-center gap-4 px-4 pb-10 md:px-6', css.come)}>
      <h2 className="w-full max-w-[34rem] text-[1.6rem] font-medium tracking-tight">Needs you</h2>
      {cards.length === 0 ? <p className="w-full max-w-[34rem] text-[color:var(--soft)]">Nothing waits for you.</p> : cards.map((c) => <WaitCard key={c.id} card={c} onJob={onJob} {...more} />)}
    </div>
  )
}
