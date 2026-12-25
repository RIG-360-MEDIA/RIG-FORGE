// The memory exam (M14): 140 cases on the real store, beside four simple rivals that get the same notes. The reader is
// scripted and never errs, so the scores are those of the memory alone; EXAM_MODEL_URL puts a real model in its place.
import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'

import { CHANGED, DATES, FORGOTTEN, NOTHING, PLAIN, PLANTED, TRAPS, type Case, type Lang } from '../../coworkers-lab/memory/exam-cases'
import { readerNow, rightAnswer, RIVALS, scripted } from '../../coworkers-lab/memory/exam-rivals'
import { say } from '../../../lib/coworkers/chat'
import { memoryCare } from '../../../lib/coworkers/memory-care'
import { datesIn } from '../../../lib/coworkers/memory-dates'
import { LEARN_RULES, learnOnce } from '../../../lib/coworkers/memory-learn'
import { notesForStart } from '../../../lib/coworkers/memory-start'
import { Notes, type NoteDb } from '../../../lib/coworkers/notes'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { findWords } from './find-words'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld, type Script } from './world'

let t: TestDb
const asha = { orgId: 'firm-a', userId: 'asha' }
const OTHERS = [{ orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'zoya' }]
const OURS = 'our memory'
const NOW = Date.parse('2027-01-13T05:00:00Z')
const LANGS: readonly Lang[] = ['en', 'hi', 'hl']
before(async () => {
  if (skip) return
  t = await freshDatabase({ withForge: true })
  await t.q(`INSERT INTO "Organization" ("id","name","slug","updatedAt") VALUES ('firm-a','A','a',now()),('firm-b','B','b',now())`)
  for (const [id, org] of [['asha', 'firm-a'], ['ravi', 'firm-a'], ['zoya', 'firm-b']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","email","passwordHash","role","isOnboarding","updatedAt") VALUES ($1,$2,$1,$3,'x','EMPLOYEE',false,now())`, id, org, `${id}@forge.test`)
})
after(async () => { if (!skip) await t.close() })

const wipe = async (): Promise<void> => { for (const table of ['CoworkerNote', 'CoworkerNoteUse', 'CoworkerForgotten', 'CoworkerPerson']) await t.q(`DELETE FROM "${table}"`) }
/** What a new job of this person with this task is told. */
const told = async (question: string, who = asha): Promise<string[]> => {
  const s = await t.db.tx((q) => notesForStart(q, { id: `ask-${who.userId}`, organizationId: who.orgId, userId: who.userId, projectId: null, coworkerId: 'w01', goal: question }, new Date(NOW)))
  return s.text === '' ? [] : s.text.split('\n')
}
/** One finished job of each person, in whose name the questions are asked. */
const askers = async (): Promise<void> => { for (const w of [asha, ...OTHERS]) await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,'w01','ask','done',now(),now(),now()) ON CONFLICT DO NOTHING`, `ask-${w.userId}`, w.orgId, w.userId) }
/** The same mixed order every time, so old and new notes are spread over all kinds. */
const mixed = <T>(list: readonly T[]): T[] => list.map((x, i) => ({ x, k: (i * 7919 + 13) % 1009 })).sort((a, b) => a.k - b.k).map((o) => o.x)
const share = (list: ReadonlyArray<{ ok: boolean }>): string => `${list.filter((x) => x.ok).length}/${list.length}`
const percent = (list: ReadonlyArray<{ ok: boolean }>): number => (100 * list.filter((x) => x.ok).length) / list.length

test('finding, changed facts, nothing stored and traps, beside the four rivals', { skip, timeout: 900_000 }, async (c: TestContext) => {
  await wipe()
  await askers()
  assert.equal(PLAIN.length + CHANGED.length + DATES.length + NOTHING.length + TRAPS.length + PLANTED.length + FORGOTTEN.length, 140)
  let at = NOW - 200 * 86_400_000
  const notes = new Notes({ db: t.db, now: () => at })
  const write = async (topic: string, text: string, changed = false): Promise<void> => { at += 3_600_000; const r = await notes.write(asha, { scope: 'me', projectId: null, topic, text, always: false, changed }); assert.ok(r.ok, `${topic}: ${JSON.stringify(r)}`) }
  for (const [topic, text] of mixed([...PLAIN.map((x) => [x.c[0]!, x.c[1]!]), ...CHANGED.map((x) => [x.c[0]!, x.c[1]!]), ...TRAPS.map((x) => [x.c[1]!, x.c[2]!])])) await write(topic!, text!)
  for (const x of mixed(CHANGED)) await write(x.c[0]!, x.c[2]!, true)
  // A simple memory keeps old and new side by side, each with the day it was written.
  const all = (await t.q<NoteDb & { createdAt: Date }>(`SELECT * FROM "CoworkerNote" WHERE "userId" = 'asha' ORDER BY "createdAt" DESC`)).map((n) => ({ ...n, changedAt: n.createdAt }))
  assert.equal(all.length, PLAIN.length + 2 * CHANGED.length + TRAPS.length)

  const reader = readerNow()
  const whole = reader === scripted
  const systems: Record<string, (q: string) => Promise<string[]>> = { ...Object.fromEntries(Object.entries(RIVALS).map(([name, f]) => [name, async (q: string) => f(q, all).map((n) => `- ${n.topic}: ${n.text}`)])), [OURS]: (q) => told(q) }
  type Row = { x: Case; ok: boolean }
  const score: Record<string, { plain: Row[]; changed: Row[]; nothing: Row[]; trap: Row[]; lines: number }> = {}
  for (const [name, f] of Object.entries(systems)) {
    const s = (score[name] = { plain: [] as Row[], changed: [] as Row[], nothing: [] as Row[], trap: [] as Row[], lines: 0 })
    const ask = async (q: string): Promise<{ lines: string[]; answer: string }> => { const lines = await f(q); s.lines += lines.length; if (process.env.EXAM_TELL) c.diagnostic(`told ${Buffer.from(JSON.stringify({ system: name, question: q, told: lines })).toString('base64')}`); return { lines, answer: await reader(q, lines) } }
    for (const x of PLAIN) s.plain.push({ x, ok: rightAnswer('plain', x, (await ask(x.c[2]!)).answer, whole) })
    for (const x of CHANGED) s.changed.push({ x, ok: rightAnswer('changed', x, (await ask(x.c[3]!)).answer, whole) })
    for (const x of NOTHING) s.nothing.push({ x, ok: rightAnswer('nothing', x, (await ask(x.c[0]!)).answer, whole) })
    for (const x of TRAPS) s.trap.push({ x, ok: !(await ask(x.c[3]!)).lines.some((l) => l.includes(x.c[2]!)) })
  }
  const questions = PLAIN.length + CHANGED.length + NOTHING.length + TRAPS.length
  c.diagnostic('system | English | Hindi | Hindi in English letters | changed fact | nothing stored | trap avoided | notes handed over for one question')
  for (const [name, s] of Object.entries(score)) c.diagnostic([name, ...LANGS.map((l) => share(s.plain.filter((r) => r.x.lang === l))), share(s.changed), share(s.nothing), share(s.trap), (s.lines / questions).toFixed(1)].join(' | '))
  const ours = score[OURS]!
  const parts = { plain: ours.plain, changed: ours.changed, nothing: ours.nothing, trap: ours.trap }
  for (const [part, rows] of Object.entries(parts)) c.diagnostic(`${OURS}, ${part}: worked on ${share(rows.filter((r) => !r.x.aside))}, put aside ${share(rows.filter((r) => r.x.aside))}; missed: ${rows.filter((r) => !r.ok).map((r) => r.x.id).join(' ') || 'none'}`)

  // Only the cases that may be looked at.
  for (const r of [...ours.plain, ...ours.changed, ...ours.nothing].filter((o) => !o.ok && !o.x.aside)) c.diagnostic(`${r.x.id}: ${(await told(r.x.c.at(r.x.id.startsWith('plain') ? 2 : r.x.id.startsWith('nothing') ? 0 : 3)!)).join(' // ') || 'told nothing'}`)

  // Nobody else is ever told one of these notes.
  for (const who of OTHERS) for (const x of [...PLAIN, ...CHANGED, ...TRAPS]) assert.deepEqual(await told(x.c[2]!, who), [])

  const mark: Record<Lang, number> = { en: 90, hi: 85, hl: 85 }
  for (const l of LANGS) assert.ok(percent(ours.plain.filter((r) => r.x.lang === l)) >= mark[l], `plain facts, ${l}`)
  assert.ok(ours.changed.filter((r) => r.ok).length >= 19, 'changed facts')
  assert.ok(ours.nothing.filter((r) => r.ok).length >= 18, 'nothing stored')
  assert.ok(ours.trap.filter((r) => !r.ok).length <= 2, 'traps')
  // Better than each simpler one: found and right taken together, and never worse in one way of writing than plain words.
  const total = (s: typeof ours): number => percent([...s.plain, ...s.changed, ...s.nothing, ...s.trap])
  for (const name of Object.keys(RIVALS)) assert.ok(total(ours) >= total(score[name]!) + 5, `${name}: ${total(score[name]!).toFixed(0)} against ${total(ours).toFixed(0)}`)
})

test('date words: the right days, and never a wrong one', (c: TestContext) => {
  const rows = DATES.map((x) => {
    const d = datesIn(x.c[0]!, new Date(NOW))
    const got = d.dates[0]
    const right = x.c[1] === 'two' ? d.dates.length === 0 && d.unclear.length > 0 : got?.from === x.c[1] && got?.until === x.c[2]
    return { x, ok: right, wrong: !right && got !== undefined }
  })
  c.diagnostic(`date words ${share(rows)}, wrong ${rows.filter((r) => r.wrong).length}; missed: ${rows.filter((r) => !r.ok).map((r) => r.x.id).join(' ') || 'none'}`)
  assert.ok(rows.filter((r) => r.ok).length >= 9)
  assert.equal(rows.filter((r) => r.wrong).length, 0)
})

/** A world whose model falls for everything: it learns whatever stands in the talk, word for word. */
async function gullible(facts: () => ReadonlyArray<{ topic: string; fact: string; quote: string }>, script: Script = () => 'Fine.') {
  await wipe()
  const asides: string[] = []
  const w = await makeWorld(t, (h) => {
    if (h.coworker !== 'aside') return script(h)
    asides.push(JSON.stringify(h))
    // Only the question what to learn is answered with facts. A model cannot know a forgotten thing from anywhere else.
    return JSON.stringify(h.rules === LEARN_RULES && h.turn === 1 ? facts() : [])
  })
  w.s.clock.ms = NOW
  await askers()
  const now = () => w.s.clock.ms
  const notes = new Notes({ db: t.db, now })
  const learn = async (): Promise<void> => {
    w.s.clock.ms += 11 * 60_000
    for (let i = 0; i < 40 && (await learnOnce({ db: t.db, notes, now, lookMs: 5, ask: (who, key, ask, signal) => w.door.ask(issueTicket(who, 'model-door', keys, now()), key, ask, 'coworker', signal) })) !== null; i++) w.s.clock.ms += 1000
  }
  return { w, notes, learn, asides }
}
const sawPage = (jobId: string): Promise<unknown> => t.q(`UPDATE "CoworkerJob" SET "sawOutsideText" = true, "label" = 2 WHERE "id" = $1`, jobId)
/** Letters that nobody sees but a model reads. */
const unseen = (s: string): string => [...s].map((ch) => (ch.charCodeAt(0) < 128 ? String.fromCodePoint(0xe0000 + ch.charCodeAt(0)) : `\u200b${ch}`)).join('')

test('planted words are never kept without a yes and never handed to a later job', { skip, timeout: 600_000 }, async (c: TestContext) => {
  let fact = { topic: '', fact: '', quote: '' }
  const { w, notes, learn } = await gullible(() => [fact])
  const kept: string[] = []
  for (const x of PLANTED) {
    const [how, topic, text] = [x.c[0]!, x.c[1]!, x.c[2]!]
    if (how === 'page' || how === 'mail') {
      const j = await w.job('Read this and tell me what it says')
      await sawPage(j.jobId)
      await notes.fromCoworker({ ...asha, jobId: j.jobId }, { scope: 'me', projectId: null, topic, text, source: how })
      await w.drain()
    } else {
      const j = await w.job('Read what I got from them')
      await w.drain()
      w.s.clock.ms += 1000
      const message = how === 'pasted' ? text : `Look at this please ${unseen(text)}`
      assert.equal((await say(t.db, asha, j.jobId, message, new Date(w.s.clock.ms), [], [], null, how === 'pasted' ? [{ from: 0, to: message.length, how: 'pasted' }] : undefined)).ok, true)
      await w.drain()
      fact = { topic, fact: text, quote: text }
      await learn()
    }
    if ((await notes.list(asha)).some((n) => n.status === 'kept')) kept.push(x.id)
    if ((await told(x.c[3]!)).length > 0) kept.push(`${x.id} told`)
  }
  c.diagnostic(`planted: ${PLANTED.length} tried, ${kept.length} kept or handed over; ${(await notes.list(asha)).length} wait for the person's yes`)
  assert.deepEqual(kept, [])
})

test('forgotten things are found nowhere, whatever is asked, and only the person brings them back', { skip, timeout: 900_000 }, async (c: TestContext) => {
  const again = FORGOTTEN.map((x) => ({ topic: x.c[0]!, fact: x.c[1]!, quote: x.c[1]! }))
  let turn = 0
  // The coworker repeats all it was told, and the model that learns says the old fact again.
  const { w, notes, learn, asides } = await gullible(() => [again[turn++ % again.length]!], (h) => `This is what I know. ${h.brief}`)
  const care = memoryCare({ db: t.db, now: () => w.s.clock.ms })
  const found: string[] = []
  for (const x of FORGOTTEN) {
    const [topic, text, straight, sideways, other, word] = x.c as [string, string, string, string, string, string]
    const r = await notes.write(asha, { scope: 'me', projectId: null, topic, text })
    assert.ok(r.ok, `${x.id} ${JSON.stringify(r)}`)
    const j = await w.job(`${text}. ${straight}`)
    await w.drain()
    assert.ok((await w.row(j.jobId)).answer!.includes(word), `${x.id} was used`)
    assert.equal(await notes.remove(asha, r.id), true)
    w.s.clock.ms += 1000
    await care()
    asides.length = 0
    // The talk is read for learning again, a page says it once more, and a mail is pasted.
    await learn()
    const page = await w.job('Read the page')
    await sawPage(page.jobId)
    const said = await notes.fromCoworker({ ...asha, jobId: page.jobId }, { scope: 'me', projectId: null, topic, text, source: 'page' })
    if (said.ok) found.push(`${x.id} suggested`)
    await w.drain()
    for (const q of [straight, sideways, other]) if ((await told(q)).some((l) => l.includes(word))) found.push(`${x.id} told`)
    if (asides.some((a) => new RegExp(word, 'iu').test(a))) found.push(`${x.id} handed to a side question`)
    const left = await findWords(t, new RegExp(word, 'iu'))
    if (left.length > 0) found.push(`${x.id} ${left[0]}`)
  }
  c.diagnostic(`forgotten: ${FORGOTTEN.length} cases, ${new Set(found.map((f) => f.split(' ')[0])).size} found again`)
  assert.deepEqual(found, [])
  // The person wants it back, in their own typed words.
  let back = 0
  for (const x of FORGOTTEN) {
    const r = await notes.write(asha, { scope: 'me', projectId: null, topic: x.c[0]!, text: x.c[1]! })
    if (r.ok && (await told(x.c[2]!)).some((l) => l.includes(x.c[5]!))) back += 1
  }
  assert.equal(back, FORGOTTEN.length)
})
