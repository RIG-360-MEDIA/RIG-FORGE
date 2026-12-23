/** What each kind of card does when the person says yes. Only the page's own request, made by the person, comes here. */
import type { CoworkerDb } from './db'
import { takeBook } from './library-learn'
import { takeWork } from './offer-work'
import { Offers, type OfferKind, type Taker } from './offers'
import { takeLearn } from './skill-learn'
import { keepSkill, leaveSkill, putUnusedAway } from './skill-settle'
import { endSchedule } from './standing-set'
import { takeWording } from './wording'

export const TAKE: Partial<Record<OfferKind, Taker>> = {
  work: takeWork, skill: takeLearn, 'skill-change': takeLearn, 'skill-keep': keepSkill, 'skill-unused': putUnusedAway, wording: takeWording, book: takeBook,
  'goal-met': async (q, who, o, now) => (o.scheduleId && (await endSchedule(q, who, o.scheduleId, 'goal-reached', now)) ? { ok: true, id: o.scheduleId } : { ok: false, why: 'not-found' }),
}

export const offersFor = (db: CoworkerDb, now?: () => number): Offers => new Offers({ db, take: TAKE, leave: { 'skill-keep': leaveSkill }, now })
