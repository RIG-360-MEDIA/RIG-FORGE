import { ruleInWords, ruleSchema } from '@/lib/coworkers/when'

import { recordOf } from './asked'

/** The names of the program and what a person calls them. What is not here stands under its own name: a yes covers all of it. */
const NAMES: Readonly<Record<string, string>> = { schedule: 'Repeating job', rule: 'When', without: 'No longer', said: 'Your words' }

/** The card of making, changing or ending a repeating job: the time as a sentence, not as parts of a program. */
export function repeatShown(action: string, details: unknown): Record<string, unknown> {
  const names = action === 'change' ? { ...NAMES, goal: 'New task', rule: 'From now on' } : { ...NAMES, goal: 'Task' }
  return Object.fromEntries(Object.entries(recordOf(details)).map(([k, v]) => {
    const rule = k === 'rule' ? ruleSchema.safeParse(v) : null
    return [names[k as keyof typeof names] ?? k, rule?.success ? ruleInWords(rule.data) : v]
  }))
}
