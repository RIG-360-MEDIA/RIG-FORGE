'use client'

import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'

import css from './admin.module.css'
import { Opening, useLoad } from './admin-bits'
import Alerts from './Alerts'
import FirmSetup from './FirmSetup'
import Keep from './Keep'
import Leave from './Leave'
import LetRigLook from './LetRigLook'
import Offers from './Offers'
import Problem from './Problem'
import RigView from './RigView'
import Switches from './Switches'

export type AdminPart = 'setup' | 'stop' | 'keep' | 'leave' | 'alerts' | 'help' | 'rig'
const PARTS: ReadonlyArray<{ id: AdminPart; name: string; for: 'all' | 'admin' | 'rig' }> = [
  { id: 'setup', name: 'Set up', for: 'admin' }, { id: 'stop', name: 'Stop', for: 'all' }, { id: 'keep', name: 'Keep', for: 'all' }, { id: 'alerts', name: 'Alerts', for: 'admin' },
  { id: 'leave', name: 'Leaving', for: 'admin' }, { id: 'help', name: 'Help from RIG', for: 'all' }, { id: 'rig', name: 'All companies', for: 'rig' },
]
interface AdminProps { part?: string; jobId?: string; /** Opens a place of the page around it. False: it does not know this place. */ onPlace?: (to: string) => boolean }

/** Everything to look after coworkers, one part at a time. Each part also works alone, in another place of the page. */
export default function Admin({ part, jobId = '', onPlace }: AdminProps) {
  const { data, error } = useLoad<{ isAdmin: boolean; isRig?: boolean }>('may')
  const [chosen, setChosen] = useState<string | undefined>(part)
  useEffect(() => { setChosen(part) }, [part])
  if (!data) return <div className={css.admin}><Opening error={error} /></div>
  const mine = PARTS.filter((p) => p.for === 'all' || (p.for === 'admin' ? data.isAdmin : data.isRig))
  const now = mine.find((p) => p.id === chosen)?.id ?? mine[0]!.id
  const go = (to: string): boolean => { const known = mine.some((p) => p.id === to); if (known) setChosen(to); return known || Boolean(onPlace?.(to)) }
  return (
    <div className={cn(css.admin, 'mx-auto w-full max-w-2xl')}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Look after coworkers</h2>
      <div className="mb-7 mt-4 flex flex-wrap gap-2" role="group" aria-label="Which part">
        {mine.map((p) => <button key={p.id} type="button" aria-pressed={now === p.id} className={cn(css.pill, now === p.id && css.solid)} onClick={() => setChosen(p.id)}>{p.name}</button>)}
      </div>
      <Offers />
      {now === 'setup' && <FirmSetup onPlace={go} />}
      {now === 'stop' && <Switches />}
      {now === 'keep' && <Keep jobId={jobId} />}
      {now === 'alerts' && <Alerts />}
      {now === 'leave' && <Leave />}
      {now === 'help' && <><Problem jobId={jobId} />{data.isAdmin && <LetRigLook jobId={jobId} />}</>}
      {now === 'rig' && <RigView />}
    </div>
  )
}
