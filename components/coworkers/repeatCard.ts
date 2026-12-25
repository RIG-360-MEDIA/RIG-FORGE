import { ruleInWords, ruleSchema } from '@/lib/coworkers/when'

import { recordOf } from './asked'

/** The names of the program and what a person calls them. What is not here stands under its own name: a yes covers all of it. */
const NAMES: Readonly<Record<string, string>> = { schedule: 'Repeating job', rule: 'When', goal: 'Task', without: 'No longer', said: 'Your words' }
const CHANGED: Readonly<Record<string, string>> = { ...NAMES, goal: 'New task', rule: 'From now on' }
/** Not named in a change means that it stays, and that is what the card says. */
const STAYS: Readonly<Record<string, string>> = { goal: 'the task', rule: 'the time', settings: 'the settings', files: 'the files' }

/** The card of making, changing or ending a repeating job: the time as a sentence, not as parts of a program. */
export function repeatShown(action: string, details: unknown): Record<string, unknown> {
  const change = action === 'change'
  const all = recordOf(details)
  const stays = change ? Object.keys(STAYS).filter((k) => (all[k] ?? null) === null) : []
  const lines = Object.entries(all).filter(([k, v]) => !change || v !== null || !(k in STAYS || k === 'without')).map(([k, v]) => {
    const rule = k === 'rule' ? ruleSchema.safeParse(v) : null
    const { id, goal, ...more }: Record<string, unknown> = k === 'schedule' ? recordOf(v) : {}
    const job = typeof id === 'string' && typeof goal === 'string' && Object.keys(more).length === 0 ? { id, name: goal } : null
    return [(change ? CHANGED : NAMES)[k] ?? k, rule?.success ? ruleInWords(rule.data) : job ?? v]
  })
  return { ...Object.fromEntries(lines), ...(stays.length > 0 ? { 'Stays as it is': stays.map((k) => STAYS[k]).join(', ') } : {}) }
}
