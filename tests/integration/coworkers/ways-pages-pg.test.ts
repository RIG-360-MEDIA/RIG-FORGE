// The ways in that were missing: boards, offered cards, doing a job again, skills and their files, reminders, learned
// documents, and whether work goes on. Each through its real route, also by a colleague, an admin and another firm.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import type { BoardView } from '../../../lib/coworkers/board-view'
import { makeOffer, OFFER_KINDS } from '../../../lib/coworkers/offers'
import { Skills } from '../../../lib/coworkers/skills'
import { indiaDate } from '../../../lib/coworkers/when'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
const TABLES = ['CoworkerBoardCard', 'CoworkerBoard', 'CoworkerOffer', 'CoworkerOfferKind', 'CoworkerAction', 'CoworkerJob', 'CoworkerSkillFile', 'CoworkerSkillTrial', 'CoworkerSkillVersion', 'CoworkerSkill', 'CoworkerNote', 'CoworkerReminderDate', 'CoworkerReminder', 'CoworkerBookPart', 'CoworkerBook', 'CoworkerFile', 'Task']
beforeEach(async () => { if (!skip) for (const x of TABLES) await r.t.q(`DELETE FROM "${x}"`) })

const OTHERS: readonly User[] = ['ravi', 'boss', 'zoya']
const later = (days: number): string => indiaDate(Date.now() + days * 86_400_000)
const card = (title: string, needs: number[] = []): object => ({ title, task: `Do ${title}`, needs })
const board = { what: 'make', goal: 'निविदा तैयार करना', coworkerId: 'w01', cards: [card('Read the papers'), card('Write the offer', [1])] }
const newJob = async (u: User, goal: string, over: { status?: string; answer?: string } = {}): Promise<string> => {
  const { id } = await r.ok<{ id: string }>(r.post(u, 'jobs', { goal, coworkerId: 'w03' }))
  await r.t.q(`UPDATE "CoworkerJob" SET "status" = $2, "answer" = $3 WHERE "id" = $1`, id, over.status ?? 'done', over.answer ?? 'Fine.')
  return id
}

test('a board is laid out, steered and looked at by its own person only', { skip }, async () => {
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'boards', board))
  const look = (u: User = 'asha') => r.ok<BoardView>(r.get(u, `boards?id=${id}`))
  assert.deepEqual([(await look()).state, (await look()).cards.map((c) => c.waitsFor)], ['on', [[], [1]]])
  assert.equal((await r.ok<{ boards: unknown[] }>(r.get('asha', 'boards'))).boards.length, 1)
  const steer = async (body: object): Promise<BoardView> => { await r.ok(r.post('asha', 'boards', { id, ...body })); return look() }
  assert.deepEqual([(await steer({ what: 'pace', perDay: 3 })).perDay, (await steer({ what: 'pause' })).state, (await steer({ what: 'start' })).state], [3, 'paused', 'on'])
  const act = async (body: object): Promise<BoardView> => { await r.ok(r.post('asha', 'boards', { id, ...body })); return look() }
  assert.equal((await act({ what: 'add', card: card('Send it', [2]) })).cards.length, 3)
  assert.equal((await act({ what: 'change', no: 3, card: { ...card('Print it', [2]), notBefore: later(3) } })).cards[2]!.title, 'Print it')
  assert.deepEqual((await act({ what: 'move', no: 3, place: 1 })).cards.map((c) => c.no)[0], 3)
  await r.no(r.post('asha', 'boards', { id, what: 'drop', no: 1 }), 409, 'others-need-it')
  await act({ what: 'drop', no: 3 })
  // One that brought something: sent back with words, then accepted.
  const job = await newJob('asha', 'Do Read the papers')
  await r.t.q(`UPDATE "CoworkerBoardCard" SET "state" = 'check', "jobId" = $2 WHERE "boardId" = $1 AND "no" = 1`, id, job)
  await r.ok(r.post('asha', 'boards', { id, what: 'back', no: 1, words: 'तारीख भी लिखो' }))
  assert.equal((await r.t.q(`SELECT 1 FROM "CoworkerMessage" WHERE "jobId" = $1 AND "text" = 'तारीख भी लिखो'`, job)).length, 1)
  await r.t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = $1`, job)
  await r.t.q(`UPDATE "CoworkerBoardCard" SET "state" = 'check' WHERE "boardId" = $1 AND "no" = 1`, id)
  assert.equal((await act({ what: 'accept', no: 1 })).cards.find((c) => c.no === 1)!.state, 'done')
  await r.no(r.post('asha', 'boards', { id, what: 'finish' }), 409, 'not-now')
  for (const u of OTHERS) {
    await r.no(r.get(u, `boards?id=${id}`), 404, 'not-found')
    for (const what of ['start', 'pause', 'stop', 'finish']) await r.no(r.post(u, 'boards', { id, what }), 404, 'not-found')
    await r.no(r.post(u, 'boards', { id, what: 'pace', perDay: 5 }), 404, 'not-found')
    for (const what of ['accept', 'again', 'drop']) await r.no(r.post(u, 'boards', { id, no: 2, what }), 404, 'not-found')
    for (const more of [{ what: 'back', no: 2, words: 'x' }, { what: 'move', no: 2, place: 1 }, { what: 'change', no: 2, card: card('x') }, { what: 'add', card: card('x') }]) await r.no(r.post(u, 'boards', { id, ...more }), 404, 'not-found')
    assert.deepEqual((await r.ok<{ boards: unknown[] }>(r.get(u, 'boards'))).boards, [])
  }
  assert.equal((await steer({ what: 'stop' })).state, 'stopped')
})

test('a board that cannot be is not made: cards in a ring, somebody else’s project, too many, no such model', { skip }, async () => {
  await r.no(r.post('asha', 'boards', { ...board, cards: [card('a', [2]), card('b', [1])] }), 409, 'cards-wait-for-each-other')
  await r.no(r.post('asha', 'boards', { ...board, projectId: 'pz' }), 409, 'no-such-project')
  await r.no(r.post('asha', 'boards', { ...board, modelId: 'nobody' }), 409, 'no-such-model')
  await r.no(r.post('asha', 'boards', { ...board, coworkerId: 'own-nobody' }), 409)
  await r.no(r.post('asha', 'boards', { ...board, cards: [] }), 400)
  await r.no(r.post('asha', 'boards', { ...board, cards: Array.from({ length: 41 }, (_, i) => card(`c${i}`)) }), 400)
  await r.no(r.post(null, 'boards', board), 401)
})

test('offered cards: yes, no with a reason, quiet kinds, and a task out of the person’s own word', { skip }, async () => {
  const put = async (u: User, kind: 'own-word' | 'work', source: string, body: Record<string, unknown>): Promise<string> => { const o = await r.t.db.tx((q) => makeOffer(q, whoIs(u), { kind, source, jobId: null, title: source, why: 'You wrote it', body, label: 1 }, new Date())); assert.ok(o.ok, JSON.stringify(o)); return o.id }
  const list = async (u: User) => (await r.ok<{ offers: Array<{ id: string }>; quiet: Array<{ kind: string }> }>(r.get(u, 'offers')))
  const one = await put('asha', 'own-word', 's1', { what: 'नक्शा भेजना', on: later(3), time: null })
  for (const u of OTHERS) { assert.deepEqual((await list(u)).offers, []); await r.no(r.post(u, 'offers', { what: 'yes', id: one }), 404, 'not-found'); await r.no(r.post(u, 'offers', { what: 'no', id: one }), 404, 'not-found') }
  await r.no(r.post('asha', 'offers', { what: 'yes', id: one, how: 'task' }), 409, 'choose-a-project')
  await r.no(r.post('asha', 'offers', { what: 'yes', id: one, how: 'task', projectId: 'pz' }), 409, 'choose-a-project')
  await r.ok(r.post('asha', 'offers', { what: 'yes', id: one, how: 'task', projectId: 'p1' }))
  assert.deepEqual((await r.t.q<{ title: string; projectId: string }>(`SELECT "title","projectId" FROM "Task"`)), [{ title: 'नक्शा भेजना', projectId: 'p1' }])
  await r.no(r.post('asha', 'offers', { what: 'yes', id: one }), 404, 'not-found')
  const two = await put('asha', 'own-word', 's2', { what: 'Call the site', on: later(4), time: '10:00' })
  const both = await Promise.all([r.post('asha', 'offers', { what: 'yes', id: two }), r.post('asha', 'offers', { what: 'yes', id: two })])
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 404], 'pressed twice, it happens once')
  assert.equal((await r.t.q(`SELECT 1 FROM "CoworkerReminder"`)).length, 1)
  const three = await put('asha', 'own-word', 's3', { what: 'x y', on: later(5), time: null })
  await r.ok(r.post('asha', 'offers', { what: 'no', id: three, words: 'नहीं चाहिए' }))
  assert.equal((await r.t.q<{ words: string }>(`SELECT "words" FROM "CoworkerOffer" WHERE "id" = $1`, three))[0]!.words, 'नहीं चाहिए')
  for (const kind of OFFER_KINDS) await r.ok(r.post('asha', 'offers', { what: 'turn', kind, on: false }))
  assert.equal((await list('asha')).quiet.length, OFFER_KINDS.length)
  await r.ok(r.post('asha', 'offers', { what: 'turn', kind: 'work', on: true }))
  assert.equal((await list('asha')).quiet.some((q) => q.kind === 'work'), false)
  assert.deepEqual((await list('ravi')).quiet, [])
  await r.no(r.post('asha', 'offers', { what: 'turn', kind: 'everything', on: true }), 400)
})

test('the same job again: a field for each value, what is missing is named, and the old job is not touched', { skip }, async () => {
  const id = await newJob('asha', 'Write a letter to the client about Rs 50,000 for School p1')
  const form = await r.ok<{ values: Array<{ was: string }>; goal: string }>(r.get('asha', `jobs/${id}/again?form=1`))
  assert.deepEqual(await r.ok(r.get('asha', `jobs/${id}/again`)), { byItself: false })
  assert.ok(form.values.some((v) => /50,000/.test(v.was)), JSON.stringify(form.values))
  const again = (u: User, values: object[], files: string[] = []) => r.post(u, `jobs/${id}/again`, { what: 'repeat', projectId: null, files, values })
  const lacks = await again('asha', [])
  assert.equal(lacks.status, 409)
  assert.deepEqual(lacks.error!.replace('values-missing: ', '').split(' · ').sort(), form.values.map((v) => v.was).sort())
  const values = form.values.map((v) => ({ was: v.was, now: /50,000/.test(v.was) ? 'Rs 75,000' : v.was }))
  const { id: next } = await r.ok<{ id: string }>(again('asha', values))
  assert.match((await r.t.q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "id" = $1`, next))[0]!.goal, /75,000/)
  const n = (await r.t.q(`SELECT 1 FROM "CoworkerJob"`)).length
  await r.no(again('asha', values, ['not-there']), 409, 'files-not-found')
  assert.equal((await r.t.q(`SELECT 1 FROM "CoworkerJob"`)).length, n, 'the job that began without its file is taken back')
  for (const u of OTHERS) { await r.no(r.get(u, `jobs/${id}/again?form=1`), 404, 'not-found'); assert.deepEqual(await r.ok(r.get(u, `jobs/${id}/again`)), { byItself: false }); await r.no(again(u, values), 404, 'not-found'); await r.no(r.get(u, `jobs/${id}/workers`), 404, 'not-found'); await r.no(r.post(u, `jobs/${id}/again`, { what: 'try' }), 404, 'not-found') }
  assert.equal((await r.ok<{ workers: unknown[] }>(r.get('asha', `jobs/${id}/workers`))).workers.length, 1)
  await r.no(r.post('asha', `jobs/${id}/again`, { what: 'try' }), 409, 'not-failed')
  const failed = await newJob('asha', 'Something that broke', { status: 'failed' })
  await r.ok(r.post('asha', `jobs/${failed}/again`, { what: 'try' }))
  assert.notEqual((await r.t.q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, failed))[0]!.status, 'failed')
})

test('opening a finished job counts as reading it; one that still works, or a look by somebody else, does not', { skip }, async () => {
  const [done, busy] = [await newJob('asha', 'Look at this page'), await newJob('asha', 'Look at that page', { status: 'working' })]
  const seen = async (id: string): Promise<boolean> => (await r.t.q<{ seenAt: Date | null }>(`SELECT "seenAt" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.seenAt !== null
  for (const u of OTHERS) await r.no(r.get(u, `jobs/${done}`), 404, 'not-found')
  assert.equal(await seen(done), false)
  await r.ok(r.get('asha', `jobs/${done}`)); await r.ok(r.get('asha', `jobs/${busy}`))
  assert.deepEqual([await seen(done), await seen(busy)], [true, false])
})

test('what a coworker will take up again is listed for its person and can be dropped', { skip }, async () => {
  const job = await newJob('asha', 'Wait for the answer', { status: 'done' })
  await r.t.q(`INSERT INTO "CoworkerAgain" ("id","organizationId","userId","jobId","why","at","createdAt") VALUES ('a1','firm-a','asha',$1,'The answer comes then',now() + interval '1 day',now())`, job)
  const all = async (u: User) => (await r.ok<{ looks: Array<{ id: string }> }>(r.get(u, 'reminders'))).looks
  assert.deepEqual([(await all('asha')).length, (await all('ravi')).length, (await all('zoya')).length], [1, 0, 0])
  for (const u of OTHERS) await r.no(r.post(u, 'reminders', { what: 'drop-look', id: 'a1' }), 404, 'not-found')
  await r.ok(r.post('asha', 'reminders', { what: 'drop-look', id: 'a1' }))
  assert.equal((await all('asha')).length, 0)
})

const STEPS = '1. Look at every floor.\n2. Write the snags for {client}.\n3. Check each photo number.'
const write = async (u: User, steps = STEPS, scope = 'me'): Promise<string> => (await r.ok<{ id: string }>(r.post(u, 'skills', { scope, name: 'Snag list', useWhen: 'After a walk through a building', steps, says: ['snag list banao'] }))).id
interface OnShelf { id: string; skillId: string; name: string; from: string; state: string; versions: number; pinned: boolean }
const shelf = async (u: User): Promise<OnShelf | undefined> => (await r.ok<{ shelf: OnShelf[] }>(r.get(u, 'shelf'))).shelf.find((s) => s.name === 'Snag list')

test('a skill: versions, an old one put back, kept, put away, and none of it for others', { skip }, async () => {
  await write('asha'); await write('asha', `${STEPS}\n4. Send nothing.`)
  const s = (await shelf('asha'))!
  assert.deepEqual([s.from, s.versions, s.pinned, s.state], ['me', 2, false, 'in-use'])
  const versions = async () => (await r.ok<{ versions: Array<{ no: number; inUse: boolean; steps: string }> }>(r.get('asha', `shelf?skill=${s.skillId}`))).versions
  assert.deepEqual((await versions()).map((v) => [v.no, v.inUse]), [[2, true], [1, false]])
  await r.ok(r.post('asha', 'shelf', { what: 'back', id: s.skillId, no: 1 }))
  assert.deepEqual([(await versions()).length, (await versions())[0]!.steps], [3, STEPS])
  await r.no(r.post('asha', 'shelf', { what: 'back', id: s.skillId, no: 9 }), 404, 'not-found')
  await r.ok(r.post('asha', 'shelf', { what: 'pin', id: s.skillId, pinned: true }))
  await r.ok(r.post('asha', 'shelf', { what: 'state', id: s.skillId, state: 'off' }))
  const after_ = (await shelf('asha'))!
  assert.deepEqual([after_.pinned, after_.state], [true, 'off'])
  for (const u of OTHERS) {
    await r.no(r.get(u, `shelf?skill=${s.skillId}`), 404, 'not-found')
    await r.no(r.post(u, 'shelf', { what: 'back', id: s.skillId, no: 1 }), 404, 'not-found')
    await r.no(r.post(u, 'shelf', { what: 'pin', id: s.skillId, pinned: false }), 404, 'not-found')
    await r.no(r.post(u, 'shelf', { what: 'state', id: s.skillId, state: 'in-use' }), 404, 'not-found')
    assert.equal(await shelf(u), undefined)
  }
  // The firm's: a colleague sees it, only an admin changes it, another firm knows nothing of it.
  await write('boss', STEPS, 'firm')
  const firm = (await shelf('ravi'))!
  assert.equal(firm.from, 'firm')
  await r.no(r.post('ravi', 'shelf', { what: 'state', id: firm.skillId, state: 'off' }), 404, 'not-found')
  await r.no(r.get('zoya', `shelf?skill=${firm.skillId}`), 404, 'not-found')
  await r.ok(r.post('boss', 'shelf', { what: 'state', id: firm.skillId, state: 'off' }))
})

interface Trial { state: string; runs: Array<{ jobId: string }> }
test('a suggested skill is looked at, tried and used through the page', { skip }, async () => {
  const jobId = await newJob('asha', 'Make the snag list for the school building')
  const s = await new Skills({ db: r.t.db }).fromCoworker({ ...whoIs('asha'), jobId }, { name: 'Snag list', useWhen: 'A snag list is wanted after a walk through a building', steps: STEPS.replace('{client}', 'the client'), says: ['make the snag list'] })
  assert.ok(s.ok, JSON.stringify(s))
  const wait = async (u: User) => (await r.ok<{ waiting: Array<{ id: string; steps: string; trial: Trial | null }> }>(r.get(u, 'shelf'))).waiting
  const [p] = await wait('asha')
  assert.equal(p!.id, s.id)
  await r.no(r.post('asha', 'shelf', { what: 'use', id: s.id, seen: p!.steps, anyway: false }), 409, 'not-tried-yet')
  assert.equal(p!.trial, null)
  for (const u of OTHERS) { assert.deepEqual(await wait(u), []); await r.no(r.post(u, 'shelf', { what: 'try', id: s.id, jobIds: null }), 404, 'not-found'); await r.no(r.post(u, 'shelf', { what: 'use', id: s.id, seen: p!.steps, anyway: true }), 404, 'not-found') }
  await r.ok(r.post('asha', 'shelf', { what: 'try', id: s.id, jobIds: null }))
  const trial = (await wait('asha'))[0]!.trial!
  assert.deepEqual([trial.state, trial.runs.length], ['running', 1])
  await r.no(r.post('asha', 'shelf', { what: 'use', id: s.id, seen: p!.steps, anyway: false }), 409, 'trial-is-running')
  await r.no(r.post('asha', 'shelf', { what: 'use', id: s.id, seen: 'other words', anyway: true }), 404, 'not-found')
  await r.t.q(`UPDATE "CoworkerJob" SET "status" = 'done', "answer" = 'ok' WHERE "id" = $1`, trial.runs[0]!.jobId)
  await r.ok(r.post('asha', 'shelf', { what: 'use', id: s.id, seen: p!.steps, anyway: false }))
  assert.equal((await shelf('asha'))!.name, 'Snag list')
})

test('skills go out as one file and come in again as suggestions; files stay with a skill', { skip }, async () => {
  await write('asha')
  const s = (await shelf('asha'))!
  const form = Buffer.from('floor,snag\n1,crack\n')
  const f = await r.ok<{ id: string }>(r.post('asha', `shelf/file?skill=${s.skillId}&name=${encodeURIComponent('फॉर्म.csv')}`, form))
  const files = async () => (await r.ok<{ files: Array<{ id: string; name: string }> }>(r.get('asha', `shelf?skill=${s.skillId}`))).files
  assert.deepEqual((await files()).map((x) => [x.id, x.name]), [[f.id, 'फॉर्म.csv']])
  const got = await r.get('asha', `shelf/file/${f.id}?skill=Snag%20list`)
  assert.deepEqual([got.status, got.bytes.equals(form), got.headers.get('x-content-type-options'), got.headers.get('content-type')], [200, true, 'nosniff', 'application/octet-stream'])
  for (const u of OTHERS) {
    await r.no(r.get(u, `shelf?skill=${s.skillId}`), 404, 'not-found')
    await r.no(r.get(u, `shelf/file/${f.id}?skill=Snag%20list`), 404, 'not-found')
    await r.no(r.post(u, `shelf/file?skill=${s.skillId}&name=a.csv`, form), 404, 'not-found')
    await r.no(r.post(u, 'shelf', { what: 'drop-file', id: s.skillId, fileId: f.id }), 404, 'not-found')
    await r.no(r.get(u, `shelf/pack?skill=${s.skillId}`), 404, 'not-found')
  }
  const zip = await r.get('asha', 'shelf/pack')
  assert.deepEqual([zip.status, zip.bytes.subarray(0, 2).toString()], [200, 'PK'])
  const came = await r.ok<{ skills: Array<{ name: string; state: string; files: number }> }>(r.post('ravi', 'shelf/bring?name=pack.zip', zip.bytes))
  assert.deepEqual(came.skills.map((x) => [x.name, x.state, x.files]), [['Snag list', 'waits-for-you', 1]])
  assert.equal(await shelf('ravi'), undefined, 'nothing is used before the yes')
  await r.no(r.post('ravi', 'shelf/bring?name=pack.zip', Buffer.from('PK\u0003\u0004 broken')), 422, 'not-a-pack')
  const up = await r.ok<{ id: string }>(r.post('asha', 'files', Buffer.from('a,b\n1,2\n'), { 'x-file-name': 'mine.csv' }))
  await r.no(r.post('asha', 'shelf', { what: 'keep-file', id: 'nobody', fileId: up.id }), 404, 'not-found')
  await r.ok(r.post('asha', 'shelf', { what: 'keep-file', id: s.skillId, fileId: up.id }))
  await r.ok(r.post('asha', 'shelf', { what: 'drop-file', id: s.skillId, fileId: f.id }))
  assert.deepEqual((await files()).map((x) => x.name), ['mine.csv'])
  const strange = await r.ok<{ id: string }>(r.post('ravi', 'files', Buffer.from('a,b\n9,9\n'), { 'x-file-name': 'his.csv' }))
  await r.no(r.post('asha', 'shelf', { what: 'keep-file', id: s.skillId, fileId: strange.id }), 404, 'not-found')
})

test('what is filled into the blanks of a skill goes in when a job is started', { skip }, async () => {
  const skillId = await write('asha')
  await r.no(r.post('asha', 'jobs', { goal: 'Make the list', coworkerId: 'w03', skillId }), 409, 'blanks-open')
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Make the list', coworkerId: 'w03', skillId, blanks: { client: 'श्री वर्मा' } }))
  assert.match((await r.t.q<{ method: string }>(`SELECT "method" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.method, /श्री वर्मा/)
})

test('reminders: made, one date moved, ticked, dropped, and only one’s own', { skip }, async () => {
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'reminders', { what: 'make', title: 'बैंक गारंटी', dates: [{ on: later(20), time: '10:00', what: 'Renew it', daysBefore: 7 }, { on: later(40), time: '10:00', what: 'Send it' }] }))
  const all = async (u: User) => (await r.ok<{ reminders: Array<{ id: string; dates: Array<{ id: string; on: string; state: string }> }>; waiting: unknown[] }>(r.get(u, 'reminders'))).reminders
  const [first, second] = (await all('asha'))[0]!.dates
  await r.ok(r.post('asha', 'reminders', { id: first!.id, what: 'move', on: later(25), time: '11:00' }))
  await r.no(r.post('asha', 'reminders', { id: first!.id, what: 'move', on: '2020-01-01', time: '11:00' }), 409, 'in-the-past')
  await r.ok(r.post('asha', 'reminders', { what: 'mark', id: second!.id, state: 'done' }))
  assert.deepEqual((await all('asha'))[0]!.dates.map((d) => [d.on, d.state]), [[later(25), 'open'], [later(40), 'done']])
  for (const u of OTHERS) { assert.deepEqual(await all(u), []); await r.no(r.post(u, 'reminders', { what: 'mark', id: first!.id, state: 'done' }), 404, 'not-found'); await r.no(r.post(u, 'reminders', { id: first!.id, what: 'move', on: later(9), time: '11:00' }), 404, 'not-found'); await r.no(r.post(u, 'reminders', { what: 'drop', id }), 404, 'not-found') }
  await r.no(r.post('asha', 'reminders', { what: 'make', title: 'x', dates: [{ on: '2020-01-01', time: '10:00', what: 'x' }] }), 409, 'all-in-the-past')
  await r.no(r.post('asha', 'reminders', { what: 'make', title: 'x', dates: [{ on: later(3), time: '25:00', what: 'x' }] }), 400)
  await r.ok(r.post('asha', 'reminders', { what: 'drop', id }))
  assert.deepEqual(await all('asha'), [])
})

test('a document to learn: asked for with one’s own file, seen and decided by whom it belongs to', { skip }, async () => {
  const file = await r.ok<{ id: string }>(r.post('asha', 'files', Buffer.from('The margin is 3 m.\n'.repeat(50)), { 'x-file-name': 'rules.txt' }))
  const ask = { what: 'learn', fileId: file.id, name: 'Margins', useWhen: 'A plot is checked', scope: 'me' }
  await r.no(r.post('ravi', 'books', ask), 404, 'no-such-file')
  await r.no(r.post('zoya', 'books', ask), 404, 'no-such-file')
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'books', ask))
  const all = async (u: User) => (await r.ok<{ books: Array<{ id: string; state: string }> }>(r.get(u, 'books'))).books
  assert.deepEqual((await all('asha')).map((d) => [d.id, d.state]), [[id, 'reading']])
  await r.no(r.post('asha', 'books', { id, what: 'use' }), 404, 'not-found')
  await r.t.q(`UPDATE "CoworkerBook" SET "state" = 'check' WHERE "id" = $1`, id)
  for (const u of OTHERS) { assert.deepEqual(await all(u), []); await r.no(r.get(u, `books?id=${id}`), 404, 'not-found'); for (const what of ['use', 'off', 'remove', 'go-on']) await r.no(r.post(u, 'books', { id, what }), 404, 'not-found') }
  await r.ok(r.post('asha', 'books', { id, what: 'use' }))
  assert.equal((await r.ok<{ state: string }>(r.get('asha', `books?id=${id}`))).state, 'in-use')
  await r.ok(r.post('asha', 'books', { id, what: 'off' }))
  await r.ok(r.post('asha', 'books', { id, what: 'remove' }))
  assert.deepEqual(await all('asha'), [])
})

test('whether work goes on is for everybody, what often fails only for an admin of the firm', { skip }, async () => {
  const [a, b] = [await r.ok<{ worker: string; troubles: unknown }>(r.get('asha', 'health')), await r.ok<{ worker: string; troubles: unknown }>(r.get('boss', 'health'))]
  assert.deepEqual([a.worker, a.troubles, b.worker, Array.isArray(b.troubles)], ['away', null, 'away', true])
  await r.no(r.get(null, 'health'), 401)
})

test('a lost device: taken off with another device of one’s own, or by an admin of the same firm, never by a colleague', { skip }, async () => {
  const put = (id: string, u: User): Promise<unknown> => r.t.q(`INSERT INTO "CoworkerPasskey" ("id","organizationId","userId","name","publicKey","counter","createdAt") VALUES ($1,$2,$3,$1,'\\x00',0,now())`, id, whoIs(u).orgId, u)
  for (const [id, u] of [['phone', 'asha'], ['laptop', 'asha'], ['hers', 'boss'], ['far', 'zoya']] as const) await put(id, u)
  const left = async (u: User): Promise<number> => (await r.t.q(`SELECT 1 FROM "CoworkerPasskey" WHERE "userId" = $1 AND "removedAt" IS NULL`, u)).length
  const b = await r.ok<{ setupId: string; options: { allowCredentials: Array<{ id: string }> } }>(r.post('asha', 'devices/remove/begin'))
  assert.deepEqual(b.options.allowCredentials.map((k) => k.id).sort(), ['laptop', 'phone'])
  await r.no(r.post('asha', 'devices/remove', { id: 'phone', setupId: b.setupId, assertion: { id: 'laptop' } }), 409, 'check-failed')
  for (const u of ['asha', 'ravi', 'zoya'] as const) await r.no(r.post(u, 'devices/reset', { userId: 'asha' }), 403, 'not-allowed')
  await r.no(r.post('boss', 'devices/reset', { userId: 'zoya' }), 404, 'not-found')
  await r.no(r.post('boss', 'devices/reset', { userId: 'boss' }), 409, 'not-your-own')
  assert.deepEqual([await left('asha'), await left('boss'), await left('zoya')], [2, 1, 1])
  assert.equal((await r.ok<{ removed: number }>(r.post('boss', 'devices/reset', { userId: 'asha' }))).removed, 2)
  assert.deepEqual([await left('asha'), await left('boss'), await left('zoya')], [0, 1, 1])
})

test('every new way in asks for a login and for Forge’s own page', { skip }, async () => {
  for (const at of ['boards', 'boards?id=x', 'offers', 'reminders', 'books', 'books?id=x', 'shelf', 'shelf?skill=x', 'shelf/pack', 'shelf/file/x?skill=x', 'jobs/x/again', 'jobs/x/workers']) await r.no(r.get(null, at), 401)
  for (const at of ['boards', 'offers', 'reminders', 'books', 'shelf', 'jobs/x/again', 'devices/remove', 'devices/remove/begin', 'devices/reset']) {
    await r.no(r.post(null, at), 401)
    await r.no(r.post('asha', at, {}, { origin: 'https://evil.example' }), 403)
  }
  for (const at of ['shelf/bring', 'shelf/file?skill=x']) { await r.no(r.post(null, at, Buffer.from('x')), 401); await r.no(r.post('asha', at, Buffer.from('x'), { origin: 'https://evil.example' }), 403) }
})

test('blanks with a kind: the form gets them, usual values fill themselves, a wrong one is named and starts nothing', { skip }, async () => {
  const id0 = await write('asha', 'Write to {client} until {last day: date}, {tone: formal | friendly = formal}.')
  const { skillId } = (await shelf('asha'))!
  const one = await r.ok<{ fields: Array<{ name: string; kind: string; choices: string[]; value: string | null }>; blanks: string[] }>(r.get('asha', `shelf?skill=${skillId}`))
  assert.deepEqual(one.blanks, ['client', 'last day', 'tone'])
  assert.deepEqual(one.fields.map((f) => [f.kind, f.choices, f.value]), [['text', [], null], ['date', [], null], ['choice', ['formal', 'friendly'], 'formal']])
  const start = (blanks: object) => r.post('asha', 'jobs', { goal: 'Write it', coworkerId: 'w03', skillId: id0, blanks })
  const no = await r.no(start({ client: 'Verma', 'last day': 'soon' }), 409)
  assert.match(no.error ?? '', /^blank-does-not-fit: last day$/)
  await r.no(start({ 'last day': '31 December 2026' }), 409)
  const { id } = await r.ok<{ id: string }>(start({ client: 'श्री वर्मा', 'last day': '31 December 2026' }))
  const [j] = await r.t.q<{ method: string }>(`SELECT "method" FROM "CoworkerJob" WHERE "id" = $1`, id)
  assert.match(j!.method, /Write to श्री वर्मा until 31 December 2026, formal\./)
})
