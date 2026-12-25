import type { LineChange } from '@/lib/coworkers/skill-check'

import { Plain } from './bits'

/** Only the lines that changed: the old one struck out, the new one under it. */
export default function Changed({ lines, name = 'What changes' }: { lines: readonly LineChange[]; name?: string }) {
  if (lines.length === 0) return null
  return (
    <ul aria-label={name} className="mt-2 flex flex-col gap-1.5 text-sm">
      {lines.map((c, i) => <li key={i} className="whitespace-pre-wrap break-words">{c.was !== null && <del className="block text-[color:var(--soft)]"><span className="sr-only">Before: </span><Plain text={c.was} /></del>}{c.now !== null && <ins className="block no-underline"><span className="sr-only">Now: </span>{c.was === null && <span className="text-[color:var(--good)]">New: </span>}<Plain text={c.now} /></ins>}</li>)}
    </ul>
  )
}
