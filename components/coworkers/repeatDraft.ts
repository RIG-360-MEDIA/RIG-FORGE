import type { Extras } from '@/lib/coworkers/standing-set'
import type { FormDraft } from '@/lib/coworkers/say-form'
import { indiaDate, type Rule } from '@/lib/coworkers/when'

import type { Repeat } from './api'

export type Every = Rule['every']
/** What the form of a repeating job holds. Empty text means: not set. */
export interface Draft {
  id: string | null; kind: Repeat['kind']; goal: string; coworkerId: string; projectId: string; /** Empty: the usual one. */ modelId: string
  every: Every; days: number[]; date: number; on: string; time: string; needsComputer: boolean
  mode: '' | NonNullable<Extras['mode']>; doneWhen: string; endsOn: string; quietFrom: string; quietTo: string; onlyIf: NonNullable<Extras['onlyIf']>; times: string
  tryUntil: string | null | undefined
}
export const EMPTY: Draft = {
  id: null, kind: 'job', goal: '', coworkerId: '', projectId: '', modelId: '', every: 'week', days: [1], date: 1, on: '', time: '09:00', needsComputer: false,
  mode: '', doneWhen: '', endsOn: '', quietFrom: '', quietTo: '', onlyIf: 'new-file', times: '', tryUntil: undefined,
}

export const ruleOf = (d: Draft): Rule => (d.every === 'happening' ? { every: d.every } : d.every === 'once' ? { every: d.every, on: d.on, time: d.time } : d.every === 'week' ? { every: d.every, days: d.days, time: d.time } : d.every === 'month' ? { every: d.every, date: d.date, time: d.time } : { every: d.every, time: d.time })
export function extrasOf(d: Draft): Extras {
  const once = d.every === 'once'
  return {
    mode: d.mode || null, doneWhen: d.doneWhen.trim() || null, endsOn: once ? null : d.endsOn || null, quiet: d.quietFrom && d.quietTo && d.quietFrom !== d.quietTo ? { from: d.quietFrom, to: d.quietTo } : null,
    onlyIf: d.every === 'happening' ? d.onlyIf : null, times: once || d.times.trim() === '' ? null : Number(d.times), ...(d.tryUntil === undefined ? {} : { tryUntil: d.tryUntil }),
  }
}

/** The time part of the form, from a rule. */
export function ofRule(rule: Rule): Partial<Draft> {
  if (rule.every === 'happening') return { every: rule.every }
  return { every: rule.every, time: rule.time, ...(rule.every === 'week' ? { days: rule.days } : rule.every === 'month' ? { date: rule.date } : rule.every === 'once' ? { on: rule.on } : {}) }
}
export const ofExtras = (x: Partial<Extras>): Partial<Draft> => ({
  mode: x.mode ?? '', doneWhen: x.doneWhen ?? '', endsOn: x.endsOn ?? '', quietFrom: x.quiet?.from ?? '', quietTo: x.quiet?.to ?? '', onlyIf: x.onlyIf ?? 'new-file', times: x.times ? String(x.times) : '', tryUntil: x.tryUntil,
})
/** A watch looks every few hours and has no form. */
export const draftOf = (s: Repeat): Draft => ({ ...EMPTY, ...(s.rule && s.rule.every !== 'hours' ? ofRule(s.rule) : {}), ...ofExtras(s.extras), id: s.id, kind: s.kind, goal: s.goal, coworkerId: s.coworkerId, needsComputer: s.needsComputer })

/** What one sentence said. What it did not say stays as it was, and is marked by `missing`. */
export const ofSentence = (d: Draft, f: FormDraft): Draft => ({
  ...d, goal: f.goal || d.goal, ...(f.every ? { every: f.every } : {}), ...(f.days.length > 0 ? { days: f.days } : {}), ...(f.date ? { date: f.date } : {}), ...(f.on ? { on: f.on } : {}), ...(f.time ? { time: f.time } : {}),
  endsOn: f.endsOn ?? '', times: f.times ? String(f.times) : '', doneWhen: f.doneWhen ?? '', mode: f.mode ?? '',
})

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** Only what the person really changed goes to the server, so nothing else is touched. */
export function changed(d: Draft, was: Draft): Record<string, unknown> {
  const [now, old] = [{ ...extrasOf(d) }, { ...extrasOf(was) }] as Array<Record<string, unknown>>
  return {
    ...(d.kind === 'job' && d.goal.trim() !== was.goal ? { goal: d.goal } : {}), ...(d.kind === 'job' && d.coworkerId !== was.coworkerId ? { coworkerId: d.coworkerId } : {}),
    ...(same(ruleOf(d), ruleOf(was)) ? {} : { rule: ruleOf(d) }), ...(d.needsComputer === was.needsComputer ? {} : { needsComputer: d.needsComputer }),
    ...Object.fromEntries(Object.entries(now!).filter(([k, v]) => !same(v, old![k]))),
  }
}

/** A day so many days from now, in India. */
export const dayFromNow = (days: number, now = Date.now()): string => indiaDate(now + days * 86_400_000)

export const MISSING: Record<FormDraft['missing'][number], string> = { goal: 'what should get done', when: 'how often', days: 'on which days', date: 'on which day of the month', time: 'at what time' }
