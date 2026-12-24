'use client'

import { useEffect } from 'react'

import type { JobFile, Waiting } from './api'
import css from './coworkers.module.css'
import { usePicture } from './usePicture'

/** From 0 to 1000, from the left and from the top. */
interface Place { x: number; y: number; file: JobFile | null }

/** A press at a marked place in a picture. Null for every other card. */
export function placeOf(card: Waiting): Place | null {
  const d = card.details as { picture?: unknown; x?: unknown; y?: unknown } | null
  if (!['apps', 'site'].includes(card.tool) || typeof d?.picture !== 'string' || typeof d.x !== 'number' || typeof d.y !== 'number') return null
  return { x: d.x, y: d.y, file: card.facts?.files[0] ?? null }
}

function Seen({ file, x, y, onSeen }: { file: JobFile; x: number; y: number; onSeen: (seen: boolean) => void }) {
  const { src, bad, onBad } = usePicture(file.id, file.type)
  useEffect(() => { if (bad) onSeen(false) }, [bad, onSeen])
  if (bad) return <p role="alert" className="mt-3 text-sm text-[color:var(--bad)]">The picture cannot be shown, so this cannot be allowed.</p>
  if (!src) return <p role="status" className="mt-3 text-sm text-[color:var(--soft)]">Opening the picture</p>
  return (
    <span className={css.press}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private picture from memory; the image service must not see it */}
      <img src={src} alt={`The window. The press goes to the ring, ${Math.round(x / 10)}% from the left and ${Math.round(y / 10)}% from the top.`} onLoad={() => onSeen(true)} onError={onBad} />
      <span aria-hidden="true" className={css.ring} style={{ left: `${x / 10}%`, top: `${y / 10}%` }} />
    </span>
  )
}

/** Nobody can say yes to a place they cannot see. */
export default function PressAt({ place, onSeen }: { place: Place; onSeen: (seen: boolean) => void }) {
  if (!place.file || place.file.gone) return <p role="alert" className="mt-3 text-sm text-[color:var(--soft)]">The picture was deleted, so this cannot be allowed any more.</p>
  return <Seen file={place.file} x={place.x} y={place.y} onSeen={onSeen} />
}
