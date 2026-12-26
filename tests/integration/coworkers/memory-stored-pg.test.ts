// Forgetting reaches what every part of the coworkers stores. The lists in word-columns.ts are held against the database
// itself, and words are put into every place on them, so neither a new column nor an empty promise can slip through.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { makeCards, whereWeAre } from '../../../lib/coworkers/memory-card'
import { memoryCare } from '../../../lib/coworkers/memory-care'
import { forgetNote, lockJobsOf } from '../../../lib/coworkers/memory-forget'
import { learnOnce } from '../../../lib/coworkers/memory-learn'
import { withEnded } from '../../../lib/coworkers/memory-stored'
import { wipeJobs, wipeWhatEnded } from '../../../lib/coworkers/memory-wipe'
import { Notes, type NoteDb } from '../../../lib/coworkers/notes'
import { RegisterPage } from '../../../lib/coworkers/register-page'
import { findWords } from './find-words'
import { freshDatabase, skip, type TestDb } from './harness'
import { AT_ONCE, HISTORY, NO_WORDS, OWN, WIPED } from './word-columns'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const SECRET = /zorvex/i
const NOW = Date.parse('2026-12-24T06:00:00Z')
let clock = NOW
const now = (): number => clock
const notes = (): Notes => new Notes({ db: t.db, now })
const iso = (ms = clock): string => new Date(ms).toISOString()

interface Col { c: string; type: string; needs: boolean }
let columns = new Map<string, Col[]>()
const hasColumn = (table: string, c: string): boolean => columns.get(table)?.some((x) => x.c === c) ?? false

before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now())`)
  for (const id of ['asha', 'ravi']) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,'firm-a',$1,$2,'x','EMPLOYEE'::"Role",false,now())`, id, `${id}@forge.test`)
  await t.q(`INSERT INTO "Project" ("id","organizationId","name","status","priority","leadId","updatedAt") VALUES ('p1','firm-a','Lake house','ACTIVE','MEDIUM','asha',now())`)
  for (const x of await t.q<Col & { t: string }>(`SELECT table_name AS t, column_name AS c, udt_name AS type, (is_nullable = 'NO' AND column_default IS NULL) AS needs FROM information_schema.columns WHERE table_schema = 'public' AND (table_name LIKE 'Coworker%' OR table_name = 'Notification')`)) columns.set(x.t, [...(columns.get(x.t) ?? []), x])
})
after(async () => { if (!skip) await t.close() })
beforeEach(async () => {
  if (skip) return
  clock = NOW
  await t.q(`DELETE FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`)
  for (const table of ['CoworkerJobSetup', ...columns.keys()].filter((x) => x !== 'CoworkerRecord')) await t.q(`DELETE FROM "${table}"`)
})

const BLANK: Record<string, unknown> = { text: 'x', int2: 1, int4: 1, int8: 1, bool: false, jsonb: '{}', _text: [], timestamptz: iso(NOW), bytea: Buffer.from('x'), float8: 0 }
/** One row, with something harmless in every column that must be filled. */
async function put(table: string, row: Record<string, unknown>): Promise<void> {
  const cols = columns.get(table)!
  const full: Record<string, unknown> = { ...Object.fromEntries(cols.filter((x) => x.needs).map((x) => [x.c, BLANK[x.type]])), ...row }
  const names = Object.keys(full)
  const value = (c: string): unknown => (cols.find((x) => x.c === c)!.type === 'jsonb' && typeof full[c] !== 'string' && full[c] !== null ? JSON.stringify(full[c]) : full[c])
  await t.q(`INSERT INTO "${table}" (${names.map((c) => `"${c}"`).join(',')}) VALUES (${names.map((c, i) => `$${i + 1}::"${cols.find((x) => x.c === c)!.type}"`).join(',')})`, ...names.map(value))
}
const LINE = 'The wall is dry. It is Zorvex.'
const BY_TYPE: Record<string, unknown> = { text: LINE, _text: [LINE, 'dry'], jsonb: { note: LINE, more: 'dry' }, bytea: Buffer.from('Zorvex') }
const SPECIAL: Record<string, unknown> = {
  'CoworkerSetup.setup': JSON.stringify({ instructions: LINE, tools: [] }), 'CoworkerKeptPage.asked': 'https://shop.example/zorvex-paint', 'CoworkerKeptPage.address': 'https://shop.example/zorvex-paint',
  'CoworkerKeptPage.links': [{ text: 'Zorvex', address: 'https://shop.example/1' }, { text: 'Doors', address: 'https://shop.example/2' }], 'CoworkerCall.body': JSON.stringify({ note: LINE }), 'CoworkerCall.thing': 'Zorvex',
  'CoworkerTable.columns': ['Zorvex', 'Rate'], 'CoworkerTable.rows': [[1, 'Zorvex', 12], [2, 'Lime', 9]], 'CoworkerCaller.fits': [{ field: 'what', is: 'has', value: 'Zorvex' }], 'CoworkerJobCard.sound': 'zorvex', 'CoworkerCommand.body': JSON.stringify({ text: LINE }),
  'CoworkerJob.brought': { said: [], limits: [], checks: [{ file: 'a.xlsx', has: LINE }] }, 'CoworkerSkillTrial.chosen': [{ jobId: 'j1', goal: LINE }], 'CoworkerBookPart.points': [LINE, 'dry'], 'CoworkerMate.name': 'Zorvex', 'CoworkerOwnRule.place': 'C:\\Zorvex papers', 'CoworkerWord.word': 'Zorvex',
  'CoworkerMailSeen.from': 'sales@zorvex.example', 'CoworkerMailAnswer.from': 'sales@zorvex.example', 'CoworkerMailStart.from': 'sales@zorvex.example', 'CoworkerReplyWait.address': 'sales@zorvex.example', 'CoworkerReplyWait.name': 'Zorvex',
}
const LIST = { scope: 'me', owner: 'asha', name: 'Quotes', state: 'in-use', columns: [] }
const planted = (table: string, c: string): unknown => SPECIAL[`${table}.${c}`] ?? BY_TYPE[columns.get(table)!.find((x) => x.c === c)!.type]
const who = (userId = 'asha') => ({ organizationId: 'firm-a', userId })
const job = (id: string, over: Record<string, unknown> = {}): Promise<void> => put('CoworkerJob', { id, ...who(), projectId: null, coworkerId: 'w01', goal: 'Do it', status: 'done', modelId: 'qwen', createdAt: iso(), updatedAt: iso(), ...over })

/** A row of this table for that job, with what the table insists on. */
async function rowOf(table: string, jobId: string, over: Record<string, unknown>): Promise<void> {
  const [n, mine] = [jobId, who()]
  const FIT: Record<string, Record<string, unknown>> = {
    CoworkerMessage: { role: 'person' }, CoworkerAction: { risk: 'R', status: 'done', args: {}, tool: 'web', action: 'open', requestKey: 't1c0', hash: 'a'.repeat(64) }, CoworkerModelCall: { status: 'done' }, CoworkerLimit: {}, CoworkerRefused: { requestKey: 't1c0', why: 'bad-args' },
    CoworkerMailSeen: { mailId: n, state: 'started' }, CoworkerMailAnswer: { mailId: n, state: 'taken' },
    CoworkerCommand: { status: 'done', actionId: n }, CoworkerJobCard: { endedAt: iso() }, CoworkerKeptPage: { no: 1, asked: 'https://a.example/', address: 'https://a.example/' }, CoworkerLookOver: { kind: 'answer', status: 'done', target: n }, CoworkerReport: { status: 'done' }, CoworkerTable: { columns: [], rows: [], actionId: n, part: 0 },
    CoworkerOffer: { kind: 'work', source: `s-${n}`, body: {} }, CoworkerMoneyAsk: { scope: 'job' }, CoworkerCompare: { leftJob: n, rightJob: 'other-side', leftModel: 'a', rightModel: 'b' }, CoworkerAside: { status: 'done' }, CoworkerProblem: { status: 'closed', sent: {} }, CoworkerHold: { scope: 'job', target: n, byUserId: 'asha', byAdmin: false, endedAt: iso() }, CoworkerMark: { messageId: `m-${n}`, good: false },
  }
  if (table === 'CoworkerCompare') await t.q(`INSERT INTO "CoworkerJob" SELECT (jsonb_populate_record(j, '{"id":"other-side","goal":"Do it","checkId":"cmp"}'::jsonb)).* FROM "CoworkerJob" j WHERE j."id" = $1 ON CONFLICT DO NOTHING`, n)
  if (table === 'CoworkerMark') await put('CoworkerMessage', { id: `m-${n}`, jobId: n, organizationId: 'firm-a', role: 'coworker' })
  if (table === 'CoworkerScheduleNotes') { await put('CoworkerSchedule', { id: `s-${n}`, ...mine, kind: 'page', status: 'on', rule: {}, notes: over.text ?? '', notesNo: 3 }); return put(table, { organizationId: 'firm-a', scheduleId: `s-${n}`, no: 3, jobId: n, ...over }) }
  if (table === 'CoworkerSetup') { await put(table, { organizationId: 'firm-a', hash: n, ...over }); return put('CoworkerJobSetup', { organizationId: 'firm-a', jobId: n, hash: n }) }
  if (table === 'CoworkerNews') { await put('CoworkerSchedule', { id: `s-${n}`, ...mine, kind: 'page', status: 'on', rule: {} }); return put(table, { id: n, ...mine, scheduleId: `s-${n}`, jobId: n, ...over }) }
  if (table === 'CoworkerCall') { await put('CoworkerCaller', { id: `c-${n}`, ...mine, secret: 'v1:x', status: 'on' }); return put(table, { id: n, ...mine, callerId: `c-${n}`, callId: n, state: 'started', jobId: n, ...over }) }
  const given = columns.get(table)!.map((x) => x.c)
  await put(table, { ...Object.fromEntries(Object.entries({ id: n, jobId: n, ...mine }).filter(([c]) => given.includes(c))), ...FIT[table], ...over })
}
const note = async (over: Partial<Parameters<Notes['write']>[1]> = {}): Promise<string> => {
  const r = await notes().write(asha, { scope: 'me', projectId: null, topic: 'Paint allergy', text: 'Allergic to Zorvex paint', ...over })
  assert.ok(r.ok, JSON.stringify(r))
  clock += 1
  return (await notes().list(asha)).find((n) => n.topic === 'Paint allergy')!.id
}
const stands = (...without: string[]): Promise<string[]> => findWords(t, SECRET, ['CoworkerRecord', ...without])
const at = (found: readonly string[]): string[] => [...new Set(found.map((f) => f.slice(0, f.indexOf(':'))))].sort()

test('every place in the database that can hold words is on a list that says what forgetting does with it', { skip }, async () => {
  const cols = await t.q<{ n: string }>(`SELECT table_name || '.' || column_name AS n FROM information_schema.columns WHERE table_schema = 'public' AND table_name LIKE 'Coworker%' AND (data_type IN ('text','character varying','character','json','jsonb','bytea','xml','USER-DEFINED') OR data_type = 'ARRAY') ORDER BY 1`)
  assert.ok(cols.length > 300, `${cols.length} columns`)
  const lists: Array<[string, Readonly<Record<string, readonly string[]>>]> = [['WIPED', WIPED], ['AT_ONCE', AT_ONCE], ['HISTORY', HISTORY], ['OWN', Object.fromEntries(Object.entries(OWN).map(([k, v]) => [k, v.columns]))], ...NO_WORDS.map((x): [string, Readonly<Record<string, readonly string[]>>] => [x.why, x.columns])]
  const listed = lists.flatMap(([, l]) => Object.entries(l).flatMap(([table, cs]) => cs.map((c) => `${table}.${c}`)))
  const byName = (n: string): boolean => /\.(?:id|\w*(?:Id|Hash|hash))$/.test(n)
  assert.deepEqual(cols.map((c) => c.n).filter((n) => !listed.includes(n) && !byName(n)), [], 'new places for words: put each on a list in word-columns.ts, and see to it that forgetting reaches it')
  assert.deepEqual(listed.filter((n, i) => listed.indexOf(n) !== i), [], 'on two lists')
  assert.deepEqual(listed.filter((n) => !cols.some((c) => c.n === n)), [], 'on a list, but not in the database')
})

/** These are made from the others: a job is never found by them alone. */
const MADE_FROM = ['CoworkerReport.bytes', 'CoworkerJobCard.card', 'CoworkerJobCard.sound', 'CoworkerCommand.body', 'CoworkerCommand.result']

test('forgetting finds and wipes each place a job can hold words in, one job for every place', { skip }, async () => {
  const all = Object.entries(WIPED).flatMap(([table, cs]) => cs.map((c) => ({ table, c, name: `${table}.${c}` })))
  const inJobs = all.filter((x) => !['CoworkerHabit', 'CoworkerSkillTrial'].includes(x.table))
  for (const { table, c, name } of inJobs) {
    await job(name, table === 'CoworkerJob' ? { [c]: planted(table, c) } : MADE_FROM.includes(name) ? { goal: 'Zorvex paint' } : {})
    if (table !== 'CoworkerJob') await rowOf(table, name, { ...(c === 'sound' ? { card: planted(table, 'card') } : {}), [c]: planted(table, c) })
  }
  for (const [i, c] of ['before', 'after', 'same'].entries()) await put('CoworkerHabit', { id: c, ...who(), kind: 'greeting', status: 'seen', place: `p${i}`, [c]: LINE })
  await put('CoworkerHabit', { id: 'stays', ...who(), kind: 'greeting', status: 'seen', place: 'mail', before: 'Dear Sir', after: 'Namaste', same: 'namaste' })
  await put('CoworkerSkillTrial', { id: 'trial', ...who(), pairs: [], chosen: planted('CoworkerSkillTrial', 'chosen'), at: iso(clock - 1) })
  // Somebody else's, with the same words, and a job that has nothing to do with it.
  await job('ravis', { ...who('ravi'), goal: LINE })
  await put('CoworkerKeptPage', { ...who('ravi'), jobId: 'ravis', no: 1, asked: 'https://a.example/', address: 'https://a.example/', text: LINE })
  await job('other', { goal: 'Sweep the hall' })
  await rowOf('CoworkerKeptPage', 'other', { title: 'Paint', text: 'We sell paint. An allergy is rare.' })
  const before = at(await stands())
  assert.deepEqual(all.map((x) => x.name).filter((n) => !before.includes(n)), [], 'the words were put everywhere')
  assert.ok(before.includes('CoworkerSchedule.notes'), 'and what a run wrote is what the next one would be told')
  const id = await note()
  assert.equal((await notes().places(asha, id))!.talks, inJobs.length, 'each of these jobs is found, and no other')
  assert.equal(await notes().remove(asha, id), true)
  await wipeJobs(t.db, now)
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "jobId" AS id FROM "CoworkerForgetJob"`)), [])
  assert.deepEqual((await stands()).filter((f) => !f.includes('ravi')).map((f) => f.split(':')[0]).sort(), ['CoworkerJob.goal', 'CoworkerKeptPage.text'], 'only what is somebody else’s')
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerJob" WHERE "id" = 'ravis' AND "goal" = $1`, LINE)).length, 1)
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerHabit"`)).map((h) => h.id), ['stays'])
  // What stood beside it stays, and what other things hang on is whole.
  for (const [table, c] of inJobs.filter((x) => planted(x.table, x.c) === LINE).map((x) => [x.table, x.c] as const)) assert.equal((await t.q(`SELECT 1 FROM "${table}" WHERE "${c}" LIKE 'The wall is dry. [forgotten]%'`)).length > 0 || (table === 'CoworkerAction' && c === 'proof') || table === 'CoworkerLimit' || (table === 'CoworkerJob' && c === 'title') || (table === 'CoworkerOffer' && c === 'source') || table === 'CoworkerSetup', true, `${table}.${c}`)
  const page = async (n: string) => (await t.q<{ no: number; asked: string; address: string; askedHash: string; links: unknown[] }>(`SELECT * FROM "CoworkerKeptPage" WHERE "jobId" = $1`, `CoworkerKeptPage.${n}`))[0]!
  for (const n of ['asked', 'address']) assert.deepEqual([(await page(n)).no, (await page(n)).asked, (await page(n)).address, (await page(n)).askedHash], [1, 'https://example.invalid/forgotten', 'https://example.invalid/forgotten', 'gone-1'], 'the row keeps its number')
  assert.deepEqual((await page('links')).links, [{ text: 'Doors', address: 'https://shop.example/2' }])
  assert.deepEqual((await t.q<{ thing: string | null }>(`SELECT "thing" FROM "CoworkerCall" WHERE "id" = 'CoworkerCall.thing'`)), [{ thing: null }])
  assert.deepEqual((await t.q<{ rows: unknown }>(`SELECT "rows" FROM "CoworkerTable" WHERE "id" = 'CoworkerTable.rows'`))[0]!.rows, [[1, '[forgotten]', 12], [2, 'Lime', 9]])
  // A card with a hole in it cannot be taken any more, and two forgotten ones are not the same thing.
  assert.deepEqual(await t.q(`SELECT "source", "status", "endedAt" IS NOT NULL AS over FROM "CoworkerOffer" WHERE "id" = 'CoworkerOffer.source'`), [{ source: 'gone:CoworkerOffer.source', status: 'gone', over: true }])
  assert.deepEqual((await t.q<{ chosen: unknown }>(`SELECT "chosen" FROM "CoworkerSkillTrial"`))[0]!.chosen, [{ jobId: 'j1', goal: 'The wall is dry. [forgotten]' }])
})

test('what the person made stays and is shown to them; once they have ended it, its words go too', { skip }, async () => {
  const FIT: Record<string, Record<string, unknown>> = {
    CoworkerMate: { tools: [] }, CoworkerSchedule: { kind: 'page', status: 'on', rule: {} }, CoworkerCaller: { secret: 'v1:x', status: 'on' }, CoworkerOwnRule: { acts: ['mail.send'], placeKind: 'folder', place: 'C:\\' },
    CoworkerNote: { scope: 'me', kind: 'fact', status: 'kept', acceptedBy: 'asha' }, CoworkerFile: { source: 'person' }, CoworkerPage: {}, CoworkerCue: { status: 'on', phrases: ['doors'] }, CoworkerWord: {}, CoworkerSound: { status: 'open' }, CoworkerComputer: { kind: 'windows', state: 'open' },
    CoworkerMailStart: { from: 'a@b.example', status: 'on' }, CoworkerReplyWait: { state: 'waiting', address: 'a@b.example' },
    CoworkerSkill: { scope: 'me', state: 'in-use' }, CoworkerBook: { scope: 'me' }, CoworkerBoard: { state: 'on' }, CoworkerRecipe: { status: 'kept', keptAt: iso() }, CoworkerFolderFile: { by: 'person', projectId: null }, CoworkerSiteSignIn: { locked: 'v1:x' },
    CoworkerRegister: LIST,
  }
  /** Rows that hang on another one, which holds nothing of it. */
  const register = async (n: string): Promise<{ registerId: string }> => { await put('CoworkerRegister', { id: `of-${n}`, ...who(), ...LIST, nameKey: n }); return { registerId: `of-${n}` } }
  const UNDER: Record<string, (n: string) => Promise<Record<string, unknown>>> = {
    CoworkerSkillVersion: async (n) => { await put('CoworkerSkill', { id: `of-${n}`, ...who(), scope: 'me', state: 'in-use', topic: n }); return { skillId: `of-${n}`, no: 1 } },
    CoworkerSkillFile: async (n) => { await put('CoworkerSkill', { id: `of-${n}`, ...who(), scope: 'me', state: 'in-use', topic: n }); return { skillId: `of-${n}` } },
    CoworkerScheduleFile: async (n) => { await put('CoworkerSchedule', { id: `of-${n}`, ...who(), kind: 'page', status: 'on', rule: {} }); return { scheduleId: `of-${n}` } },
    CoworkerBookPart: async (n) => { await put('CoworkerBook', { id: `of-${n}`, ...who(), scope: 'me' }); return { bookId: `of-${n}`, no: 1 } },
    CoworkerBoardCard: async (n) => { await put('CoworkerBoard', { id: `of-${n}`, ...who(), state: 'paused' }); return { boardId: `of-${n}`, no: 1 } },
    CoworkerReminder: async (n) => { later.push(n); return {} },
    CoworkerReminderDate: async (n) => { await put('CoworkerReminder', { id: `of-${n}`, ...who() }); return { reminderId: `of-${n}`, state: 'told' } },
    CoworkerRegisterRow: async (n) => ({ ...(await register(n)), no: 1, keyHash: n, cells: [], byUserId: 'asha', changedByUserId: 'asha' }),
    CoworkerMateVersion: async (n) => { await put('CoworkerMate', { id: `own-of-${n}`, ...who(), tools: [] }); return { mateId: `own-of-${n}`, no: 1, tools: [] } },
  }
  const later: string[] = []
  const places = Object.entries(OWN).flatMap(([table, x]) => x.columns.map((c) => ({ table, c, ends: x.ends })))
  await job('made-it')
  for (const [i, { table, c }] of places.entries()) {
    const ids = Object.fromEntries(Object.entries({ id: `${table === 'CoworkerMate' ? 'own-' : ''}${table}.${c}`, jobId: 'made-it', addressHash: `h${i}`, thing: `t${i}`, topic: `t${i}`, publicKey: `k${i}`, nameKey: `k${i}` }).filter(([k]) => hasColumn(table, k)))
    const under = (await UNDER[table]?.(`${table}.${c}`)) ?? {}
    await put(table, Object.fromEntries(Object.entries({ ...ids, ...who(), ...FIT[table], ...under, [c]: planted(table, c) }).filter(([k]) => hasColumn(table, k))))
  }
  for (const n of later) await put('CoworkerReminderDate', { id: `d-${n}`, reminderId: n, ...who() })
  // What the person wrote in the notes themselves, and what a run wrote after it.
  await put('CoworkerSchedule', { id: 'both', ...who(), kind: 'page', status: 'on', rule: {}, goal: 'Look at the prices', notes: LINE, notesNo: 2 })
  await put('CoworkerScheduleNotes', { organizationId: 'firm-a', scheduleId: 'both', no: 1, text: LINE, at: iso(NOW - 5000) })
  await put('CoworkerScheduleNotes', { organizationId: 'firm-a', scheduleId: 'both', no: 2, jobId: 'made-it', text: LINE, at: iso(NOW - 5000) })
  // A skill of the firm is the admin's.
  await put('CoworkerSkill', { id: 'firms', organizationId: 'firm-a', userId: '', scope: 'firm', state: 'in-use', topic: 'zorvex' })
  await put('CoworkerCaller', { id: 'c1', ...who(), name: 'Tender site', secret: 'v1:x', status: 'on' })
  const call = (id: string, state: string, ms: number, over: Record<string, unknown> = {}): Promise<void> => put('CoworkerCall', { id, ...who(), callerId: 'c1', callId: id, state, body: LINE, at: iso(ms), ...over })
  for (const [id, state] of [['held', 'held'], ['waits', 'waits'], ['left', 'left-out']] as const) await call(id, state, NOW - 5000)
  await put('CoworkerNews', { id: 'news', ...who(), scheduleId: 'CoworkerSchedule.goal', body: { what: 'page', added: [LINE, 'dry'] }, line: LINE, at: iso(NOW - 5000) })
  await put('Notification', { id: 'bell', ...who(), type: 'ADMIN_MESSAGE', title: 'New: the page "Zorvex"', body: LINE, linkTo: '/dashboard/coworkers?repeat=s1&news=1', createdAt: iso(NOW - 5000) })
  const mail = (mailId: string, state: string, ms: number, over: Record<string, unknown> = {}): Promise<void> => put('CoworkerMailSeen', { mailId, ...who(), state, from: 'sales@zorvex.example', subject: 'Zorvex', at: iso(ms), ...over })
  await mail('m-held', 'held', NOW - 5000)
  await mail('m-away', 'put-away', NOW - 5000)
  await mail('m-held', 'put-away', NOW - 5000, who('ravi'))
  // The same things of somebody else.
  await put('CoworkerCaller', { id: 'c2', ...who('ravi'), name: 'Zorvex site', secret: 'v1:x', status: 'ended' })

  const id = await note()
  const p = (await notes().places(asha, id))!
  const count = (table: string): number => places.filter((x) => x.table === table).length
  assert.deepEqual([p.coworkers.length, p.repeats.length, p.otherNotes.length, p.files.length, p.pages.length, p.reminders.length], [count('CoworkerMate') + count('CoworkerMateVersion'), count('CoworkerSchedule') + 1, count('CoworkerNote'), count('CoworkerFile'), count('CoworkerPage'), count('CoworkerCue')])
  const kinds = (k: string): string[] => p.kept.filter((x) => x.kind === k).map((x) => x.id).sort()
  assert.deepEqual([kinds('caller').length, kinds('call'), kinds('ask-first').length, kinds('word').length, kinds('recording').length, kinds('computer').length, kinds('mail-rule').length, kinds('mail'), kinds('answer').length], [count('CoworkerCaller'), ['held', 'waits'], 1, count('CoworkerWord'), count('CoworkerSound'), count('CoworkerComputer'), count('CoworkerMailStart'), ['m-held'], count('CoworkerReplyWait') - 1])
  assert.equal(p.kept.find((x) => x.id === 'held')!.name, 'Tender site')
  assert.deepEqual(['skill', 'book', 'board', 'reminder'].map((k) => kinds(k).length), [['CoworkerSkill', 'CoworkerSkillVersion', 'CoworkerSkillFile'], ['CoworkerBook', 'CoworkerBookPart'], ['CoworkerBoard', 'CoworkerBoardCard'], ['CoworkerReminder', 'CoworkerReminderDate']].map((x) => x.reduce((n, table) => n + count(table), 0)))
  assert.deepEqual(['repeat-file', 'recipe', 'sign-in', 'folder-file'].map((k) => kinds(k).length), ['CoworkerScheduleFile', 'CoworkerRecipe', 'CoworkerSiteSignIn', 'CoworkerFolderFile'].map(count))
  assert.equal(kinds('register').length, count('CoworkerRegister') + count('CoworkerRegisterRow'))
  assert.ok(p.repeats.some((x) => x.id === 'both'))

  assert.equal(await notes().remove(asha, id), true)
  const still = await stands()
  for (const x of places) assert.ok(still.some((f) => f.startsWith(`${x.table}.${x.c}:`)), `${x.table}.${x.c} is theirs to decide about`)
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerCall" WHERE "body" ~* 'zorvex' ORDER BY "id"`)).map((x) => x.id), ['held', 'waits'], 'one that was never used is wiped at once')
  const mails = async (): Promise<string[]> => (await t.q<{ id: string }>(`SELECT "userId" || ' ' || "mailId" AS id FROM "CoworkerMailSeen" WHERE "from" ~* 'zorvex' OR "subject" ~* 'zorvex' ORDER BY 1`)).map((x) => x.id)
  assert.deepEqual(await mails(), ['asha m-held', 'ravi m-held'], 'one that is still held back is shown, one that was put away is wiped')
  assert.deepEqual(still.filter((f) => /^(CoworkerNews|Notification)\./.test(f)), [], 'what a watch told, and its bell')
  assert.match((await t.q<{ line: string }>(`SELECT "line" FROM "CoworkerNews"`))[0]!.line, /The wall is dry\. \[forgotten\]/)

  // What a run wrote for the next one is wiped at once. What the person wrote there stays until they change it.
  assert.deepEqual(await t.q(`SELECT s."notes" AS now, n."no", n."text" FROM "CoworkerSchedule" s JOIN "CoworkerScheduleNotes" n ON n."scheduleId" = s."id" WHERE s."id" = 'both' ORDER BY n."no"`), [{ now: 'The wall is dry. [forgotten]', no: 1, text: LINE }, { now: 'The wall is dry. [forgotten]', no: 2, text: 'The wall is dry. [forgotten]' }])

  // They take their own things away. A repeating job is still at its last run, which writes to its row.
  await job('last-run', { status: 'working', scheduleId: 'CoworkerSchedule.goal' })
  await t.q(`UPDATE "CoworkerMate" SET "removedAt" = $1::timestamptz`, iso())
  await t.q(`UPDATE "CoworkerComputer" SET "removedAt" = $1::timestamptz`, iso())
  await t.q(`UPDATE "CoworkerReplyWait" SET "state" = 'over'`)
  await t.q(`UPDATE "CoworkerMailSeen" SET "state" = 'put-away'`)
  await mail('m-new', 'put-away', clock + 60_000)
  await t.q(`UPDATE "CoworkerSchedule" SET "status" = 'ended'`)
  await t.q(`UPDATE "CoworkerBoard" SET "state" = CASE WHEN "state" = 'on' THEN 'done' ELSE 'stopped' END`)
  await t.q(`UPDATE "CoworkerReminderDate" SET "state" = CASE WHEN "state" = 'open' THEN 'dropped' ELSE 'done' END`)
  await t.q(`UPDATE "CoworkerCaller" SET "status" = 'ended'`)
  await t.q(`UPDATE "CoworkerOwnRule" SET "endedAt" = $1::timestamptz`, iso())
  await t.q(`UPDATE "CoworkerCall" SET "state" = 'dropped' WHERE "id" IN ('held','waits')`)
  // This came after that day: it is news, whatever it says.
  await call('fresh', 'left-out', clock + 60_000)
  await wipeWhatEnded(t.db, now)
  assert.deepEqual(await mails(), ['asha m-new', 'ravi m-held'])
  const left = (await stands()).filter((f) => places.some((x) => x.ends && f.startsWith(`${x.table}.`)) || f.startsWith('CoworkerCall.'))
  assert.deepEqual(at(left), ['CoworkerCall.body', 'CoworkerCaller.name', 'CoworkerSchedule.goal'])
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerCall" WHERE "body" ~* 'zorvex'`)).map((x) => x.id), ['fresh'])
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerCaller" WHERE "name" ~* 'zorvex'`)).map((x) => x.id), ['c2'], 'somebody else’s stays theirs')
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = 'last-run'`)
  await wipeWhatEnded(t.db, now)
  assert.equal((await stands()).filter((f) => f.startsWith('CoworkerSchedule')).length, 0)
  // Looked at once: a second go finds nothing to do.
  const seen = await t.q(`SELECT * FROM "CoworkerEndedSeen" ORDER BY "what", "rowId"`)
  await wipeWhatEnded(t.db, () => clock + 1000)
  assert.deepEqual(await t.q(`SELECT * FROM "CoworkerEndedSeen" ORDER BY "what", "rowId"`), seen)
  // Another thing is forgotten later: what had ended long ago is looked at again.
  await t.q(`UPDATE "CoworkerMate" SET "does" = 'Speaks with Bramblewick' WHERE "id" = 'own-CoworkerMate.does'`)
  const r = await notes().write(asha, { scope: 'me', projectId: null, topic: 'Neighbour', text: 'The neighbour is called Bramblewick' })
  assert.ok(r.ok)
  assert.equal(await notes().remove(asha, (await notes().list(asha)).find((n) => n.topic === 'Neighbour')!.id), true)
  assert.deepEqual((await findWords(t, /bramblewick/i, ['CoworkerRecord'])), [])
})

test('cards that were set aside, steps that wait for a yes, files of repeating jobs and what was just dictated', { skip }, async () => {
  // An answer taken back and a card that was changed leave their old row behind, under another name.
  for (const [id, key, status] of [['back', 't1c0#back-x', 'done'], ['was', 't1c0#was-x', 'cancelled']] as const) {
    await job(id)
    await rowOf('CoworkerAction', id, { requestKey: key, status, tool: 'person', action: 'ask', args: { note: LINE }, result: { answers: [{ answer: LINE }] }, summary: LINE })
  }
  await job('browser')
  const recipe = (id: string, over: Record<string, unknown>): Promise<void> => put('CoworkerRecipe', { id, ...who(), jobId: 'browser', site: 'https://rates.example', name: 'Look up a rate', steps: [{ do: 'type', text: 'Zorvex' }], inputs: [], status: 'suggested', createdAt: iso(clock - 1), ...over })
  await recipe('suggested', {})
  await recipe('of a job that is gone', { jobId: 'long-gone' })
  await recipe('says nothing of it', { steps: [{ do: 'type', text: 'Lime' }] })
  await recipe('kept', { status: 'kept', keptAt: iso() })
  await recipe('ravis', { ...who('ravi'), jobId: 'x' })
  const file = async (id: string, over: Record<string, unknown> = {}): Promise<void> => {
    await put('CoworkerSchedule', { id: `s-${id}`, ...who(), kind: 'page', status: 'on', rule: {}, ...over })
    await put('CoworkerScheduleFile', { id, ...who(), scheduleId: `s-${id}`, name: 'rates.xlsx' })
  }
  await file('read'); await file('plain'); await file('over', { status: 'ended' }); await file('offered', { status: 'ended', statusReason: 'person-left' })
  await put('CoworkerHandOver', { id: 'h1', organizationId: 'firm-a', scheduleId: 's-offered', status: 'offered', job: {} })
  await put('CoworkerFile', { id: 'copy', ...who(), name: 'rates.xlsx', source: 'person', scheduleFile: 'read', text: LINE })
  for (const u of ['asha', 'ravi']) await put('CoworkerDictation', { id: `d-${u}`, ...who(u), spoken: LINE, tidy: LINE, status: 'done' })

  const id = await note()
  const p = (await notes().places(asha, id))!
  assert.deepEqual([p.talks, p.kept.map((k) => `${k.kind} ${k.id}`).sort()], [3, ['recipe kept', 'repeat-file read']])
  assert.equal(await notes().remove(asha, id), true)
  await wipeJobs(t.db, now)
  await wipeWhatEnded(t.db, now)
  assert.deepEqual(at(await stands()), ['CoworkerDictation.spoken', 'CoworkerDictation.tidy', 'CoworkerFile.text', 'CoworkerRecipe.steps'])
  const ids = async (table: string): Promise<string[]> => (await t.q<{ id: string }>(`SELECT "id" FROM "${table}" ORDER BY "id"`)).map((x) => x.id)
  assert.deepEqual(await ids('CoworkerDictation'), ['d-ravi'], 'somebody else’s box is theirs')
  assert.deepEqual(await ids('CoworkerRecipe'), ['kept', 'ravis', 'says nothing of it'])
  assert.deepEqual(await ids('CoworkerScheduleFile'), ['offered', 'plain', 'read'], 'nobody can open the file of a job that has ended')
})

test('a card that hangs on no job is wiped too, and notes a run wrote earlier do not put back what stands there now', { skip }, async () => {
  await put('CoworkerOffer', { id: 'loose', ...who(), kind: 'work', status: 'open', source: 's1', title: LINE, body: {}, createdAt: iso(clock - 1) })
  await put('CoworkerOffer', { id: 'ravis', ...who('ravi'), kind: 'work', status: 'open', source: 's2', title: LINE, body: {}, createdAt: iso(clock - 1) })
  await job('run')
  await put('CoworkerSchedule', { id: 'rep', ...who(), kind: 'page', status: 'on', rule: {}, notes: 'Ask for the new price list', notesNo: 2 })
  await put('CoworkerScheduleNotes', { organizationId: 'firm-a', scheduleId: 'rep', no: 1, jobId: 'run', text: LINE, at: iso(clock - 1) })
  await put('CoworkerScheduleNotes', { organizationId: 'firm-a', scheduleId: 'rep', no: 2, text: 'Ask for the new price list', at: iso(clock - 1) })
  assert.equal(await notes().remove(asha, await note()), true)
  await wipeJobs(t.db, now)
  await wipeWhatEnded(t.db, now)
  assert.deepEqual(await t.q(`SELECT "id", "title", "status" FROM "CoworkerOffer" ORDER BY "id"`), [{ id: 'loose', title: 'The wall is dry. [forgotten]', status: 'gone' }, { id: 'ravis', title: LINE, status: 'open' }])
  assert.deepEqual(await t.q(`SELECT s."notes", n."text" FROM "CoworkerSchedule" s JOIN "CoworkerScheduleNotes" n ON n."scheduleId" = s."id" AND n."no" = 1`), [{ notes: 'Ask for the new price list', text: 'The wall is dry. [forgotten]' }])
})

test('a report of a wiped job is thrown away or made again, also for a note of the project', { skip }, async () => {
  for (const [id, status] of [['ready', 'done'], ['broken', 'failed'], ['busy', 'running'], ['wanted', 'asked']] as const) {
    await job(id, { projectId: 'p1' })
    await rowOf('CoworkerReport', id, { status, tries: 1, bytes: status === 'done' ? Buffer.from('Zorvex') : null })
  }
  await job('quiet', { projectId: 'p1' })
  await rowOf('CoworkerReport', 'quiet', { status: 'done', bytes: Buffer.from('x') })
  const r = await notes().write(asha, { scope: 'project', projectId: 'p1', topic: 'Paint', text: 'The client wants no Zorvex' })
  assert.ok(r.ok)
  const [n] = await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerNote"`)
  for (const j of ['ready', 'broken', 'busy', 'wanted']) await put('CoworkerNoteUse', { organizationId: 'firm-a', jobId: j, noteId: n!.id, place: 'start', at: iso() })
  assert.equal(await notes().remove(asha, n!.id), true)
  await wipeJobs(t.db, now)
  assert.deepEqual((await t.q<{ id: string; s: string; b: boolean }>(`SELECT "jobId" AS id, "status" AS s, "bytes" IS NULL AS b FROM "CoworkerReport" ORDER BY 1`)), [{ id: 'busy', s: 'asked', b: true }, { id: 'quiet', s: 'done', b: false }, { id: 'wanted', s: 'asked', b: true }])
})

test('the look over finished work is wiped with the work, also one that is still being made and one that was cut off', { skip }, async () => {
  const saysIt = async (x: string): Promise<void> => {
    await rowOf('CoworkerModelCall', x, { answer: { text: LINE } })
    await t.q(`UPDATE "CoworkerLookOver" SET "status" = 'done', "result" = $2::jsonb WHERE "id" = $1`, `l-${x}`, JSON.stringify({ why: null, whole: true, checks: [{ quote: LINE }] }))
  }
  await job('work', { goal: 'Zorvex paint' })
  for (const [id, status, dead] of [['ended', 'done', 60_000], ['going', 'planning', 60_000], ['cut', 'planning', -1]] as const) {
    await put('CoworkerLookOver', { id: `l-${id}`, ...who(), jobId: 'work', kind: 'answer', target: id, name: 'answer', status: 'running' })
    await job(id, { status, checkId: `l-${id}`, goal: 'Look over finished work', coworkerId: 'checker', deadlineAt: iso(clock + dead) })
    if (id !== 'going') await saysIt(id)
  }
  const id = await note()
  assert.equal((await notes().places(asha, id))!.talks, 1, 'the small jobs of the checker are not talks of the person')
  assert.equal(await notes().remove(asha, id), true)
  // It had read the words before. What it says about them comes after.
  await saysIt('going')
  await wipeJobs(t.db, now)
  assert.deepEqual(at(await stands()), ['CoworkerLookOver.result', 'CoworkerModelCall.answer'], 'only the one that still goes on')
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "jobId" AS id FROM "CoworkerForgetJob"`)).map((x) => x.id), ['going'])
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'done' WHERE "id" = 'going'`)
  await wipeJobs(t.db, now)
  assert.deepEqual(await stands(), [])
  assert.deepEqual(await t.q(`SELECT 1 FROM "CoworkerForgetJob"`), [])
})

test('a job waits with its wiping while an order is on its way to the PC, for a day at the most', { skip }, async () => {
  const order = (id: string, status: string, over: Record<string, unknown> = {}): Promise<void> => rowOf('CoworkerCommand', id, { status, body: JSON.stringify({ text: LINE }), createdAt: iso(), expiresAt: iso(clock + 60_000), ...over })
  for (const id of ['sent', 'ready', 'late', 'lost', 'back']) await job(id, { goal: 'Zorvex paint' })
  await order('sent', 'sent')
  await order('ready', 'ready')
  await order('late', 'ready', { expiresAt: iso(clock - 1) })
  await order('lost', 'sent', { createdAt: iso(clock - 25 * 3_600_000) })
  await order('back', 'done')
  assert.equal(await notes().remove(asha, await note()), true)
  await wipeJobs(t.db, now)
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "jobId" AS id FROM "CoworkerCommand" ORDER BY 1`)).map((x) => x.id), ['ready', 'sent'])
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "goal" ~* 'zorvex' ORDER BY 1`)).map((x) => x.id), ['ready', 'sent'])
  await t.q(`UPDATE "CoworkerCommand" SET "status" = 'done', "result" = '{"text":"Zorvex"}'::jsonb WHERE "status" = 'sent'`)
  clock += 61_000
  await wipeJobs(t.db, now)
  assert.deepEqual(await stands(), [])
})

test('the list of the week and what Google had to tell lose the words at once; the times of an event stay', { skip }, async () => {
  await put('CoworkerWeekRound', { ...who(), lines: [{ key: 'job:1', kind: 'still', text: LINE, link: '/x' }] })
  await put('CoworkerGoogleNews', { ...who(), key: 'k', kind: 'event', ref: 'e', line: `New in the calendar: "${LINE}"`, place: 'Zorvex', at: iso() })
  await put('CoworkerGoogleLook', { ...who(), lookAt: iso(), events: { e: `2027-01-04|2027-01-05|${LINE}`, f: '2027-01-06|2027-01-07|Doors' } })
  assert.equal(at(await stands()).length, 4)
  assert.equal(await notes().remove(asha, await note()), true)
  assert.deepEqual(await stands(), [])
  assert.deepEqual((await t.q<{ events: unknown }>(`SELECT "events" FROM "CoworkerGoogleLook"`))[0]!.events, { e: '2027-01-04|2027-01-05|', f: '2027-01-06|2027-01-07|Doors' })
})

test('one job that cannot be wiped does not keep the others waiting, and the fault is told', { skip }, async () => {
  for (const id of ['a-bad', 'b-good', 'c-good']) await job(id, { goal: 'Zorvex paint' })
  await t.q(`CREATE OR REPLACE FUNCTION test_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'not this one'; END $$`)
  await t.q(`CREATE TRIGGER test_no BEFORE UPDATE ON "CoworkerJob" FOR EACH ROW WHEN (OLD."id" = 'a-bad') EXECUTE FUNCTION test_no()`)
  try {
    // The person hears nothing of it: their note is gone, and the rest is the worker's.
    assert.equal(await notes().remove(asha, await note()), true)
    await assert.rejects(memoryCare({ db: t.db, now })(), /not this one/)
    assert.deepEqual((await t.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "goal" ~* 'zorvex'`)).map((x) => x.id), ['a-bad'])
    assert.equal((await t.q(`SELECT 1 FROM "CoworkerJobCard"`)).length, 2, 'the rest of the round is done all the same')
  } finally { await t.q(`DROP TRIGGER test_no ON "CoworkerJob"`) }
  await memoryCare({ db: t.db, now })()
  assert.deepEqual(await stands(), [])
})

test('the checker’s own small jobs are no work of the person: no card, no line in the project, nothing learned', { skip }, async () => {
  await put('CoworkerModel', { organizationId: '*', id: 'qwen', isPrivate: true, enabled: true, marks: ['chat', 'tools'], contextTokens: 60_000, maxOutput: 4000 })
  const old = { projectId: 'p1', createdAt: iso(NOW - 3_600_000), updatedAt: iso(NOW - 3_600_000) }
  await job('check', { ...old, checkId: 'l1', goal: 'Look over finished work' })
  await job('called', { ...old, goal: 'Read the call. This job was started by a call.' })
  await rowOf('CoworkerCall', 'called', {})
  assert.equal(await makeCards(t.db), 1)
  assert.deepEqual((await t.q<{ id: string }>(`SELECT "jobId" AS id FROM "CoworkerJobCard"`)).map((x) => x.id), ['called'])
  assert.doesNotMatch((await t.db.tx((q) => whereWeAre(q, { id: 'new', organizationId: 'firm-a', userId: 'asha', projectId: 'p1' }))).text, /Look over/)
  const read: string[] = []
  const ask = async (_w: unknown, _k: string, a: { messages: ReadonlyArray<{ text: string }> }) => { read.push(a.messages.map((m) => m.text).join('\n')); return { ok: true as const, reply: { text: '[]', toolCalls: [], finish: 'stop' as const, tokensIn: 1, tokensOut: 1 } } }
  const learn = (): Promise<unknown> => learnOnce({ db: t.db, notes: notes(), ask: ask as never, now })
  await learn()
  assert.equal(read.length, 0, 'neither was typed in this talk')
  assert.deepEqual(await t.q(`SELECT "jobId" FROM "CoworkerLearn"`), [], 'nor were they taken up at all')
  await job('talk', { ...old, goal: 'Remember that I like short mails' })
  await learn()
  assert.ok(read.length > 0 && read.every((x) => x.includes('short mails')))
})

test('a very long page, two hundred pages, and the same job twice', { skip }, async () => {
  await job('long', { goal: 'Read them all' })
  const words = Array.from({ length: 60_000 }, (_, i) => `room${i % 900} door${i % 700} wall.`).join(' ')
  await rowOf('CoworkerKeptPage', 'long', { text: `${words} It is Zorvex. ${words.slice(0, 1000)}` })
  for (let no = 2; no <= 200; no++) await rowOf('CoworkerKeptPage', 'long', { no, text: `Page ${no}. The hall is wide.`, title: `Hall ${no}`, asked: `https://a.example/${no}`, address: `https://a.example/${no}`, askedHash: `h${no}` })
  const began = Date.now()
  assert.equal(await notes().remove(asha, await note()), true)
  await wipeJobs(t.db, now)
  assert.ok(Date.now() - began < 30_000, `${Date.now() - began} ms`)
  const [p] = await t.q<{ text: string }>(`SELECT "text" FROM "CoworkerKeptPage" WHERE "no" = 1`)
  assert.equal(p!.text.length, words.length + ' [forgotten] '.length + 1000)
  assert.equal((await t.q(`SELECT 1 FROM "CoworkerKeptPage" WHERE "text" LIKE '%The hall is wide.'`)).length, 199)
  assert.equal(await wipeJobs(t.db, now), 0)
})

test('a number is taken out of the cells of a table, and the number of the row stays', { skip }, async () => {
  await job('sheet', { goal: 'Put the quotes in one table' })
  await rowOf('CoworkerTable', 'sheet', { columns: ['Item', 'Amount'], rows: [[4417, 'Doors', 4417], [4418, 'Gate 4417', null], [4419, 'Locks', 12]], notes: ['4417 is the sum'] })
  assert.ok((await notes().write(asha, { scope: 'me', projectId: null, topic: 'Gate code', text: 'The gate code is 4417' })).ok)
  clock += 1
  const id = (await notes().list(asha)).find((n) => n.topic === 'Gate code')!.id
  assert.equal(await notes().remove(asha, id), true)
  await wipeJobs(t.db, now)
  const [s] = await t.q<{ columns: unknown; rows: unknown; notes: string[] }>(`SELECT "columns","rows","notes" FROM "CoworkerTable" WHERE "jobId" = 'sheet'`)
  assert.deepEqual(s, { columns: ['Item', 'Amount'], rows: [[4417, 'Doors', null], [4418, '[forgotten]', null], [4419, 'Locks', 12]], notes: ['[forgotten]'] })
})

test('somebody who read three months of web pages can still have a thing forgotten, far inside the time one step may take', { skip }, async () => {
  // 100 jobs with 40 pages of 25,000 letters: 100 million letters. No two pages are alike, or the database would pack them to nothing.
  await job('first', { goal: 'Read about halls' })
  await t.q(`INSERT INTO "CoworkerJob" SELECT (jsonb_populate_record(j, jsonb_build_object('id', 'read-' || i))).* FROM "CoworkerJob" j, generate_series(1, 100) i WHERE j."id" = 'first'`)
  await rowOf('CoworkerKeptPage', 'first', { text: 'The hall is wide.' })
  await t.q(`INSERT INTO "CoworkerKeptPage" SELECT (jsonb_populate_record(p, jsonb_build_object('jobId', 'read-' || i, 'no', n, 'askedHash', i || '-' || n, 'text', (SELECT string_agg(md5(i || '-' || n || '-' || k) || ' ', '') FROM generate_series(1, 760) k)))).* FROM "CoworkerKeptPage" p, generate_series(1, 100) i, generate_series(1, 40) n WHERE p."jobId" = 'first'`)
  await t.q(`UPDATE "CoworkerKeptPage" SET "text" = "text" || ' It is Zorvex.' WHERE "jobId" = 'read-77' AND "no" = 5`)
  const id = await note({ text: 'Allergic to Zorvex paint, also to lime plaster and to the glue under wooden floors, since the summer of the lake house' })
  let began = Date.now()
  assert.equal((await notes().places(asha, id))!.talks, 1)
  const shown = Date.now() - began
  began = Date.now()
  assert.equal(await notes().remove(asha, id), true)
  const took = Date.now() - began
  console.info(`# forgetting beside 100 million letters: ${shown} ms to show, ${took} ms to forget`)
  assert.ok(shown < 10_000 && took < 10_000, `${shown} ms, ${took} ms`)
  assert.deepEqual(await stands(), [])
})

test('a note that was changed while it was being forgotten is searched for by its new words', { skip }, async () => {
  await job('new', {})
  await rowOf('CoworkerKeptPage', 'new', { text: LINE })
  const id = await note()
  assert.ok((await notes().write(asha, { scope: 'me', projectId: null, topic: 'Tea', text: 'Green tea at four' })).ok)
  const rows = await t.q<NoteDb>(`SELECT * FROM "CoworkerNote" WHERE "userId" = 'asha'`)
  const [n, tea] = [rows.find((r) => r.id === id), rows.find((r) => r.id !== id)]
  await t.db.tx(async (q) => {
    const before = await lockJobsOf(q, tea!)
    await forgetNote(q, n!, new Date(clock), null, before)
  })
  await wipeJobs(t.db, now)
  assert.deepEqual(await stands(), [])
})

test('a register others use too: only what this person put in is told to them, never a row of a colleague', { skip }, async () => {
  const list = async (id: string, userId: string, by: string, words: string): Promise<void> => {
    await put('CoworkerRegister', { id, ...who(userId), ...LIST, scope: 'firm', owner: 'firm', nameKey: id })
    await put('CoworkerRegisterRow', { id: `r-${id}`, organizationId: 'firm-a', registerId: id, no: 1, keyHash: id, cells: [words], byUserId: by, changedByUserId: by })
    await put('CoworkerRegisterChange', { id: `c-${id}`, organizationId: 'firm-a', registerId: id, rowId: `r-${id}`, stepId: 's', kind: 'added', stateBefore: 'open', ver: 1, byUserId: by })
  }
  await list('mine', 'ravi', 'asha', LINE)
  await list('other-words', 'ravi', 'asha', 'The wall is dry')
  await list('his-row', 'asha', 'ravi', LINE)
  await list('his', 'ravi', 'ravi', LINE)
  // Rows that say something else now. What was there before: hers, changed by a colleague, and a colleague's, changed by himself before she did.
  const later = (id: string, ver: number, by: string, before: string): Promise<void> => put('CoworkerRegisterChange', { id: `c${ver}-${id}`, organizationId: 'firm-a', registerId: id, rowId: `r-${id}`, stepId: `s${ver}`, kind: 'changed', stateBefore: 'open', ver, byUserId: by, before: [before] })
  await list('hers-before', 'ravi', 'asha', 'The wall is dry')
  await later('hers-before', 2, 'ravi', LINE)
  await list('his-before', 'ravi', 'ravi', 'The wall is dry')
  await later('his-before', 2, 'ravi', LINE)
  await later('his-before', 3, 'asha', 'The wall is dry')
  await put('CoworkerRegister', { id: 'his-own', ...who('ravi'), ...LIST, owner: 'ravi', name: 'Zorvex', nameKey: 'z' })
  const p = (await notes().places(asha, await note()))!
  assert.deepEqual(p.kept.map((k) => `${k.kind}:${k.id}`).sort(), ['register:mine'])
  // What nobody is asked about is taken out: her words in a colleague's change. His own words stay his.
  await notes().remove(asha, (await notes().list(asha)).find((n) => n.topic === 'Paint allergy')!.id)
  const left = async (id: string) => (await t.q<{ before: unknown }>(`SELECT "before" FROM "CoworkerRegisterChange" WHERE "id" = $1`, id))[0]!.before
  assert.deepEqual([await left('c2-hers-before'), await left('c2-his-before')], [[null], [LINE]])
  assert.deepEqual((await t.q<{ cells: unknown }>(`SELECT "cells" FROM "CoworkerRegisterRow" WHERE "id" IN ('r-mine', 'r-his') ORDER BY "id"`)).map((r) => r.cells), [[LINE], [LINE]], 'a row that can be seen is hers to change')
})

test('what was forgotten leaves the history of a register: also when it goes there later, and with a row nobody can see', { skip }, async () => {
  const COLS = [{ name: 'No', kind: 'text', key: true }, { name: 'Note', kind: 'text', key: false }, { name: 'Fee', kind: 'number', key: false }]
  await put('CoworkerRegister', { id: 'mine', ...who(), ...LIST, columns: COLS, nameKey: 'quotes', changedAt: iso() })
  const row = (id: string, cells: unknown[], over: Record<string, unknown> = {}): Promise<void> => put('CoworkerRegisterRow', { id, organizationId: 'firm-a', registerId: 'mine', no: 1, keyHash: id, cells, state: 'open', ver: 2, byUserId: 'asha', changedByUserId: 'asha', changedAt: iso(), ...over })
  const change = (rowId: string, before: unknown[] | null, over: Record<string, unknown> = {}): Promise<void> => put('CoworkerRegisterChange', { id: `c-${rowId}`, organizationId: 'firm-a', registerId: 'mine', rowId, stepId: 's', kind: 'changed', stateBefore: 'open', ver: 2, byUserId: 'asha', at: iso(), before, ...over })
  await row('seen', ['1', LINE, 7])
  await row('changed', ['2', 'dry', 7], { source: 'an email about Zorvex', changedSource: 'https://a.example' })
  await change('changed', ['2', LINE, 7], { source: 'Zorvex site' })
  await row('hidden', ['3', LINE, 7], { state: 'gone' })
  await change('hidden', null, { kind: 'added' })
  const id = await note()
  assert.deepEqual((await notes().places(asha, id))!.kept.map((k) => k.id), ['mine'], 'the row that can be seen')
  await notes().remove(asha, id)
  const history = async () => [await t.q(`SELECT "rowId", "before", "source" FROM "CoworkerRegisterChange" ORDER BY "rowId"`), await t.q(`SELECT "id", "cells", "source", "changedSource" FROM "CoworkerRegisterRow" ORDER BY "id"`)]
  assert.deepEqual(await history(), [
    [{ rowId: 'changed', before: ['2', null, 7], source: null }],
    [{ id: 'changed', cells: ['2', 'dry', 7], source: null, changedSource: 'https://a.example' }, { id: 'seen', cells: ['1', LINE, 7], source: null, changedSource: null }],
  ])
  assert.deepEqual((await t.q<{ ref: string }>(`SELECT "ref" FROM "CoworkerGone" WHERE "kind" = 'register-row'`)).map((g) => g.ref), ['hidden'])
  // They were told of the row, and change it by hand. The old value goes into the history, and out of it again.
  clock += 3600_000
  const page = new RegisterPage({ db: t.db, now })
  const did = await page.change(asha, 'mine', { rowId: 'seen', ver: 2, cells: ['1', 'dry', 7], state: 'open' })
  assert.ok(did.ok, JSON.stringify(did))
  assert.equal((await stands()).length, 1)
  await wipeWhatEnded(t.db, now)
  assert.deepEqual(await stands(), [])
  // Nothing new: nobody is looked at again.
  assert.deepEqual(await t.db.tx(withEnded), [])
  assert.equal((await t.q(`SELECT 1 AS x FROM "CoworkerEndedSeen" WHERE "what" = 'register'`)).length, 1)
})
