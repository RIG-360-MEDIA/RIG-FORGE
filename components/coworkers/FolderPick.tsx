import { useRef, useState } from 'react'

import type { FolderChoice } from '@/lib/coworkers/drive-folder'

import { api, explain, type Sent } from './api'
import { SOFT, wordsOf } from './bits'
import css from './coworkers.module.css'

type Folder = Sent<FolderChoice>
const WHOSE = (f: Folder): string => (f.whose === 'you' ? 'Yours' : f.owner ? `Of ${f.owner}` : 'In a shared drive')

/** Anybody can share a folder of any name. So the name is looked up, and the person sees whose folder it is. */
export default function FolderPick({ name, id, onPick }: { name: string; id: string; onPick: (name: string, id: string) => void }) {
  const [found, setFound] = useState<{ name: string; folders: Folder[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const now = useRef('')
  now.current = name.trim()
  const look = () => {
    const asked = now.current
    if (!asked || id || found?.name === asked) return
    setError(null)
    // An answer that comes after the name was changed is not for this name.
    api<{ folders: Folder[] }>(`schedules/folders?name=${encodeURIComponent(asked)}`).then(({ folders }) => {
      if (now.current !== asked) return
      setFound({ name: asked, folders })
      const [one] = folders
      if (one && folders.length === 1 && one.whose !== 'outside') onPick(asked, one.id)
    }, (e: unknown) => { if (now.current === asked) setError(wordsOf(e)) })
  }
  const folders = found?.name === name.trim() ? found.folders : null
  const picked = folders?.find((f) => f.id === id)
  const choose = folders !== null && (folders.length > 1 || folders.some((f) => f.whose === 'outside'))
  return (
    <div className="flex flex-col gap-2 sm:col-span-2">
      <label className={css.label}>Only this folder, by its name (may stay empty)<input maxLength={200} className={css.field} value={name} onChange={(e) => { setError(null); onPick(e.target.value, '') }} onBlur={look} /></label>
      {folders?.length === 0 && <p role="status" className={SOFT}>{explain('no-such-folder')}</p>}
      {choose && (
        <div role="group" aria-label="Which folder?" className="flex flex-col gap-1.5">
          <p className="text-sm">Which one do you mean?</p>
          {folders.map((f) => (
            <span key={f.id} className="flex flex-wrap items-center gap-3">
              <button type="button" aria-pressed={f.id === id} className={css.chip} onClick={() => onPick(name, f.id)}>{WHOSE(f)}{f.whose === 'outside' && f.owner && ', not of your company'}</button>
              <a className={`${css.text} text-[13px]`} href={`https://drive.google.com/drive/folders/${encodeURIComponent(f.id)}`} target="_blank" rel="noopener noreferrer">Look at it</a>
            </span>
          ))}
        </div>
      )}
      {picked && !choose && <p role="status" className={SOFT}>{WHOSE(picked)}. Only files in this folder count.</p>}
      {picked?.whose === 'outside' && <p role="status" className={css.warn}>{picked.owner ? `This folder belongs to ${picked.owner}, who is not of your company.` : 'This folder is in a shared drive.'} Whoever may put files there can start this job.</p>}
      {error && <p role="alert" className="text-sm text-[color:var(--bad)]">{error}</p>}
    </div>
  )
}

/** Anybody can send an invitation. So those from outside count only when the person says so. */
export const OutsideToo = ({ on, onTurn }: { on: boolean; onTurn: (on: boolean) => void }) => (
  <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={on} onChange={(e) => onTurn(e.target.checked)} /><span>Also invitations from people outside the company{on && <span className={`block ${SOFT}`}>Anybody who has your address can start it then.</span>}</span></label>
)
