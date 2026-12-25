'use client'

import { ChevronDown, ListTodo } from 'lucide-react'

import type { Choices } from './api'
import css from './coworkers.module.css'
import ModelPick from './ModelPick'

export interface Options { /** Empty: the usual one of this person. */ model: string; strong: string; project: string; planFirst: boolean }
interface OptionProps { choices: Choices; value: Options; onChange: (o: Options) => void }
interface JobProps extends OptionProps { coworkerId: string; typed: { text: string; files: boolean }; skillId?: string; onHold: (hold: boolean) => void; onAgreed: (yes: boolean) => void; /** Goes up when the server asked for a yes to the cost. */ asked: number }

const where = (inside: boolean): string => (inside ? 'stays inside RIG' : 'outside company')

/** Beside the words for a new job: see the plan first, the project, the model. */
export function JobOptions({ choices, value, coworkerId, typed, skillId, onHold, onAgreed, asked, onChange }: JobProps) {
  return (
    <>
      <button type="button" className={css.toggle} aria-pressed={value.planFirst} aria-label="Show me the plan first" title="Show me the plan first" onClick={() => onChange({ ...value, planFirst: !value.planFirst })}><ListTodo size={16} aria-hidden="true" /><span className="hidden sm:inline">Plan first</span></button>
      {choices.projects.length > 0 && (
        <span className="relative flex shrink-0">
          <select aria-label="Project" className={css.model} value={value.project} onChange={(e) => onChange({ ...value, project: e.target.value })}>
            <option value="">No project</option>
            {choices.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2 top-[11px] text-[color:var(--soft)]" />
        </span>
      )}
      <ModelPick coworkerId={coworkerId} goal={typed.text} files={typed.files} skillId={skillId} value={value.model} onPick={(model) => onChange({ ...value, model, ...(model === value.strong ? { strong: '' } : {}) })} onHold={onHold} onAgreed={onAgreed} asked={asked} />
    </>
  )
}

/** One quiet choice: may it ask a second model when it is stuck? Off unless the person picks one. */
export function WhenStuck({ choices, value, onChange }: OptionProps) {
  const others = choices.models.filter((m) => m.id !== value.model)
  if (choices.models.length < 2) return null
  return (
    <label className={css.quiet}>If it gets stuck:
      <select aria-label="A second model for when it gets stuck" value={value.strong} onChange={(e) => onChange({ ...value, strong: e.target.value })}>
        <option value="">ask no other model</option>
        {others.map((m) => <option key={m.id} value={m.id}>it may ask {m.name} · {where(m.private)}</option>)}
      </select>
    </label>
  )
}
