// M13: at most three small questions a week about the person's own notes. Nothing changes without a press.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { MemoryWeek, type WeekAsk } from '../../../lib/coworkers/memory-week'
import { Notes } from '../../../lib/coworkers/notes'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
const P = (orgId: string, userId: string) => ({ orgId, userId })
const [asha, ravi, zoya] = [P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
const DAY = 86_400_000
const START = Date.parse('2027-01-04T05:00:00Z')
const clock = { ms: START }
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@forge.test`)
})
after(async () => { if (!skip) await t.close() })

const notes = () => new Notes({ db: t.db, now: () => clock.ms })
const week = () => new MemoryWeek({ db: t.db, notes: notes(), now: () => clock.ms })
const fresh = async (): Promise<void> => { clock.ms = START; for (const table of ['CoworkerNote', 'CoworkerForgotten', 'CoworkerMemoryAsk', 'CoworkerPerson']) await t.q(`DELETE FROM "${table}"`) }
const me = async (topic: string, text: string, who = asha): Promise<string> => { clock.ms += 1000; const r = await notes().write(who, { scope: 'me', projectId: null, topic, text }); assert.ok(r.ok, JSON.stringify(r)); return r.id }
const THINGS = 'gate lift tiles pump ramp fence door window ladder paint cable drain switch basin shelf canopy railing mirror hinge skylight fan locker'.split(' ')
const many = async (): Promise<void> => { for (const w of THINGS) await me(`The ${w}`, `${w} number ${THINGS.indexOf(w) + 100}`) }
const kinds = (c: readonly WeekAsk[]): string[] => c.map((a) => `${a.kind}: ${a.notes.map((n) => n.topic).join(' + ')}`)

test('no question when there is nothing to ask; then at most three, the most needed first, and the same all week', { skip }, async () => {
  await fresh()
  assert.deepEqual(await week().card(asha), [])
  await many()
  assert.deepEqual(await week().card(asha), [])
  const wrong = await me('Coffee place', 'Meets clients at the corner cafe')
  for (let i = 0; i < 2; i++) assert.equal(await notes().markWrong(asha, wrong), true)
  await me('Site visit', 'Site visits in block four are on hold until 6 January 2027')
  await me('Steel rate', 'Steel costs 61,000 a tonne from Alpha')
  await me('Rate of steel', 'Steel costs 61,000 a tonne from Alpha')
  await me('Cement rate', 'Cement costs 390 a bag from Beta')
  await me('Rate for cement', 'Cement costs 390 a bag from Beta')
  clock.ms += 5 * DAY
  await notes().clean()
  const [a, b] = await Promise.all([week().card(asha), week().card(asha)])
  assert.equal(a!.length, 3)
  assert.deepEqual(kinds(a!), kinds(b!), 'asked twice at once, made once')
  assert.deepEqual([kinds(a!)[0], kinds(a!)[1]], ['wrong: Coffee place', 'ended: Site visit'])
  assert.match(kinds(a!)[2]!, /^same: /)
  assert.deepEqual([a![1]!.notes[0]!.until, a![1]!.answers], ['6 Jan 2027', ['keep', 'still-true', 'forget']])
  clock.ms += DAY
  assert.deepEqual(kinds(await week().card(asha)), kinds(a!))
  for (const who of [ravi, zoya]) {
    assert.deepEqual(await week().card(who), [])
    assert.equal(await week().answer(who, a![0]!.id, 'forget'), false)
  }
  assert.equal(await week().answer(asha, a![0]!.id, 'one'), false, 'not an answer to this question')
  assert.equal((await notes().list(asha)).length, THINGS.length + 5, 'nothing changed without a press')
  // Next week: what was not answered is not asked again, only what is new.
  clock.ms += 8 * DAY
  assert.deepEqual(kinds(await week().card(asha)).filter((k) => /Coffee|Site visit/.test(k)), [])
})

test('each answer does what it says, once', { skip }, async () => {
  await fresh()
  await many()
  const wrong = await me('Coffee place', 'Meets clients at the corner cafe')
  for (let i = 0; i < 2; i++) await notes().markWrong(asha, wrong)
  const visit = await me('Site visit', 'Site visits in block four are on hold until 6 January 2027')
  const old = await me('Steel rate', 'Steel costs 61,000 a tonne from Alpha')
  const newer = await me('Rate of steel', 'Steel costs 61,000 a tonne from Alpha')
  clock.ms += 5 * DAY
  await notes().clean()
  const [w, e, s] = await week().card(asha)
  assert.deepEqual(s!.notes.map((n) => n.id), [newer, old], 'the newer one first')
  assert.equal(await week().answer(asha, w!.id, 'keep'), true)
  assert.equal((await notes().list(asha)).find((n) => n.id === wrong)!.wrong, 0, 'then it is used again')
  assert.deepEqual(await Promise.all([week().answer(asha, e!.id, 'still-true'), week().answer(asha, e!.id, 'still-true')]).then((r) => r.sort()), [false, true])
  const again = (await notes().list(asha)).find((n) => n.id === visit)!
  assert.deepEqual([again.status, again.trueUntil], ['kept', null])
  await notes().clean()
  assert.ok((await notes().list(asha)).some((n) => n.id === visit), 'and it does not end again the next night')
  assert.equal(await week().answer(asha, s!.id, 'one'), true)
  assert.deepEqual((await notes().list(asha)).filter((n) => /steel/i.test(n.topic)).map((n) => n.id), [newer])
  assert.equal((await notes().searchEnded({ ...asha, projectId: null }, ['me'], 'steel rate')).length, 1, 'the old one can still be looked up')
  assert.deepEqual(await week().card(asha), [])
})

test('an ended note can be forgotten for real from the card', { skip }, async () => {
  await fresh()
  await me('Site visit', 'Site visits in block four are on hold until 6 January 2027')
  clock.ms += 5 * DAY
  await notes().clean()
  assert.deepEqual((await notes().ended(asha)).map((n) => [n.topic, n.from, n.until]), [['Site visit', '2027-01-04', '2027-01-06']])
  assert.deepEqual([await notes().ended(ravi), await notes().ended(zoya)], [[], []])
  const [e] = await week().card(asha)
  assert.equal(e!.kind, 'ended', 'also when few notes are new')
  assert.equal(await week().answer(asha, e!.id, 'forget'), true)
  assert.deepEqual([(await t.q(`SELECT 1 FROM "CoworkerNote"`)).length, (await t.q(`SELECT 1 FROM "CoworkerForgotten"`)).length], [0, 1])
  assert.deepEqual(await week().card(asha), [])
})

test('notes a coworker made that nobody needed for half a year are asked about; the person’s own never', { skip }, async () => {
  await fresh()
  const theirs = await me('Floor two', 'The printer on floor two jams')
  const own = await me('Plotter', 'It needs roll paper')
  const pinned = await me('Pinned lamp', 'The lamp stays on')
  await t.q(`UPDATE "CoworkerNote" SET "writtenBy" = 'learned' WHERE "id" = ANY($1::text[])`, [theirs, pinned])
  await t.q(`UPDATE "CoworkerNote" SET "always" = true WHERE "id" = $1`, pinned)
  clock.ms += 100 * DAY
  await many()
  assert.deepEqual(await week().card(asha), [], 'not yet half a year')
  clock.ms += 90 * DAY
  await t.q(`DELETE FROM "CoworkerMemoryAsk"`)
  assert.deepEqual(kinds(await week().card(asha)), ['unused: Floor two'])
  assert.ok(own)
  await notes().setMemory(asha, false)
  assert.deepEqual(await week().card(asha), [], 'memory is off')
})
