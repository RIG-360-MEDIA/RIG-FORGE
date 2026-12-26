'use client'

import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import Admin, { ADMIN_PARTS } from './Admin'
import type { Choices } from './api'
import Autodesk, { AutodeskSwitch } from './Autodesk'
import Computers from './Computers'
import Costs from './Costs'
import css from './coworkers.module.css'
import Devices from './Devices'
import FirmChecks from './FirmChecks'
import Microsoft, { MicrosoftForFirm } from './Microsoft'
import Models from './Models'
import Notices from './Notices'
import OwnRules from './OwnRules'
import RecordList from './RecordList'
import Rights from './Rights'
import Rules from './Rules'
import Folder from './Folder'
import SignIns from './SignIns'
import Tools from './Tools'
import Troubles from './Troubles'
import Usage from './Usage'
import VoiceWords from './VoiceWords'

type Tab = 'models' | 'notices' | 'usage' | 'record' | 'care' | 'tools' | 'rules' | 'ask' | 'checks' | 'words' | 'rights' | 'health' | 'devices'
const TABS: Array<[Tab, string]> = [['notices', 'Notices'], ['models', 'AI models'], ['ask', 'Ask me first'], ['checks', 'Checks'], ['words', 'Words'], ['devices', 'Devices'], ['usage', 'Usage'], ['record', 'Record'], ['care', 'Stop, keep, help']]
const FOR_ADMINS: Array<[Tab, string]> = [['tools', 'Tools'], ['rules', 'Rules'], ['rights', 'Rights'], ['health', 'What fails']]
interface SettingsProps { start?: string; /** How a sign-in to a tool went. */ said?: string; /** A talk that is meant, when the place was opened from one. */ jobId?: string; choices: Choices; onChanged: () => void; onAddDevice: () => void; onJob: (id: string) => void }

/** One quiet place for what is needed now and then, instead of one more row in the list for each. */
export default function Settings({ start, said, jobId, choices, onChanged, onAddDevice, onJob }: SettingsProps) {
  const [tab, setTab] = useState<Tab>(start && ADMIN_PARTS.includes(start) ? 'care' : [...TABS, ...FOR_ADMINS].find(([id]) => id === start)?.[0] ?? 'notices')
  const row = (from: Array<[Tab, string]>) => from.map(([id, name]) => <button key={id} type="button" aria-pressed={tab === id} className={cn(css.pill, tab === id && css.solid)} onClick={() => setTab(id)}>{name}</button>)
  // The guide for setting up leads to places of this page.
  const go = (to: string): boolean => { const id = [...TABS, ...FOR_ADMINS].find(([x]) => x === (to === 'computers' ? 'devices' : to))?.[0]; if (id) setTab(id); return id !== undefined }
  const hasDevice = choices.devices.length > 0
  return (
    <div className={cn('mx-auto w-full max-w-2xl px-4 pb-10 md:px-6', css.come)}>
      <h2 className="text-[1.6rem] font-medium tracking-tight">Settings</h2>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Which settings">
        {row(TABS.filter(([id]) => id !== 'words' || choices.canHear))}
      </div>
      {choices.isAdmin && <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="For admins"><span className="w-full text-[13px] text-[color:var(--soft)] sm:w-auto sm:pr-1">For admins</span>{row(FOR_ADMINS)}</div>}
      <div className="mt-6">
        {tab === 'notices' && <Notices choices={choices} onChanged={onChanged} />}
        {tab === 'models' && <Models coworkers={choices.coworkers} start={start === 'models' ? 'money' : undefined} />}
        {tab === 'usage' && <><Usage />{choices.isAdmin && <Costs />}</>}
        {tab === 'ask' && <OwnRules projects={choices.projects} />}
        {tab === 'devices' && <><Devices devices={choices.devices} onChanged={onChanged} onAdd={onAddDevice} /><div className="mt-8"><Computers start /></div><div className="mt-8"><Folder /></div><div className="mt-8 empty:hidden"><Autodesk said={start === 'devices' ? said : undefined} /></div><div className="mt-8 empty:hidden"><SignIns /></div><div className="mt-8"><Microsoft said={start === 'devices' ? said : undefined} /></div></>}
        {tab === 'checks' && <FirmChecks projects={choices.projects} />}
        {tab === 'words' && <VoiceWords isAdmin={choices.isAdmin} />}
        {tab === 'record' && <RecordList projects={choices.projects} onJob={onJob} />}
        {tab === 'care' && <Admin inside part={start && ADMIN_PARTS.includes(start) ? start : 'stop'} jobId={jobId} onPlace={go} onChanged={onChanged} />}
        {tab === 'tools' && choices.isAdmin && <><AutodeskSwitch /><Tools said={start === 'tools' ? said : undefined} /><div className="mt-8"><MicrosoftForFirm /></div></>}
        {tab === 'rights' && choices.isAdmin && <Rights />}
        {tab === 'health' && choices.isAdmin && <Troubles />}
        {tab === 'rules' && <Rules hasDevice={hasDevice} onAddDevice={onAddDevice} />}
      </div>
    </div>
  )
}
