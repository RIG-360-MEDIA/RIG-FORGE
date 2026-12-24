import { Ellipsis } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import css from './coworkers.module.css'

const PLACES = [['help', 'Report a problem'], ['keep', 'Keep or delete this talk']] as const

/** What is needed now and then for one talk. Each entry opens its place, with this talk chosen already. */
export default function JobMenu({ onPlace, onWake }: { onPlace: (part: string) => void; onWake: () => void }) {
  const [open, setOpen] = useState(false)
  const at = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event): void => { if (!(e.target instanceof Node && at.current?.contains(e.target))) setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away) }
  }, [open])
  return (
    <span ref={at} className="relative" onKeyDown={(e) => { if (e.key === 'Escape' && open) { setOpen(false); at.current?.querySelector('button')?.focus() } }}>
      <button type="button" className={css.round} aria-label="More for this talk" aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis size={18} aria-hidden="true" /></button>
      {open && <span className={css.menu}><button type="button" onClick={() => { setOpen(false); onWake() }}>Go on when something comes</button>{PLACES.map(([id, name]) => <button key={id} type="button" onClick={() => { setOpen(false); onPlace(id) }}>{name}</button>)}</span>}
    </span>
  )
}
