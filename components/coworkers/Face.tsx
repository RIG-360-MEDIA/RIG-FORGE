import { cn } from '@/components/ui/cn'

import css from './coworkers.module.css'

/** Each coworker has its own shape and colour, cut from the things architects draw. `look` moves the eyes. */
const FACES: Record<string, { colour: string; d: string; look: [number, number] }> = {
  // A keystone: the stone that holds an arch together.
  w01: { colour: '#e2703a', d: 'M19 9 C39 2 61 2 81 9 C91 12 97 20 95 30 L85 80 C83 90 76 95 66 95 L34 95 C24 95 17 90 15 80 L5 30 C3 20 9 12 19 9z', look: [5, -3] },
  // A window, tilted.
  w02: { colour: '#5b7cfa', d: 'M23 7l60 8a12 12 0 0 1 10 13l-8 55a12 12 0 0 1-13 10l-55-8A12 12 0 0 1 7 72l5-54A12 12 0 0 1 23 7z', look: [-3, 0] },
  // A quatrefoil: looks in four directions.
  w03: { colour: '#2fa37c', d: 'M50 4a24 24 0 0 1 23.5 23A24 24 0 0 1 96 50a24 24 0 0 1-22.5 23A24 24 0 0 1 50 96a24 24 0 0 1-23.5-23A24 24 0 0 1 4 50a24 24 0 0 1 22.5-23A24 24 0 0 1 50 4z', look: [5, -4] },
  // A wide screen, softly rounded.
  w04: { colour: '#8f6be8', d: 'M12 24c0-7 4-11 11-11h14c4 0 6 1 8 4l5 6h27c7 0 11 4 11 11v40c0 8-4 12-12 12H24c-8 0-12-4-12-12z', look: [2, 6] },
  w05: { colour: '#e0a526', d: 'M30 10h30c4 0 7 1 10 4l12 12c3 3 4 6 4 10v40c0 9-5 14-14 14H30c-9 0-14-5-14-14V24c0-9 5-14 14-14z', look: [-2, 6] },
  w10: { colour: '#d9548f', d: 'M20 17c20-5 40-5 60 0 9 2 15 9 16 18 2 10 2 20 0 30-1 9-7 16-16 18-20 5-40 5-60 0-9-2-15-9-16-18-2-10-2-20 0-30 1-9 7-16 16-18z', look: [-4, -2] },
}
const OTHER = { colour: '#b0762c', d: 'M50 6c30 0 44 16 44 44S80 94 50 94 6 78 6 50 20 6 50 6z', look: [0, 0] as [number, number] }

export const colourOf = (id: string): string => (FACES[id] ?? OTHER).colour

interface FaceProps { id: string; size?: number; busy?: boolean }

export default function Face({ id, size = 40, busy = false }: FaceProps) {
  const f = FACES[id] ?? OTHER
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={cn('shrink-0', busy && css.busy)}>
      <path d={f.d} fill={f.colour} />
      <g transform={`translate(${f.look[0]} ${f.look[1]})`}>
        <g className={css.eyes} fill="var(--eye)">
          <rect x="35" y="38" width="9.5" height="21" rx="4.75" transform="rotate(-8 40 48)" />
          <rect x="56" y="38" width="9.5" height="21" rx="4.75" transform="rotate(-8 61 48)" />
        </g>
      </g>
    </svg>
  )
}
