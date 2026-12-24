'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import type { Choices, Switch } from './api'
import css from './coworkers.module.css'
import Models from './Models'
import Notices from './Notices'
import RecordList from './RecordList'
import Rules from './Rules'
import StopAll from './StopAll'
import Tools from './Tools'
import Usage from './Usage'

type Tab = 'models' | 'notices' | 'usage' | 'record' | 'stop' | 'tools' | 'rules'
const TABS: Array<[Tab, string]> = [['notices', 'Notices'], ['models', 'AI models'], ['usage', 'Usage'], ['record', 'Record'], ['stop', 'Stop']]
const FOR_ADMINS: Array<[Tab, string]> = [['tools', 'Tools'], ['rules', 'Rules']]
interface SettingsProps { start?: string; /** How a sign-in to a tool went. */ said?: string; choices: Choices; off: Switch[]; onChanged: () => void; onAddDevice: () => void; onJob: (id: string) => void }

/** One quiet place for what is needed now and then, instead of one more row in the list for each. */
export default function Settings({ start, choices, off, onChanged, onAddDevice, onJob }: SettingsProps) {
  const [tab, setTab] = useState<Tab>([...TABS, ...FOR_ADMINS].find(([id]) => id === start)?.[0] ?? 'notices')
  const hasDevice = choices.devices.length > 0
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Settings</h2>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Which settings">
        {[...TABS, ...(choices.isAdmin ? FOR_ADMINS : [])].map(([id, name]) => <button key={id} type="button" aria-pressed={tab === id} className={cn(css.pill, tab === id && css.solid)} onClick={() => setTab(id)}>{name}</button>)}
      </div>
      <div className="mt-6">
        {tab === 'notices' && <Notices choices={choices} onChanged={onChanged} />}
        {tab === 'models' && <Models coworkers={choices.coworkers} start={start === 'models' ? 'money' : undefined} />}
        {tab === 'usage' && <Usage />}
        {tab === 'record' && <RecordList projects={choices.projects} onJob={onJob} />}
        {tab === 'stop' && <StopAll off={off} hasDevice={hasDevice} onChanged={onChanged} onAddDevice={onAddDevice} />}
        {tab === 'tools' && <Tools />}
        {tab === 'rules' && <Rules hasDevice={hasDevice} onAddDevice={onAddDevice} />}
      </div>
    </div>
  )
}
