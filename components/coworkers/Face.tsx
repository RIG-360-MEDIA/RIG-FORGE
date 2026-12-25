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
  // A folder, a sheet with a cut corner, a stepped tower, an arch, an envelope, a hexagon, a wide screen.
  w04: { colour: '#8f6be8', d: 'M12 24c0-7 4-11 11-11h14c4 0 6 1 8 4l5 6h27c7 0 11 4 11 11v40c0 8-4 12-12 12H24c-8 0-12-4-12-12z', look: [2, 6] },
  w05: { colour: '#e0a526', d: 'M30 10h30c4 0 7 1 10 4l12 12c3 3 4 6 4 10v40c0 9-5 14-14 14H30c-9 0-14-5-14-14V24c0-9 5-14 14-14z', look: [-2, 6] },
  w06: { colour: '#17a3b8', d: 'M40 8h20c6 0 9 3 9 9v14h14c6 0 9 3 9 9v44c0 6-3 9-9 9H17c-6 0-9-3-9-9V40c0-6 3-9 9-9h14V17c0-6 3-9 9-9z', look: [-3, 10] },
  w07: { colour: '#c2554d', d: 'M50 5c25 0 41 17 41 41v39c0 6-4 10-10 10H19c-6 0-10-4-10-10V46C9 22 25 5 50 5z', look: [3, 0] },
  w08: { colour: '#4b9be8', d: 'M22 20c8-2 14 1 20 6 5 4 11 4 16 0 6-5 12-8 20-6 9 1 14 6 15 14 2 11 2 22 0 32-1 9-6 14-15 15-19 2-37 2-56 0-9-1-14-6-15-15-2-10-2-21 0-32 1-8 6-13 15-14z', look: [-3, 4] },
  w09: { colour: '#7f9b3c', d: 'M43 6c5-3 9-3 14 0l27 15c5 3 7 6 7 12v34c0 6-2 9-7 12L57 94c-5 3-9 3-14 0L16 79c-5-3-7-6-7-12V33c0-6 2-9 7-12z', look: [4, -2] },
  w10: { colour: '#d9548f', d: 'M20 17c20-5 40-5 60 0 9 2 15 9 16 18 2 10 2 20 0 30-1 9-7 16-16 18-20 5-40 5-60 0-9-2-15-9-16-18-2-10-2-20 0-30 1-9 7-16 16-18z', look: [-4, -2] },
  // A speech bubble.
  w11: { colour: '#c9a227', d: 'M24 12h52c11 0 18 7 18 18v28c0 11-7 18-18 18H54L34 93c-3 3-6 1-6-3V76h-4C13 76 6 69 6 58V30c0-11 7-18 18-18z', look: [2, -6] },
}
const OWN = ['#b0762c', '#7a8794', '#a65fb5', '#3f8f6b', '#c46a6a', '#5a79b8']
const OTHER = { d: 'M50 6c30 0 44 16 44 44S80 94 50 94 6 78 6 50 20 6 50 6z', look: [0, 0] as [number, number] }

/** Coworkers people make share one shape; the colour comes from their id, so it stays the same. */
export const colourOf = (id: string): string => FACES[id]?.colour ?? OWN[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % OWN.length]!

interface FaceProps { id: string; size?: number; busy?: boolean }

export default function Face({ id, size = 40, busy = false }: FaceProps) {
  const f = FACES[id] ?? OTHER
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className={cn('shrink-0', busy && css.busy)}>
      <path d={f.d} fill={colourOf(id)} />
      <g transform={`translate(${f.look[0]} ${f.look[1]})`}>
        <g className={css.eyes} fill="var(--eye)">
          <rect x="35" y="38" width="9.5" height="21" rx="4.75" transform="rotate(-8 40 48)" />
          <rect x="56" y="38" width="9.5" height="21" rx="4.75" transform="rotate(-8 61 48)" />
        </g>
      </g>
    </svg>
  )
}
