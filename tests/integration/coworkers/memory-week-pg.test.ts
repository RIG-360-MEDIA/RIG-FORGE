// M13: at most three small questions a week about the person's own notes. Nothing changes without a press.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { memoryCare } from '../../../lib/coworkers/memory-care'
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
const say = async (...a: Parameters<MemoryWeek['answer']>): Promise<boolean> => (await week().answer(...a)).ok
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
    assert.equal(await say(who, a![0]!.id, 'forget'), false)
  }
  assert.equal(await say(asha, a![0]!.id, 'one'), false, 'not an answer to this question')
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
  assert.equal(await say(asha, w!.id, 'keep'), true)
  assert.equal((await notes().list(asha)).find((n) => n.id === wrong)!.wrong, 0, 'then it is used again')
  assert.deepEqual(await Promise.all([say(asha, e!.id, 'still-true'), say(asha, e!.id, 'still-true')]).then((r) => r.sort()), [false, true])
  const again = (await notes().list(asha)).find((n) => n.id === visit)!
  assert.deepEqual([again.status, again.trueUntil], ['kept', null])
  await notes().clean()
  assert.ok((await notes().list(asha)).some((n) => n.id === visit), 'and it does not end again the next night')
  assert.equal(await say(asha, s!.id, 'one'), true)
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
  assert.equal(await say(asha, e!.id, 'forget'), true)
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

test('notes of the firm and of a project are asked about too, but only to somebody who may change them, and once in the firm (PJ12)', { skip }, async () => {
  await fresh()
  for (const id of ['boss', 'chief']) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$2,'x','ADMIN',false,now()) ON CONFLICT DO NOTHING`, id, `${id}@forge.test`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','Lotus School','ACTIVE','MEDIUM','ravi',now()) ON CONFLICT DO NOTHING`)
  const [boss, chief] = [P('firm-a', 'boss'), P('firm-a', 'chief')]
  const put = async (who: typeof asha, scope: 'firm' | 'project', topic: string, text: string): Promise<string> => { clock.ms += 1000; const r = await notes().write(who, { scope, projectId: scope === 'project' ? 'p1' : null, topic, text }); assert.ok(r.ok && r.status === 'kept', JSON.stringify(r)); return r.id }
  const holiday = await put(boss, 'firm', 'Office hours', 'The office opens at eleven until 6 January 2027')
  const gate = await put(ravi, 'project', 'Site gate', 'The east gate is shut until 6 January 2027')
  clock.ms += 5 * DAY
  await notes().clean()
  assert.deepEqual(kinds(await week().card(asha)), [], 'asha may change neither')
  assert.deepEqual(kinds(await week().card(zoya)), [])
  const [r] = await week().card(ravi)
  assert.deepEqual([r!.kind, r!.notes[0]!.id, r!.notes[0]!.scope], ['ended', gate, 'project'])
  const [b, ...more] = await week().card(boss)
  assert.deepEqual([b!.notes[0]!.id, b!.notes[0]!.scope, more.length], [holiday, 'firm', 0])
  assert.deepEqual(await week().card(chief), [], 'one of the two is enough')
  assert.equal(await say(chief, b!.id, 'still-true'), false)
  assert.equal(await say(boss, b!.id, 'still-true'), true)
  assert.equal((await notes().list(asha)).find((n) => n.id === holiday)?.trueUntil, null, 'true again for all')
  assert.deepEqual((await t.q<{ actorId: string }>(`SELECT "actorId" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' AND "event" = 'note-kept' ORDER BY "seq" DESC LIMIT 1`)).map((x) => x.actorId), ['boss'], 'the record says who')
  // Ravi no longer leads the project: the question goes with the right.
  await t.q(`UPDATE "Project" SET "leadId" = 'asha' WHERE "id" = 'p1'`)
  assert.deepEqual(await week().card(ravi), [])
  assert.equal(await say(ravi, r!.id, 'still-true'), false)
})

test('the same words in the firm’s notes and in the person’s own are no double (PJ12)', { skip }, async () => {
  await fresh()
  const boss = P('firm-a', 'boss')
  await notes().write(boss, { scope: 'firm', projectId: null, topic: 'Steel rate', text: 'Steel costs 61,000 a tonne from Alpha' })
  await me('Rate of steel', 'Steel costs 61,000 a tonne from Alpha', boss)
  for (const w of THINGS) await me(`The ${w}`, `${w} number ${THINGS.indexOf(w) + 100}`, boss)
  assert.deepEqual(kinds(await week().card(boss)), [])
  await fresh()
  for (const topic of ['Steel rate', 'Rate of steel']) { clock.ms += 1000; await notes().write(boss, { scope: 'firm', projectId: null, topic, text: 'Steel costs 61,000 a tonne from Alpha' }) }
  for (const w of THINGS) await me(`The ${w}`, `${w} number ${THINGS.indexOf(w) + 100}`, boss)
  const card = await week().card(boss)
  assert.deepEqual(kinds(card), ['same: Rate of steel + Steel rate'])
  assert.equal(await say(boss, card[0]!.id, 'one'), true)
  assert.deepEqual((await notes().list(asha)).filter((n) => n.scope === 'firm').map((n) => n.topic), ['Rate of steel'])
})

test('the worker makes the questions for whoever was at work here, and the bell says so once, however many workers there are', { skip }, async () => {
  await fresh()
  for (const table of ['CoworkerJob', 'Notification']) await t.q(`DELETE FROM "${table}"`)
  const worked = (id: string, who: typeof asha, ms = clock.ms) => t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,'w01','x','done',$4::timestamptz,$4::timestamptz,$4::timestamptz)`, id, who.orgId, who.userId, new Date(ms).toISOString())
  const care = () => memoryCare({ db: t.db, notes: notes(), now: () => clock.ms })
  const wrong = async (who: typeof asha): Promise<void> => { const id = await me('Coffee place', 'Meets clients at the corner cafe', who); for (let i = 0; i < 2; i++) await notes().markWrong(who, id) }
  const bells = () => t.q(`SELECT "userId", "linkTo" FROM "Notification" ORDER BY 1`)
  const asked = async () => (await t.q<{ u: string }>(`SELECT "userId" AS u FROM "CoworkerMemoryAsk" ORDER BY 1`)).map((x) => x.u)
  const one = care()
  await one()
  assert.deepEqual(await asked(), [], 'nobody was at work')
  for (const who of [asha, ravi, zoya]) await wrong(who)
  await worked('a', asha)
  await worked('r', ravi, clock.ms - 5 * DAY)
  await worked('z', zoya)
  await notes().setMemory(zoya, false)
  await one()
  assert.deepEqual(await asked(), [], 'it looks once an hour')
  clock.ms += 3_600_000
  await Promise.all([one(), care()(), care()()])
  assert.deepEqual(await asked(), ['asha'], 'not somebody who is away, nor one whose memory is off')
  assert.deepEqual(await bells(), [{ userId: 'asha', linkTo: '/dashboard/coworkers?week=1' }])
  assert.deepEqual(kinds(await week().card(asha)), ['wrong: Coffee place'], 'and there it is')
  // Read, and not told again: not by the next round, and not the next day.
  await t.q(`DELETE FROM "Notification"`)
  for (let i = 0; i < 3; i++) { clock.ms += DAY; await one(); await care()() }
  assert.deepEqual([await asked(), await bells()], [['asha'], []])
  // Opening the page makes them too, but whoever looks at them needs no bell.
  await t.q(`DELETE FROM "CoworkerMemoryAsk"`)
  assert.equal((await week().card(asha)).length, 1)
  assert.deepEqual(await bells(), [])
})
