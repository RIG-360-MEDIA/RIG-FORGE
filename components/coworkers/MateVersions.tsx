'use client'

import { ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { MatePart, MateVersion } from '@/lib/coworkers/mates'

import { api, type Sent } from './api'
import { Plain, useAct, when } from './bits'
import css from './coworkers.module.css'

type Version = Sent<MateVersion>
const PART: Record<MatePart, string> = { name: 'the name', does: 'what it does', instructions: 'how it should work', tools: 'what it may use' }
const said = (v: Version): string => [v.now && 'as it is now', v.changed.length > 0 ? `changed ${list(v.changed.map((p) => PART[p]))}` : !v.now && 'the oldest one kept'].filter(Boolean).join(', ')
const list = (parts: readonly string[]): string => (parts.length < 2 ? parts[0] ?? '' : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

interface MateVersionsProps { id: string; groupName: (id: string) => string; /** Called after an older one was put back. */ onBack: () => void }

/** What a coworker of one's own was before each change. Putting an old one back keeps the present one too. */
export default function MateVersions({ id, groupName, onBack }: MateVersionsProps) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const { busy, error, act } = useAct(() => {})
  const load = () => void act(async () => setVersions((await api<{ versions: Version[] }>(`mates/versions?id=${encodeURIComponent(id)}`)).versions))
  const now = versions?.find((v) => v.now)
  const back = (v: Version) => void act(async () => { if (now) { await api('mates/back', { id, no: v.no, seen: now.no }); onBack() } })
  return (
    <details className={css.block} onToggle={(e) => { if (e.currentTarget.open && !versions) load() }}>
      <summary className={css.blockTop}><span className="flex-1 font-medium">Earlier versions</span><ChevronRight size={14} aria-hidden="true" /></summary>
      {error && <p role="alert" className="mt-2 text-sm text-[color:var(--bad)]">{error}</p>}
      {versions?.length === 1 && <p className="mt-2 text-sm text-[color:var(--soft)]">It was not changed yet.</p>}
      {versions && versions.length > 1 && (
        <ul className="mt-2 flex flex-col">
          {versions.map((v) => (
            <li key={v.no} className="border-t border-[color:var(--line)] py-2.5 first:border-0">
              <details>
                <summary className={css.entry}>
                  <span className="min-w-0 flex-1 text-sm">{when(v.at)}<span className="text-[color:var(--soft)]"> · {said(v)}</span></span>
                  <ChevronRight size={14} aria-hidden="true" className="mt-1 text-[color:var(--faint)]" />
                </summary>
                <div className="pt-2 text-sm">
                  <p><Plain text={v.name} /><span className="text-[color:var(--soft)]"> · <Plain text={v.does} /></span></p>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-[color:var(--soft)]"><Plain text={v.instructions} /></p>
                  <p className="mt-1.5 text-[13px] text-[color:var(--soft)]">May use: {v.tools.map(groupName).join(', ') || 'nothing more than the basics'}</p>
                  {!v.now && <button type="button" className={cn(css.pill, 'mt-2.5')} disabled={busy} onClick={() => back(v)}>Put this one back</button>}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {versions && versions.length > 1 && <p className="mt-1 text-xs text-[color:var(--faint)]">The last 20 are kept. A job that is already running goes on with the version it began with.</p>}
    </details>
  )
}
