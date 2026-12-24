'use client'

import { ArrowDown } from 'lucide-react'
import { useEffect, useState } from 'react'

import css from './coworkers.module.css'

/** Something waits for the person further down, out of sight. One pill says so and leads there. */
export default function Jump({ id, words }: { id: string | null; words: string }) {
  const [away, setAway] = useState(false)
  useEffect(() => {
    const card = id === null ? null : document.getElementById(id)
    if (!card) { setAway(false); return }
    const watch = new IntersectionObserver(([e]) => { if (e) setAway(!e.isIntersecting) }, { threshold: 0.15 })
    watch.observe(card)
    return () => watch.disconnect()
  }, [id])
  if (!away || id === null) return null
  const go = () => {
    const card = document.getElementById(id)
    card?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    card?.focus({ preventScroll: true })
  }
  return <div className={css.jump}><button type="button" className={css.jumpTo} onClick={go}>{words}<ArrowDown size={15} aria-hidden="true" /></button></div>
}
