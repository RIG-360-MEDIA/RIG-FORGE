/** What each kind of card does when the person says yes. Only the page's own request, made by the person, comes here. */
import type { CoworkerDb } from './db'
import { takeBook } from './library-learn'
import { takeWork } from './offer-work'
import { Offers, type OfferKind, type Taker } from './offers'
import { takeOwnWord, type TaskMaker } from './own-word'
import { takeRepeat } from './repeat-offer'
import { takeLearn } from './skill-learn'
import { keepSkill, leaveSkill, putUnusedAway } from './skill-settle'
import { endSchedule } from './standing-set'
import { takeWording } from './wording'

export const TAKE: Partial<Record<OfferKind, Taker>> = {
  work: takeWork, skill: takeLearn, 'skill-change': takeLearn, 'skill-keep': keepSkill, 'skill-unused': putUnusedAway, wording: takeWording, book: takeBook, repeat: takeRepeat,
  'goal-met': async (q, who, o, now) => (o.scheduleId && (await endSchedule(q, who, o.scheduleId, 'goal-reached', now)) ? { ok: true, id: o.scheduleId } : { ok: false, why: 'not-found' }),
}

/** `makeTask`: how the web app makes a task in Forge for the person who pressed. */
export const offersFor = (db: CoworkerDb, now?: () => number, makeTask: TaskMaker | null = null): Offers => new Offers({ db, take: { ...TAKE, 'own-word': takeOwnWord(makeTask) }, leave: { 'skill-keep': leaveSkill }, now })
