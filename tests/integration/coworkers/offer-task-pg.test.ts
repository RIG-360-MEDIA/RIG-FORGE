// "Make a task" on a suggestion: the card of Forge ends as a real task, made by the person who pressed. Forge's real functions, real Postgres.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { makeOffer } from '../../../lib/coworkers/offers'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
let closeForge = async (): Promise<void> => {}

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  // Set before Forge's own database file is loaded, so it can only ever reach this throwaway database.
  Object.assign(process.env, { DATABASE_URL: t.url, DIRECT_URL: t.url, JWT_SECRET: 'x'.repeat(40) })
  Object.assign(globalThis, { React: await import('react') })
  const { prisma } = await import('../../../lib/db')
  closeForge = () => prisma.$disconnect()
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',now())`, id, org, `${id}@forge.test`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('lake','firm-a','Lake House','ACTIVE','MEDIUM','asha',now())`)
  await t.q(`INSERT INTO "ProjectMember" ("id","organizationId","userId","projectId") VALUES ('lake-asha','firm-a','asha','lake')`)
})
after(async () => { if (!skip) { await closeForge(); await t.close() } })

const tasks = () => t.q<{ title: string; projectId: string; org: string }>(`SELECT "title","projectId","organizationId" AS "org" FROM "Task"`)

test('a person who leads a project makes a task from their own words; nobody else can with this card', { skip }, async () => {
  const { tasksOf } = await import('../../../lib/coworkers/forge')
  const { pressedOffers } = await import('../../../lib/coworkers/offer-task')
  const words = { title: 'Send Meera the door list', why: 'You wrote: "I will send Meera the door list by Friday"', body: { what: 'Send Meera the door list', on: '2027-01-08', time: null, due: false } }
  await tasksOf.create({ orgId: 'firm-a', userId: 'asha', projectId: 'lake' }, { project: { id: 'lake', name: 'Lake House' }, title: words.title, description: words.why, person: null, due: '2027-01-08', priority: 'MEDIUM' })
  assert.equal((await tasks()).length, 1, 'Forge itself says yes to this person')
  await t.db.tx((q) => makeOffer(q, { orgId: 'firm-a', userId: 'asha' }, { kind: 'own-word', source: 's-1', ...words }, new Date()))
  const [card] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerOffer"`)
  const press = (orgId: string, userId: string) => pressedOffers(t.db).yes({ orgId, userId }, card!.id, { how: 'task', projectId: 'lake' })
  assert.equal((await press('firm-a', 'ravi')).ok, false)
  assert.equal((await press('firm-b', 'zoya')).ok, false)
  assert.equal((await tasks()).length, 1)
  assert.equal((await press('firm-a', 'asha')).ok, true)
  assert.deepEqual((await tasks()).map((x) => [x.title, x.projectId, x.org]), Array(2).fill(['Send Meera the door list', 'lake', 'firm-a']))
  assert.equal((await press('firm-a', 'asha')).ok, false, 'one card, one task')
  assert.equal((await tasks()).length, 2)
})
