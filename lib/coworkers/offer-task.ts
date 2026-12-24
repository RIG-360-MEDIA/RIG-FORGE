/**
 * The cards of Forge for a person who presses a button. Only here a card may make a task, and only a route may use this
 * file: no coworker, no model and no timer can reach it.
 */
import type { CoworkerDb } from './db'
import { tasksOf } from './forge'
import { offersFor } from './offer-take'

export const pressedOffers = (db: CoworkerDb): ReturnType<typeof offersFor> =>
  offersFor(db, undefined, (who, t) => tasksOf.create({ orgId: who.orgId, userId: who.userId, projectId: t.project.id }, { ...t, person: null, priority: 'MEDIUM' }))
