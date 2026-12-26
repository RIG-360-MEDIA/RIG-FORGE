// The page's own ways in, each through its real route: own rules, the firm's checks, rights, costs, email notes, words for
// speech, recordings, the names of computers, what is waited for, and a limit taken back. A colleague, an admin and
// somebody of another firm knock on every one, as if the page were hostile.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { skip } from './harness'
import { FIRM, routeWorld, type Routes, type User } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
const TABLES = ['CoworkerOwnRule', 'CoworkerFirmCheck', 'CoworkerRight', 'CoworkerModelCall', 'CoworkerWord', 'CoworkerComputer', 'CoworkerPerson', 'CoworkerAction', 'CoworkerJob', 'CoworkerNote']
beforeEach(async () => { if (!skip) for (const x of TABLES) await r.t.q(`DELETE FROM "${x}"`) })
type Rows = Array<{ id: string; [k: string]: unknown }>

test('own rules: tried without being kept, added once, ended only by their person', { skip }, async () => {
  const rule = { thing: 'tasks', place: { kind: 'project', id: 'p1' } }
  const tried = await r.ok<{ words: string }>(r.post('asha', 'own-rules', { what: 'try', rule }))
  assert.equal(typeof tried.words, 'string')
  assert.deepEqual((await r.ok<{ rules: Rows }>(r.get('asha', 'own-rules'))).rules, [], 'trying keeps nothing')
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'own-rules', { what: 'add', rule }))
  await r.no(r.post('asha', 'own-rules', { what: 'add', rule }), 409, 'already-there')
  await r.no(r.post('asha', 'own-rules', { what: 'add', rule: { thing: 'tasks', place: { kind: 'project', id: 'p2' } } }), 409, 'bad-place')
  await r.no(r.post('asha', 'own-rules', { what: 'add', rule: { thing: 'constructor', place: null } }), 409)
  for (const u of ['ravi', 'boss', 'zoya'] as const) {
    assert.deepEqual((await r.ok<{ rules: Rows }>(r.get(u, 'own-rules'))).rules, [])
    await r.no(r.post(u, 'own-rules', { what: 'end', id }), 409, 'not-found')
  }
  await r.ok(r.post('asha', 'own-rules', { what: 'end', id }))
  await r.no(r.post('asha', 'own-rules', { what: 'end', id }), 409, 'not-found')
})

test('a reminder goes into the person\u2019s own calendar, and nobody else can take it', { skip }, async () => {
  const on = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'reminders', { what: 'make', title: 'Bid of the metro', dates: [{ on, time: '15:00', what: 'Bid of the metro', due: true }] }))
  const a = await r.get('asha', `reminders/${id}/calendar`)
  assert.deepEqual([a.status, a.headers.get('content-type'), a.headers.get('cache-control')], [200, 'text/calendar; charset=utf-8', 'no-store'])
  assert.match(a.bytes.toString('utf8'), /SUMMARY:By 15:00: Bid of the metro\r\n/)
  assert.match(a.bytes.toString('utf8').replace(/\r\n /g, ''), /DESCRIPTION:https:\/\/forge\.example\/dashboard\/coworkers\?reminders=1/)
  for (const u of ['ravi', 'boss', 'zoya'] as const) await r.no(r.get(u, `reminders/${id}/calendar`), 404, 'not-found')
  await r.no(r.get(null, `reminders/${id}/calendar`), 401)
  const [d] = (await r.ok<{ reminders: Array<{ dates: Rows }> }>(r.get('asha', 'reminders'))).reminders[0]!.dates
  await r.ok(r.post('asha', 'reminders', { what: 'mark', id: d!.id, state: 'done' }))
  await r.no(r.get('asha', `reminders/${id}/calendar`), 409, 'all-in-the-past')
})

test('the firm\u2019s checks: suggested by anybody, turned on by an admin who saw exactly this one', { skip }, async () => {
  const check = { name: 'Offer number', kinds: ['word'], onlyFor: null, level: 'high', text: 'The offer number stands on page one.' }
  assert.equal((await r.ok<{ status: string }>(r.post('asha', 'firm-checks', { what: 'add', check }))).status, 'proposed')
  const [c] = (await r.ok<{ checks: Array<{ id: string; hash: string; status: string; mine: boolean }> }>(r.get('boss', 'firm-checks'))).checks
  assert.deepEqual([c!.status, c!.mine], ['proposed', false])
  await r.no(r.post('asha', 'firm-checks', { what: 'accept', id: c!.id, hash: c!.hash }), 409, 'not-allowed')
  await r.no(r.post('boss', 'firm-checks', { what: 'accept', id: c!.id, hash: 'x' }), 409, 'content-changed')
  assert.deepEqual((await r.ok<{ checks: Rows }>(r.get('zoya', 'firm-checks'))).checks, [])
  await r.no(r.post('zoya', 'firm-checks', { what: 'end', id: c!.id }), 409)
  await r.no(r.post('ravi', 'firm-checks', { what: 'end', id: c!.id }), 409)
  await r.ok(r.post('boss', 'firm-checks', { what: 'accept', id: c!.id, hash: c!.hash }))
  assert.equal((await r.ok<{ checks: Array<{ status: string }> }>(r.get('asha', 'firm-checks'))).checks[0]!.status, 'on')
  await r.no(r.post('asha', 'firm-checks', { what: 'end', id: c!.id }), 409, 'not-found')
  await r.no(r.post('asha', 'firm-checks', { what: 'add', check: { ...check, text: 'password: Hunter-2-hunter-2' } }), 409, 'holds-a-secret')
})

test('rights: only an admin sees and closes them, and what is closed is gone from the person\u2019s choices', { skip }, async () => {
  for (const u of ['asha', 'zoya'] as const) {
    await r.no(r.get(u, 'rights'), 403, 'not-allowed')
    await r.no(r.post(u, 'rights', { what: 'close', right: { for: { kind: 'everyone' }, what: 'coworker:w03' } }), 403)
  }
  const { things } = await r.ok<{ things: Array<{ id: string; kind: string; name: string }> }>(r.get('boss', 'rights'))
  const one = things.find((t) => t.id === 'coworker:w03')!
  const right = { for: { kind: 'person', id: 'asha' }, what: one.id }
  assert.match((await r.ok<{ words: string }>(r.post('boss', 'rights', { what: 'try', right }))).words, /1|one/i)
  const had = async (u: User) => (await r.ok<{ coworkers: Array<{ id: string }> }>(r.get(u, 'choices'))).coworkers.some((c) => c.id === 'w03')
  assert.equal(await had('asha'), true)
  const { id } = await r.ok<{ id: string }>(r.post('boss', 'rights', { what: 'close', right }))
  assert.deepEqual([await had('asha'), await had('ravi')], [false, true])
  await r.no(r.post('boss', 'rights', { what: 'close', right }), 409, 'already-there')
  await r.no(r.post('boss', 'rights', { what: 'try', right: { for: { kind: 'person', id: 'zoya' }, what: one.id } }), 404, 'not-found')
  await r.no(r.post('asha', 'rights', { what: 'open', id }), 403)
  await r.ok(r.post('boss', 'rights', { what: 'open', id }))
  assert.equal(await had('asha'), true)
})

test('costs: for an admin only, of one\u2019s own firm, and with the calls that have no price named', { skip }, async () => {
  const job = (await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Look', coworkerId: 'w03' }))).id
  const now = new Date().toISOString()
  const cols = (await r.t.q<{ c: string; t: string }>(`SELECT column_name AS c, data_type AS t FROM information_schema.columns WHERE table_name = 'CoworkerModelCall' AND is_nullable = 'NO' AND column_default IS NULL`))
  const fill = async (id: string, modelId: string, micros: number | null) => {
    const known: Record<string, unknown> = { id, organizationId: 'firm-a', userId: 'asha', jobId: job, modelId, status: 'done', createdAt: now, costMicros: micros, reservedMicros: 0, tokensIn: 10, tokensOut: 5 }
    for (const c of cols) if (!(c.c in known)) known[c.c] = /int|numeric/.test(c.t) ? 0 : /time/.test(c.t) ? now : /bool/.test(c.t) ? false : `x-${id}`
    const names = Object.keys(known)
    await r.t.q(`INSERT INTO "CoworkerModelCall" (${names.map((n) => `"${n}"`).join(',')}) SELECT ${names.map((n) => `t."${n}"`).join(',')} FROM jsonb_populate_record(NULL::"CoworkerModelCall", $1::jsonb) t`, JSON.stringify(known))
  }
  await fill('m1', 'qwen', 0)
  // A model that nobody has in the list any more: its price is not known, which is not the same as free.
  await fill('m2', 'long-gone', 0)
  await r.no(r.get('asha', 'costs'), 403, 'not-allowed')
  await r.no(r.get('zoya', 'costs'), 403, 'not-allowed')
  const c = await r.ok<{ all: { calls: number; noPrice: number }; people: Array<{ userId: string }>; jobs: Array<Record<string, unknown>> }>(r.get('boss', 'costs'))
  assert.deepEqual([c.all.calls, c.all.noPrice, c.people.map((p) => p.userId)], [2, 1, ['asha']])
  assert.equal(JSON.stringify(c).includes('Look'), false, 'never what the work was about')
  await r.no(r.get('boss', 'costs?from=2026-12-24&to=2026-12-01'), 400, 'bad-days')
  await r.no(r.get('boss', 'costs?from=2020-01-01&to=2026-12-01'), 400, 'bad-days')
  await r.no(r.get('boss', 'costs?from=yesterday'), 400)
})

test('email notes, words for speech and recordings belong to one person', { skip }, async () => {
  assert.equal((await r.ok<{ mode: string }>(r.get('asha', 'mail-notes'))).mode, 'off')
  await r.ok(r.post('asha', 'mail-notes', { mode: 'short' }))
  assert.deepEqual([(await r.ok<{ mode: string }>(r.get('asha', 'mail-notes'))).mode, (await r.ok<{ mode: string }>(r.get('ravi', 'mail-notes'))).mode], ['short', 'off'])
  await r.no(r.post('asha', 'mail-notes', { mode: 'loud' }), 400)

  const mine = await r.ok<{ id: string }>(r.post('asha', 'voice/words', { word: 'Kothari', whole: false }))
  await r.no(r.post('asha', 'voice/words', { word: 'Everybody', whole: true }), 409, 'admins-only')
  const whole = await r.ok<{ id: string }>(r.post('boss', 'voice/words', { word: 'Vastu', whole: true }))
  const words = async (u: User) => (await r.ok<{ words: Array<{ word: string }> }>(r.get(u, 'voice/words'))).words.map((w) => w.word)
  assert.deepEqual([await words('asha'), await words('ravi'), await words('zoya')], [['Kothari', 'Vastu'], ['Vastu'], []])
  for (const u of ['ravi', 'boss', 'zoya'] as const) await r.no(r.post(u, 'voice/words', { drop: mine.id }), 404)
  for (const u of ['asha', 'zoya'] as const) await r.no(r.post(u, 'voice/words', { drop: whole.id }), 404)
  await r.ok(r.post('asha', 'voice/words', { drop: mine.id }))

  // This installation has no speech program, so nothing is taken in.
  await r.no(r.post('asha', 'voice/recordings', Buffer.from('ID3 sound')), 404, 'no-voice')
  assert.deepEqual((await r.ok<{ recordings: Rows }>(r.get('asha', 'voice/recordings'))).recordings, [])
  await r.no(r.post('asha', 'voice/recordings/drop', { id: 'none' }), 404)

  // Dictated words in a cleaner form: only the person who spoke gets them, and only once.
  await r.no(r.post('asha', 'voice/tidy', { text: 'one two three four' }), 404, 'no-voice')
  await r.no(r.post('asha', 'voice/tidy', { text: 'x'.repeat(4001) }), 400)
  await r.t.q(`INSERT INTO "CoworkerDictation" ("id","organizationId","userId","spoken","tidy","status","createdAt") VALUES ('d1',$1,'asha','a','A.','done',now())`, FIRM.asha)
  for (const u of ['ravi', 'boss', 'zoya'] as const) assert.deepEqual(await r.ok(r.post(u, 'voice/tidy', { id: 'd1' })), { state: 'done', text: null })
  assert.deepEqual(await r.ok(r.post('asha', 'voice/tidy', { id: 'd1' })), { state: 'done', text: 'A.' })
  assert.deepEqual(await r.ok(r.post('asha', 'voice/tidy', { id: 'd1' })), { state: 'done', text: null })
})

test('a computer gets another name only from its own person, and never the name of another one of theirs', { skip }, async () => {
  for (const [id, u, name] of [['c1', 'asha', 'Desk'], ['c2', 'asha', 'Laptop'], ['c3', 'zoya', 'Desk']] as const) await r.t.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt") VALUES ($1,$2,$3,'windows',$4,$1,now())`, id, FIRM[u], u, name)
  for (const u of ['ravi', 'boss', 'zoya'] as const) await r.no(r.post(u, 'computers/rename', { id: 'c1', name: 'Mine now' }), 404, 'not-found')
  assert.equal((await r.ok<{ name: string }>(r.post('asha', 'computers/rename', { id: 'c1', name: 'Office PC' }))).name, 'Office PC')
  assert.notEqual((await r.ok<{ name: string }>(r.post('asha', 'computers/rename', { id: 'c2', name: 'Office PC' }))).name, 'Office PC')
  assert.equal(new Set((await r.ok<{ computers: Array<{ name: string }> }>(r.get('asha', 'computers'))).computers.map((c) => c.name)).size, 2)
})

test('what belongs to a job is not there for anybody else, and looks the same as a job that never was', { skip }, async () => {
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Look at the price', coworkerId: 'w03' }))
  for (const u of ['ravi', 'zoya'] as const) for (const job of [id, 'no-such-job']) {
    await r.no(r.get(u, `jobs/${job}/report`), 404, 'not-found')
    await r.no(r.get(u, `jobs/${job}/computers`), 404, 'not-found')
    assert.deepEqual((await r.ok<{ looks: Rows }>(r.get(u, `jobs/${job}/looks`))).looks, [])
    await r.no(r.post(u, `jobs/${job}/mark`, { message: 'm', good: true }), 404, 'no-such-job')
    assert.ok((await r.post(u, `jobs/${job}/limit`, { limit: 'x' })).status >= 400)
    await r.no(r.post(u, `jobs/${job}/computers`, { name: 'Desk' }), 404)
  }
  await r.no(r.get('zoya', 'steps/no-such-step'), 404, 'not-found')
  await r.no(r.post('zoya', 'awaited', { stop: 'none' }), 404)
})

test('a helper shows what it was told later and the values it gave back, and never what the person said', { skip }, async () => {
  const { id } = await r.ok<{ id: string }>(r.post('asha', 'jobs', { goal: 'Compare two doors', coworkerId: 'w01' }))
  await r.t.q(`INSERT INTO "CoworkerJob" SELECT (jsonb_populate_record(j, jsonb_build_object('id', 'helper-1', 'parentJobId', j."id", 'coworkerId', 'w03', 'goal', 'Find the price', 'fields', '{"Price":"42,000","Open":""}'::jsonb))).* FROM "CoworkerJob" j WHERE j."id" = $1`, id)
  for (const [n, role, text] of [['m1', 'asks', 'Only makers in Pune'], ['m2', 'person', 'Hurry up'], ['m3', 'asks', 'And with the frame']] as const) await r.t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") VALUES ($1,'firm-a','helper-1',$2,$3,now())`, n, role, text)
  const { team } = await r.ok<{ team: Array<{ told: Array<{ words: string }>; values: unknown }> }>(r.get('asha', `jobs/${id}`))
  assert.deepEqual([team[0]!.told.map((m) => m.words), team[0]!.values], [['Only makers in Pune', 'And with the frame'], [{ name: 'Price', value: '42,000' }]])
})

test('one person stopped: nothing of theirs begins, not even a question beside a job, and only they and an admin read it', { skip }, async () => {
  const { id } = await r.ok<{ id: string }>(r.post('ravi', 'jobs', { goal: 'Compare two doors', coworkerId: 'w01' }))
  await r.t.q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ('firm-a','person','ravi','boss',now())`)
  try {
    await r.no(r.post('ravi', 'jobs', { goal: 'Another', coworkerId: 'w01' }), 409, 'switched-off')
    await r.no(r.post('ravi', `jobs/${id}/say`, { text: 'Which door is cheaper, and why?', justAsk: true }), 409, 'switched-off')
    await r.no(r.post('ravi', `jobs/${id}/say`, { text: 'Go on' }), 409, 'switched-off')
    await r.ok(r.post('asha', 'jobs', { goal: 'Mine goes on', coworkerId: 'w01' }))
    const seen = async (u: User) => (await r.ok<{ off: Array<{ scope: string }> }>(r.get(u, 'jobs'))).off.map((s) => s.scope)
    assert.deepEqual([await seen('ravi'), await seen('boss'), await seen('asha'), await seen('zoya')], [['person'], ['person'], [], []])
  } finally { await r.t.q(`DELETE FROM "CoworkerSwitch"`) }
})

test('none of these answers without a login or from another website', { skip }, async () => {
  for (const at of ['own-rules', 'firm-checks', 'rights', 'costs', 'mail-notes', 'voice/words', 'voice/recordings', 'awaited', 'computers']) await r.no(r.get(null, at), 401)
  for (const [at, body] of [['own-rules', { what: 'end', id: 'x' }], ['firm-checks', { what: 'end', id: 'x' }], ['rights', { what: 'open', id: 'x' }], ['mail-notes', { mode: 'whole' }], ['voice/words', { drop: 'x' }], ['voice/tidy', { id: 'x' }], ['computers/rename', { id: 'x', name: 'y' }]] as const) {
    await r.no(r.post(null, at, body), 401)
    await r.no(r.post('boss', at, body, { origin: 'https://elsewhere.example' }), 403)
  }
})

test('the words people say for a skill stay when only its steps are changed', { skip }, async () => {
  const skill = { scope: 'me', name: 'Issue drawings', useWhen: 'Drawings go to site', steps: '1. Check the revision.' }
  await r.ok(r.post('asha', 'skills', { ...skill, says: ['send out the drawings'] }))
  await r.ok(r.post('asha', 'skills', { ...skill, steps: '1. Check the revision.\n2. Update the list.' }))
  const row = (await r.ok<{ shelf: Array<{ skillId: string; name: string }> }>(r.get('asha', 'shelf'))).shelf.find((s) => s.name === skill.name)!
  const { versions } = await r.ok<{ versions: Array<{ inUse: boolean; says: string[] }> }>(r.get('asha', `shelf?skill=${encodeURIComponent(row.skillId)}`))
  assert.deepEqual(versions.map((v) => v.says), [['send out the drawings'], ['send out the drawings']])
})

test('a skill of one person takes no words from a colleague who keeps one with the same name', { skip }, async () => {
  const skill = { scope: 'me', name: 'Close a job', useWhen: 'A job is over', steps: '1. File the papers.' }
  await r.ok(r.post('ravi', 'skills', { ...skill, says: ['words only Ravi uses'] }))
  await r.ok(r.post('asha', 'skills', skill))
  const row = (await r.ok<{ shelf: Array<{ skillId: string; name: string }> }>(r.get('asha', 'shelf'))).shelf.find((s) => s.name === skill.name)!
  const { versions } = await r.ok<{ versions: Array<{ says: string[] }> }>(r.get('asha', `shelf?skill=${encodeURIComponent(row.skillId)}`))
  assert.deepEqual(versions.map((v) => v.says), [[]])
})
