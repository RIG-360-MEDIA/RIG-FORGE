import type { OfferView } from '@/lib/coworkers/offers'

import type { Sent } from './api'

export type Offer = Sent<Omit<OfferView, 'body'>> & { body: Record<string, unknown> }
type Kind = Offer['kind']
/** What the two buttons of a card say. */
export const BUTTONS: Record<Kind, [yes: string, no: string]> = {
  work: ['Start', 'Not now'], 'goal-met': ['Yes, end it', 'Not yet'], skill: ['Yes, write it down', 'No'], 'skill-change': ['Yes', 'No'], 'skill-keep': ['Keep', 'Put away'], 'skill-unused': ['Put away', 'Leave them'],
  wording: ['Use the new words', 'Keep mine'], repeat: ['Yes', 'No'], 'own-word': ['Remind me', 'No'], book: ['Use it', 'Not now'],
}
/** A kind the person can switch on again, in a few words. */
export const KINDS: Record<Kind, string> = {
  work: 'Work found on the side', 'goal-met': 'Whether a repeating job is done', skill: 'Keeping how something was done', 'skill-change': 'Better steps for a skill', 'skill-keep': 'Whether a new skill is good', 'skill-unused': 'Skills nobody uses',
  wording: 'Better words for a repeating job', repeat: 'Work that comes back', 'own-word': 'Things you said you would do', book: 'Documents that were read',
}
/** These start a job, so the page goes there. */
export const STARTS: readonly Kind[] = ['work', 'skill', 'skill-change']

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const text = (o: Pick<Offer, 'body'>, k: string): string => (typeof o.body[k] === 'string' ? (o.body[k] as string) : '')
export const list = (o: Pick<Offer, 'body'>, k: string): unknown[] => (Array.isArray(o.body[k]) ? (o.body[k] as unknown[]) : [])
export const named = (v: unknown): string => (v !== null && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string' ? (v as { name: string }).name : '')
/** 1 is Monday, as in a rule. */
export const dayName = (n: unknown): string => (typeof n === 'number' ? DAYS[(n + 6) % 7] ?? '' : '')
export function yesWords(o: Offer): string {
  const day = o.kind === 'repeat' ? dayName(list(o, 'days')[0]) : ''
  return day ? `Yes, every ${day}` : BUTTONS[o.kind][0]
}
