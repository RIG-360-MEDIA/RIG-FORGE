import type { Extras } from '@/lib/coworkers/standing-set'
import type { FormDraft } from '@/lib/coworkers/say-form'
import { indiaDate, nextTime, type Rule } from '@/lib/coworkers/when'

import type { Repeat } from './api'

export type Every = Rule['every']
/** What the form of a repeating job holds. Empty text means: not set. */
export interface Draft {
  id: string | null; kind: Repeat['kind']; goal: string; coworkerId: string; projectId: string; /** Empty: the usual one. */ modelId: string
  every: Every; days: number[]; date: number; /** "The second Tuesday" in place of a date. Empty: the date counts. */ nth: '' | '1' | '2' | '3' | '4' | 'last'; nthDay: string; /** Every so many weeks or months, counted from `from`. */ each: number; from: string; on: string; time: string; needsComputer: boolean
  mode: '' | NonNullable<Extras['mode']>; doneWhen: string; endsOn: string; quietFrom: string; quietTo: string; onlyIf: NonNullable<Extras['onlyIf']>; /** Of Google Drive, by its name. */ folder: string; /** Its number at Google. Empty: the server looks for the name. */ folderId: string; /** Also invitations of people outside the company. */ outsideToo: boolean; times: string; /** Limits of each run. */ rupees: string; minutes: string
  tryUntil: string | null | undefined
}
export const EMPTY: Draft = {
  id: null, kind: 'job', goal: '', coworkerId: '', projectId: '', modelId: '', every: 'week', days: [1], date: 1, nth: '', nthDay: '1', each: 1, from: '', on: '', time: '09:00', needsComputer: false,
  mode: '', doneWhen: '', endsOn: '', quietFrom: '', quietTo: '', onlyIf: 'new-file', folder: '', folderId: '', outsideToo: false, times: '', rupees: '', minutes: '', tryUntil: undefined,
}

const LAST_DAY = 'working'
export function ruleOf(d: Draft): Rule {
  const { every, time } = d
  if (every === 'happening') return { every }
  if (every === 'once') return { every, on: d.on, time }
  if (every === 'day') return { every, time }
  if (every === 'week') return { every, days: d.days, time, ...(d.each > 1 && d.from ? { weeks: 2 as const, from: d.from } : {}) }
  return {
    every, time, ...(d.nth ? { nth: d.nth === 'last' ? ('last' as const) : (Number(d.nth) as 1 | 2 | 3 | 4), day: d.nthDay === LAST_DAY ? ('working' as const) : Number(d.nthDay) } : { date: d.date }),
    ...(d.each > 1 && d.from ? { months: d.each, from: d.from } : {}),
  }
}
/** "How often" in one choice. Which week or month it counts from is the first that comes. */
export function often(d: Draft, choice: string, now = new Date()): Partial<Draft> {
  const [every = 'week', each = '1'] = choice.split('-')
  const one = { ...d, every: every as Every, each: 1 }
  const first = Number(each) > 1 && (one.every === 'month' || (one.every === 'week' && d.days.length > 0)) ? nextTime(ruleOf(one) as Exclude<Rule, { every: 'happening' }>, now) : null
  return { every: one.every, each: Number(each), from: Number(each) > 1 ? indiaDate((first ?? now).getTime()) : '' }
}
/** One change on the form. Another day means another first time, which "every 3 months" counts from. */
export function withChange(d: Draft, more: Partial<Draft>, now = new Date()): Draft {
  const next = { ...d, ...more }
  const day = (['days', 'date', 'nth', 'nthDay'] as const).some((k) => k in more)
  return day && next.each > 1 ? { ...next, ...often(next, oftenOf(next), now) } : next
}
export const oftenOf = (d: Draft): string => (d.each > 1 ? `${d.every}-${d.each}` : d.every)
export function extrasOf(d: Draft): Extras {
  const once = d.every === 'once'
  return {
    mode: d.mode || null, doneWhen: d.doneWhen.trim() || null, endsOn: once ? null : d.endsOn || null, quiet: d.quietFrom && d.quietTo && d.quietFrom !== d.quietTo ? { from: d.quietFrom, to: d.quietTo } : null,
    onlyIf: d.every === 'happening' ? d.onlyIf : null, ...(d.every === 'happening' && d.onlyIf === 'drive-file' ? { folder: d.folder.trim() || null, folderId: (d.folder.trim() && d.folderId) || null } : {}), ...(d.every === 'happening' && d.onlyIf === 'event' ? { outsideToo: d.outsideToo } : {}), times: once || d.times.trim() === '' ? null : Number(d.times), mostRupees: d.rupees.trim() === '' ? null : Number(d.rupees), mostMinutes: d.minutes.trim() === '' ? null : Number(d.minutes), ...(d.tryUntil === undefined ? {} : { tryUntil: d.tryUntil }),
  }
}

/** The time part of the form, from a rule. */
export function ofRule(rule: Rule): Partial<Draft> {
  if (rule.every === 'happening') return { every: rule.every }
  return { every: rule.every, time: rule.time, ...(rule.every === 'week' ? { days: rule.days, each: rule.weeks ?? 1, from: rule.from ?? '' } : rule.every === 'month' ? { ...(rule.nth ? { nth: String(rule.nth) as Draft['nth'], nthDay: String(rule.day) } : { nth: '' as const, date: rule.date ?? 1 }), each: rule.months ?? 1, from: rule.from ?? '' } : rule.every === 'once' ? { on: rule.on } : {}) }
}
export const ofExtras = (x: Partial<Extras>): Partial<Draft> => ({
  mode: x.mode ?? '', doneWhen: x.doneWhen ?? '', endsOn: x.endsOn ?? '', quietFrom: x.quiet?.from ?? '', quietTo: x.quiet?.to ?? '', onlyIf: x.onlyIf ?? 'new-file', folder: x.folder ?? '', folderId: x.folderId ?? '', outsideToo: x.outsideToo ?? false, times: x.times ? String(x.times) : '', rupees: x.mostRupees ? String(x.mostRupees) : '', minutes: x.mostMinutes ? String(x.mostMinutes) : '', tryUntil: x.tryUntil,
})
/** A watch looks every few hours and has no form. */
export const draftOf = (s: Repeat): Draft => ({ ...EMPTY, ...(s.rule && s.rule.every !== 'hours' ? ofRule(s.rule) : {}), ...ofExtras(s.extras), id: s.id, kind: s.kind, goal: s.goal, coworkerId: s.coworkerId, needsComputer: s.needsComputer })

/** What one sentence said. What it did not say stays as it was, and is marked by `missing`. */
export const ofSentence = (d: Draft, f: FormDraft): Draft => ({
  ...d, goal: f.goal || d.goal, ...(f.every ? { every: f.every } : {}), ...(f.days.length > 0 ? { days: f.days } : {}), ...(f.date ? { date: f.date, nth: '' as const } : {}), ...(f.nth ? { nth: String(f.nth.nth) as Draft['nth'], nthDay: String(f.nth.day) } : {}), ...(f.rule && (f.rule.every === 'week' || f.rule.every === 'month') ? { each: ofRule(f.rule).each ?? 1, from: f.rule.from ?? '' } : { each: 1, from: '' }), ...(f.on ? { on: f.on } : {}), ...(f.time ? { time: f.time } : {}),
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
