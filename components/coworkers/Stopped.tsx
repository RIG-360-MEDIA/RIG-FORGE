'use client'

import { CircleSlash } from 'lucide-react'

import type { Switch } from './api'
import { when } from './bits'
import css from './coworkers.module.css'

/** Everyone sees at once why nothing runs, who stopped it, and since when. */
export default function Stopped({ off }: { off: Switch[] }) {
  if (off.length === 0) return null
  const all = off.find((s) => s.scope === 'all')
  return (
    <p role="status" className={css.stopped}>
      <CircleSlash size={16} aria-hidden="true" className="mt-[3px] shrink-0" />
      {all
        ? <span><strong className="font-semibold">All coworkers are stopped.</strong> {all.by} stopped them, {when(all.at)}. Nothing runs and nothing is sent.</span>
        : <span>Stopped for now: {off.map((s) => (s.scope === 'person' ? `the jobs of ${s.name}` : s.name)).join(', ')}.</span>}
    </p>
  )
}
