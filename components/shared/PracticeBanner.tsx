import { createElement } from 'react'

/** Marks the practice site (scripts/ops/practice-site.sh). Renders nothing anywhere else. */
export default function PracticeBanner() {
  if (process.env.NEXT_PUBLIC_PRACTICE_SITE !== '1') return null
  return createElement(
    'div',
    {
      role: 'note',
      style: {
        position: 'fixed',
        top: 0,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 2147483647,
        pointerEvents: 'none', // never in the way of a click
        whiteSpace: 'nowrap',
        background: '#b91c1c',
        color: '#fff',
        font: '700 12px/1 system-ui, sans-serif',
        padding: '6px 12px',
        borderRadius: '0 0 8px 8px',
      },
    },
    'PRACTICE SITE - made-up data',
  )
}
