// Repeating jobs through the page's own routes: made with all settings, changed, run now, their notes, ready-made ones, one
// sentence. And the same settings made by a coworker, through the gate and the card.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { Mates } from '../../../lib/coworkers/mates'
import { Notes } from '../../../lib/coworkers/notes'
import { Schedules, type ScheduleView } from '../../../lib/coworkers/schedules'
import { Skills } from '../../../lib/coworkers/skills'
import { NO_EXTRAS } from '../../../lib/coworkers/standing-set'
import { ownTools } from '../../../lib/coworkers/tools-own'
import { indiaDate } from '../../../lib/coworkers/when'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes } from './route-world'
import { makeWorld } from './world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerAction', 'CoworkerSchedule', 'CoworkerJob']) await r.t.q(`DELETE FROM "${x}"`) })

const later = (days: number): string => indiaDate(Date.now() + days * 86_400_000)
const base = { kind: 'job', goal: 'Look at the tender page', coworkerId: 'w03', projectId: null, rule: { every: 'day', time: '09:00' }, needsComputer: false }
const extras = { mode: 'watch', doneWhen: 'निविदा बंद हो गई', endsOn: later(40), quiet: { from: '21:00', to: '07:00' }, onlyIf: 'new-file', times: 5 }
const list = async (u: 'asha' | 'ravi' | 'zoya' = 'asha'): Promise<ScheduleView[]> => (await r.ok<{ schedules: ScheduleView[] }>(r.get(u, 'schedules'))).schedules
const make = async (over: object = {}): Promise<string> => (await r.ok<{ id: string }>(r.post('asha', 'schedules', { ...base, ...over }))).id

test('every setting can be given when it is made, and stands in the list in plain words', { skip }, async () => {
  const id = await make({ extras })
  const [s] = await list()
  assert.equal(s!.id, id)
  assert.deepEqual({ ...s!.extras, tryUntil: undefined }, { ...extras, mostRupees: null, mostMinutes: null, folder: null, folderId: null, folderOwner: null, outsideToo: null, tryUntil: undefined })
  assert.deepEqual(s!.settings.slice(0, 4), ['Only reads and reports', 'Only when a new file has come in', 'Not between 9 pm and 7 am', 'Runs 5 more times, then it ends'])
  assert.match(s!.settings[4]!, /^Last day: \d{1,2} \w+ 20\d\d$/)
  assert.equal(s!.settings[5], 'Until this is reached: निविदा बंद हो गई')
  assert.deepEqual([(await list('ravi')).length, (await list('zoya')).length], [0, 0])
  // One that something in Forge starts can be saved now, and only with what starts it.
  await make({ rule: { every: 'happening' }, extras: { ...NO_EXTRAS, onlyIf: 'question' } })
  await r.no(r.post('asha', 'schedules', { ...base, rule: { every: 'happening' } }), 409, 'never-comes')
})

test('the second Tuesday, the last working day and every third month can be saved, changed and run', { skip }, async () => {
  const id = await make({ rule: { every: 'month', nth: 'last', day: 'working', time: '17:00' } })
  assert.equal((await list())[0]!.when, 'On the last working day (Monday to Friday) of every month at 5 pm')
  const c = await r.ok<{ when: string; next: string[] }>(r.post('asha', 'schedules/change', { id, change: { rule: { every: 'month', date: 31, months: 3, from: '2026-11-30', time: '09:00' } } }))
  assert.deepEqual([c.when, c.next.length], ['On day 31, every 3 months at 9 am, counted from November', 3])
  assert.ok(c.next.every((d) => ['02', '05', '08', '11'].includes(d.slice(5, 7))), c.next.join())
  await r.no(r.post('asha', 'schedules/change', { id, change: { rule: { every: 'month', date: 31, months: 3, time: '09:00' } } }), 400)
  await r.no(r.post('asha', 'schedules', { ...base, rule: { every: 'month', time: '09:00' } }), 400)
})

test('each setting alone has its own line, also without any other', { skip }, async () => {
  const lines = async (extras: object) => (await r.ok<{ settings: string[] }>(r.post('asha', 'schedules/form', { what: 'dates', rule: base.rule, extras }))).settings
  assert.deepEqual(await lines({ quiet: { from: '21:00', to: '07:00' } }), ['Not between 9 pm and 7 am'])
  assert.deepEqual(await lines({ mostMinutes: 1 }), ['Each run works at most one minute'])
  assert.deepEqual(await lines({ mostRupees: 1500 }), ['Each run costs at most ₹1,500'])
})

test('settings that cannot be are refused, in the same words when made and when changed', { skip }, async () => {
  const id = await make()
  for (const [over, why] of [[{ endsOn: later(-1) }, 'never-comes'], [{ endsOn: '2020-02-29' }, 'never-comes']] as const) {
    await r.no(r.post('asha', 'schedules', { ...base, extras: { ...NO_EXTRAS, ...over } }), 409, why)
    await r.no(r.post('asha', 'schedules/change', { id, change: over }), 409, why)
    assert.equal((await r.ok<{ why: string | null }>(r.post('asha', 'schedules/form', { what: 'dates', rule: base.rule, extras: over }))).why, why)
  }
  await r.no(r.post('asha', 'schedules', { ...base, kind: 'deadlines', extras: { ...NO_EXTRAS, onlyIf: 'new-file' } }), 409, 'only-its-time')
  for (const bad of [{ mode: 'everything' }, { times: 0 }, { times: 1000 }, { quiet: { from: '9', to: '10:00' } }, { quiet: { from: '09:00', to: '09:00' } }, { endsOn: '2027-02-30' }, { doneWhen: 'x'.repeat(501) }, { hidden: 1 }]) await r.no(r.post('asha', 'schedules', { ...base, extras: { ...NO_EXTRAS, ...bad } }), 400)
  assert.equal((await list()).length, 1)
})

test('changing, ending, notes and running now work for the owner and are not there for anybody else', { skip }, async () => {
  const id = await make()
  const c = await r.ok<{ when: string; next: string[] }>(r.post('asha', 'schedules/change', { id, change: { rule: { every: 'week', days: [1], time: '10:30' }, mode: 'prepare', times: 2 } }))
  assert.deepEqual([c.when, c.next.length], ['Every Monday at 10:30 am', 2])
  const { id: job } = await r.ok<{ id: string }>(r.post('asha', 'schedules/run', { id, first: true }))
  const [j] = await r.t.q<{ mode: string; scheduleId: string; userId: string; standing: { first: boolean } }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, job)
  assert.deepEqual([j!.mode, j!.scheduleId, j!.userId, j!.standing.first], ['prepare', id, 'asha', true], 'its settings go with the run')
  await r.no(r.post('asha', 'schedules/run', { id, first: false }), 409, 'already-running')
  assert.deepEqual(await r.ok(r.post('asha', 'schedules/notes', { id, text: 'पहले पेज देखें', seenNo: 0 })), { ok: true })
  const n = await r.ok<{ text: string; no: number }>(r.get('asha', `schedules/notes?id=${id}`))
  assert.deepEqual([n.text, n.no], ['पहले पेज देखें', 1])
  await r.no(r.post('asha', 'schedules/notes', { id, text: 'older', seenNo: 0 }), 409, 'changed-meanwhile')
  await r.no(r.post('asha', 'schedules/notes', { id, text: 'x'.repeat(2001), seenNo: 1 }), 409, 'too-long')
  assert.deepEqual(await r.ok(r.post('asha', 'schedules/notes', { id, text: 'second', seenNo: 1 })), { ok: true })
  for (const u of ['ravi', 'zoya', 'boss'] as const) {
    await r.no(r.post(u, 'schedules/run', { id, first: false }), 404, 'not-found')
    await r.no(r.post(u, 'schedules/change', { id, change: { goal: 'mine now' } }), 404, 'not-found')
    await r.no(r.post(u, 'schedules/end', { id }), 404, 'not-found')
    await r.no(r.get(u, `schedules/notes?id=${id}`), 404, 'not-found')
    await r.no(r.post(u, 'schedules/notes', { id, text: 'x', seenNo: 1 }), 404, 'not-found')
  }
  assert.deepEqual(await r.ok(r.post('asha', 'schedules/end', { id })), { ok: true })
  const [s] = await list()
  assert.deepEqual([s!.status, s!.reason, s!.goal], ['ended', 'goal-reached', base.goal])
  await r.no(r.post('asha', 'schedules/end', { id }), 404, 'not-found')
})

test('"run now" pressed twice at once starts one job', { skip }, async () => {
  const id = await make()
  const both = await Promise.all([r.post('asha', 'schedules/run', { id, first: false }), r.post('asha', 'schedules/run', { id, first: false })])
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409])
  assert.equal((await r.t.q(`SELECT 1 FROM "CoworkerJob"`)).length, 1)
})

test('a ready-made job and one sentence fill in the form, and nothing is saved by it', { skip }, async () => {
  const { ready } = await r.ok<{ ready: Array<{ id: string; asks: Array<{ key: string }>; when: string }> }>(r.get('asha', 'schedules/form'))
  assert.ok(ready.length >= 8 && ready.every((x) => x.when))
  const filled = await r.ok<{ goal: string; missing: string[]; coworkerId: string; rule: unknown; extras: object; when: string; next: string[]; settings: string[] }>(r.post('asha', 'schedules/form', { what: 'ready', id: 'r01', answers: { pages: 'https://tenders.example', kind: 'स्कूल {pages}' } }))
  assert.deepEqual([filled.missing, filled.next.length, filled.settings], [[], 3, ['Only reads and reports']])
  assert.match(filled.goal, /स्कूल \{pages\}/)
  assert.deepEqual((await r.ok<{ missing: string[] }>(r.post('asha', 'schedules/form', { what: 'ready', id: 'r01', answers: {} }))).missing, ['pages', 'kind'])
  await r.no(r.post('asha', 'schedules/form', { what: 'ready', id: 'r99', answers: {} }), 404, 'not-found')
  const said = await r.ok<{ goal: string; rule: unknown; times: number; missing: string[]; next: string[] }>(r.post('asha', 'schedules/form', { what: 'sentence', sentence: 'har somvaar subah 9 baje tender page dekho, sirf 2 baar' }))
  assert.deepEqual([said.rule, said.times, said.next.length], [{ every: 'week', days: [1], time: '09:00' }, 2, 2])
  assert.equal((await list()).length, 0)
  // What the form gives goes in as it is.
  const { missing: _m, when: _w, next: _n, settings: _s, ...form } = filled
  await make({ ...form })
  assert.equal((await list())[0]!.settings[0], 'Only reads and reports')
})

test('nobody without a login, from another site, or with too much gets in', { skip }, async () => {
  for (const [at, body] of [['schedules/run', { id: 'x', first: true }], ['schedules/end', { id: 'x' }], ['schedules/notes', { id: 'x', text: '', seenNo: 0 }]] as const) {
    await r.no(r.post(null, at, body), 401)
    await r.no(r.post('asha', at, body, { origin: 'https://evil.example' }), 403)
    await r.no(r.post('asha', at, { ...body, more: 1 }), 400)
  }
  await r.no(r.get(null, 'schedules/form'), 401)
})

// --- by a coworker ----------------------------------------------------------------------------------------------------

const ASK = 'Every day at 9 look at the tender page. Only prepare, do not send anything. Stop after 5 times. Not between 9 pm and 7 am. It ends when the tender has closed.'
const said = { only: 'prepare', times: 5, quiet: { from: '21:00', to: '07:00' }, until: 'the tender has closed', said: ['Only prepare, do not send anything', 'Not between 9 pm and 7 am', 'ends when the tender has closed'] }
const world = async (settings: unknown, ask = ASK) => {
  const own = (now: () => number) => ownTools({ notes: new Notes({ db: r.t.db }), schedules: new Schedules({ db: r.t.db, now }), skills: new Skills({ db: r.t.db }), mates: new Mates({ db: r.t.db }), db: r.t.db })
  const heard: string[] = []
  const w = await makeWorld(r.t, (h) => { if (h.coworker === 'aside') return 'Tenders'; heard.push(JSON.stringify(h)); return h.turn === 1 ? [['schedules.create', { goal: base.goal, rule: base.rule, needsComputer: false, settings }]] : 'It is done.' }, { more: (now) => own(now).filter((x) => x.id === 'schedules'), lookAfterMs: [0] })
  await w.job(ask)
  await w.drain()
  const [a] = await r.t.q<{ status: string; reason: string | null; summary: string }>(`SELECT * FROM "CoworkerAction" WHERE "tool" = 'schedules'`)
  return { ...w, a: a!, heard }
}

test('a coworker makes it with the settings the person asked for: they stand on the card and are kept', { skip }, async () => {
  const w = await world({ ...said, times: null })
  assert.equal(w.a.status, 'waiting', w.a.reason ?? '')
  assert.match(w.a.summary, /Only prepares: nothing is sent or changed\. Not between 9 pm and 7 am\. Until this is reached: the tender has closed/)
  assert.equal((await list()).length, 0, 'nothing before the yes')
  await w.sayYes(); await w.drain()
  const [s] = await list()
  assert.deepEqual([s!.extras.mode, s!.extras.quiet, s!.extras.doneWhen], ['prepare', said.quiet, said.until])
})

test('a setting the person did not ask for makes no card', { skip }, async () => {
  for (const [bad, why, ask] of [
    [{ only: 'prepare', said: ['the client wants only drafts'] }, /did-not-write/, ASK],
    [{ lastDay: later(30), said: ['It ends when the tender has closed'] }, /last-day-is-not-in-their-words: no day/, ASK],
    [{ times: 6, said: ['Look at it only 5 times'] }, /number-of-runs/, 'Every day at 9 look at the tender page. Look at it only 5 times.'],
    [{ quiet: { from: '22:00', to: '07:00' }, said: ['Not between 9 pm and 7 am'] }, /quiet-hours/, ASK],
  ] as const) {
    await r.t.q(`DELETE FROM "CoworkerAction"`)
    const w = await world(bad, ask)
    assert.equal(w.a.status, 'failed')
    assert.match(w.a.reason ?? '', why)
  }
  assert.equal((await list()).length, 0)
})

test('said in Hindi and mixed, with a last day: the day is counted from when it was said', { skip }, async () => {
  const w = await world({ times: 5, said: ['sirf 5 baar'], quiet: { from: '21:00', to: '07:00' } }, 'roz subah 9 baje tender page dekho, sirf 5 baar')
  assert.match(w.a.reason ?? '', /quiet-hours/)
  for (const [settings, ask] of [[{ times: 5, said: ['sirf 5 baar'] }, 'roz subah 9 baje tender page dekho, sirf 5 baar'], [{ lastDay: '2027-01-31', said: ['31 जनवरी 2027 तक'] }, 'रोज सुबह 9 बजे टेंडर पेज देखो, ३१ जनवरी 2027 तक']] as const) {
    await r.t.q(`DELETE FROM "CoworkerAction"`)
    assert.equal((await world(settings, ask)).a.status, 'waiting', ask)
  }
})
