// What the page shows of a job: cards by kind, the plan, the team, limits, what came back, and why nothing moves. On a real Postgres.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'

import { looksLike, oneOff, OTHER_LETTERS } from '../../../lib/coworkers/card-facts'
import { dropLimit, keepLimits, say } from '../../../lib/coworkers/chat'
import { Desk, type JobView } from '../../../lib/coworkers/desk'
import { doingNow } from '../../../lib/coworkers/desk-view'
import { planTool } from '../../../lib/coworkers/plan'
import { stepResult, withoutCodes } from '../../../lib/coworkers/step-result'
import { stopHelper } from '../../../lib/coworkers/team-view'
import { personTool } from '../../../lib/coworkers/tools-person'
import { whoseNote } from '../../../lib/coworkers/whose'
import { freshDatabase, setup, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const ASHA = { orgId: 'firm-a', userId: 'asha' }
const STRANGERS = [{ orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'asha' }]
const worlds: Array<Awaited<ReturnType<typeof makeWorld>>> = []
const world = async (script: Script, o: WorldOptions = {}) => { const w = await makeWorld(t, script, { more: () => [planTool(t.db), personTool()], ...o }); worlds.push(w); return w }
// A fault inside a run is tried again, so it would only show as a slow job.
afterEach(() => { for (const w of worlds.splice(0)) assert.deepEqual(w.faults, []) })
type W = Awaited<ReturnType<typeof world>>
const desk = (w: W): Desk => new Desk({ db: t.db, now: () => w.s.clock.ms })
const seen = async (w: W, id: string): Promise<JobView> => { const j = await desk(w).job(ASHA, id); assert.ok(j); return j }
/** Both were asked in the same moment, so either may stand first. */
const byCoworker = (v: JobView): JobView['team'] => [...v.team].sort((a, b) => a.coworkerId.localeCompare(b.coworkerId))
const PLAN = { steps: [{ what: 'Read the tender', check: 'the date is known' }, { what: 'Write to the client', who: 'w05' }], needsYes: ['the email'], why: null }

test('a card says what kind it is: a yes, a question, help with something, or the plan', { skip }, async () => {
  const q = { questions: [{ question: 'Which site?', choices: ['North', 'South'] }] }
  for (const [call, kind, still] of [
    [['mail.send', { to: 'c@example.com', text: 'x' }], 'yes', 'Waiting for your OK'], [['person.ask', q], 'question', 'Waiting for your answer'], [['person.help', { what: 'Sign in at the bank' }], 'help', 'Waiting for you'],
  ] as const) {
    const w = await world((h) => (h.turn === 1 ? [[call[0], call[1]]] : 'end'))
    const j = await w.job('do it')
    await w.drain()
    const v = await seen(w, j.jobId)
    assert.deepEqual([v.waiting.map((c) => c.kind), v.still?.kind, v.still?.text, v.needs, v.needsYes], [[kind], 'you', still, kind, 1])
    assert.equal(v.waiting[0]!.facts === null, kind !== 'yes', 'only a yes has warnings')
    assert.deepEqual((await desk(w).jobs(ASHA)).map((l) => [l.needs, l.needsYes]), [[kind, 1]])
    assert.deepEqual((await desk(w).waiting(ASHA)).map((c) => [c.kind, c.jobId]), [[kind, j.jobId]])
    for (const who of STRANGERS) assert.deepEqual([await desk(w).job(who, j.jobId), await desk(w).waiting(who)], [null, []])
  }
})

test('the plan: agreed to on a card, then with its ticks; how a coworker keeps order stays out of the steps', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['plan.set', PLAN]] : h.turn === 2 ? [['plan.tick', { step: 1, state: 'done', note: 'due on Friday' }]] : h.turn === 3 ? [['odd.look', {}]] : 'end'))
  const j = await w.job('write to the client')
  await t.q(`UPDATE "CoworkerJob" SET "planFirst" = 'asked' WHERE "id" = $1`, j.jobId)
  await w.drain()
  const asked = await seen(w, j.jobId)
  assert.deepEqual([asked.waiting.map((c) => c.kind), asked.plan, asked.still?.text], [['plan'], null, 'Waiting for you to agree to the plan'])
  await w.sayYes(); await w.drain()
  const v = await seen(w, j.jobId)
  assert.deepEqual(v.plan?.steps.map((s) => [s.what, s.state, s.note ?? null]), [['Read the tender', 'done', 'due on Friday'], ['Write to the client', 'open', null]])
  assert.ok(v.planAt)
  assert.deepEqual(v.steps.map((s) => s.tool), ['odd'], 'only the real step')
  assert.equal(v.still, null, 'it has ended')
})

test('an answer is shown in the talk with its question, once, also when a helper asked; a wrong or late card changes nothing', { skip }, async () => {
  const ask: [string, unknown] = ['person.ask', { questions: [{ question: 'Which site?', choices: ['North', 'South'] }, { question: 'By when?' }] }]
  const w = await world((h) => (h.coworker === 'w04' ? (h.turn === 1 ? [ask] : 'helper end') : h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'look at the site' }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  assert.deepEqual([card!.kind, card!.task, card!.jobId], ['question', 'look at the site', j.jobId], 'a helper’s card belongs to the job of the person')
  const answer = (id: string, hash: string, who = ASHA) => w.approvals.answer(who.orgId, who.userId, id, ['North', '2 May'], hash)
  assert.deepEqual(await answer(card!.id, 'another'), { ok: false, why: 'content-changed' })
  for (const who of STRANGERS) assert.equal((await answer(card!.id, card!.hash, who)).ok, false)
  assert.deepEqual((await Promise.all([answer(card!.id, card!.hash), answer(card!.id, card!.hash)])).map((r) => r.ok).sort(), [false, true], 'twice at once: once')
  await w.main.wakeAfterAnswer('firm-a', card!.id); await w.drain()
  const v = await seen(w, j.jobId)
  assert.deepEqual(v.messages.map((m) => [m.role, m.text, m.by?.id ?? null]), [['coworker', '1. Which site?\n2. By when?', 'w04'], ['person', '1. North\n2. 2 May', null], ['coworker', 'end', null]])
  assert.equal(v.team[0]!.steps.some((s) => s.tool === 'person'), false, 'and not a second time as a step')
})

test('a no carries the person’s words and belongs to the card that was shown', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'fee 12 lakh' }]] : 'end'))
  const j = await w.job('write to c@example.com')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  assert.deepEqual(await w.approvals.reject('firm-a', 'asha', card!.id, 'No, because the fee is 10', false, 'another'), { ok: false, why: 'content-changed' })
  assert.equal((await w.approvals.reject('firm-a', 'asha', card!.id, 'No, because the fee is 10', false, card!.hash)).ok, true)
  assert.deepEqual(await w.approvals.reject('firm-a', 'asha', card!.id, 'again', false, card!.hash), { ok: false, why: 'already-answered' })
  await w.main.wakeAfterAnswer('firm-a', card!.id); await w.drain()
  const v = await seen(w, j.jobId)
  assert.deepEqual(v.steps.map((s) => [s.status, s.words]), [['rejected', 'No, because the fee is 10']])
  assert.equal(w.s.world.effects.length, 0)
})

test('words written beside a step reach the person: once, never the thinking, never a second look, and not when the answer says the same', { skip }, async () => {
  const w = await world((h) => (h.turn <= 5 ? [['odd.look', {}]] : 'The fee is 12 lakh. It is due on Friday.'))
  const j = await w.job('is the fee 12 lakh?')
  await w.drain()
  const put = (key: string, text: string) => t.q(`UPDATE "CoworkerModelCall" SET "answer" = jsonb_set("answer", '{text}', to_jsonb($3::text)) WHERE "jobId" = $1 AND "requestKey" = $2`, j.jobId, key, text)
  await put('t1', '<think>the person is rich</think>I will look at the tender first.')
  await put('t2', 'The fee is 12 lakh.')
  await put('t3', 'The site has 3 gates and the north one is closed.')
  await put('t4', 'The site has 3 gates  and the north one is closed.')
  await t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","createdAt","finishedAt","answer") VALUES
    ($2,'firm-a',$1,'asha','look:1','h','qwen','done',0,now(),now(),'{"text":"a second look","toolCalls":[{"name":"x"}],"finish":"stop"}'), ($3,'firm-a',$1,'asha','t5b','h','qwen','done',0,now(),now(),'{"text":"Asked once more, 2 gates.","toolCalls":[{"name":"odd__look"}],"finish":"tool-calls"}')`, j.jobId, randomUUID(), randomUUID())
  await put('t5', 'The first try, 9 gates.')
  const said = (await seen(w, j.jobId)).messages.filter((m) => m.role === 'coworker').map((m) => [m.text, m.beside])
  assert.deepEqual(said.sort(), [['I will look at the tender first.', true], ['The site has 3 gates and the north one is closed.', false], ['Asked once more, 2 gates.', false], ['The fee is 12 lakh. It is due on Friday.', false]].sort())
})

test('what the card warns of: someone new, where the address came from, and one letter off', { skip }, async () => {
  await t.q(`DELETE FROM "User"`)
  await t.q(`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "email" text`)
  await t.q(`INSERT INTO "User" ("id","organizationId","name","isActive","email") VALUES ('meera','firm-a','Meera',true,'Meera@Studio.example'),('spy','firm-b','Spy',true,'spy@other.example')`)
  const facts = async (goal: string, to: string, first: Array<[string, unknown]> = []): Promise<NonNullable<JobView['waiting'][0]['facts']>> => {
    const w = await world((h) => (h.turn === 1 && first.length > 0 ? first : [['mail.send', { to, text: 'hello' }]]))
    const j = await w.job(goal)
    await w.drain()
    return (await seen(w, j.jobId)).waiting[0]!.facts!
  }
  const one = async (...a: Parameters<typeof facts>) => { const [r] = (await facts(...a)).to; return [r!.isNew, r!.from, r!.like] }
  assert.deepEqual(await one('write to c@example.com please', 'c@example.com'), [true, 'person', null])
  assert.deepEqual(await one('write to abc@example.com', 'c@example.com'), [true, 'nobody', null], 'part of another address is not that address')
  assert.deepEqual(await one('write to Meera', 'meera@studio.example'), [false, 'colleague', null])
  assert.deepEqual(await one('write to Meera', 'meera@studi0.example'), [true, 'nobody', 'studio.example'])
  assert.deepEqual(await one('write to Spy', 'spy@other.example'), [true, 'nobody', null], 'another firm’s people are not known here')
  assert.deepEqual(await one('write to client@gmial.com', 'client@gmial.com'), [true, 'person', 'gmail.com'], 'also when the person typed it wrong themselves')
  // Sent once: from then on it is someone they know, for this person only.
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'known@client.example', text: 'x' }]] : 'end'))
  const j = await w.job('x')
  await w.drain(); await w.sayYes()
  const card = { id: randomUUID(), jobId: j.jobId, rootId: j.jobId, risk: 'S', tool: 'mail', args: { to: 'known@client.example', cc: ['knovn@client.example'] }, createdAt: new Date(w.s.clock.ms), jobUserId: 'asha' }
  const { factsFor } = await import('../../../lib/coworkers/card-facts')
  const again = (who: typeof ASHA, jobUserId: string) => t.db.tx((q) => factsFor(q, who, { ...card, id: randomUUID(), jobUserId }, []))
  assert.deepEqual((await again(ASHA, 'asha')).to.map((r) => [r.address, r.isNew, r.like]), [['known@client.example', false, null], ['knovn@client.example', true, 'known@client.example']])
  assert.equal((await again({ orgId: 'firm-a', userId: 'ravi' }, 'ravi')).to[0]!.isNew, true)
})

test('where an address came from is read from what the coworker saw, and a secret in the text is pointed out', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job()
  const step = (tool: string, args: unknown, result: unknown, outside: boolean) => t.q(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","args","hash","summary","risk","status","result","outside","createdAt","finishedAt") VALUES ($1,'firm-a',$2,$1,$3,'read',$4::jsonb,repeat('a',64),'s','R','done',$5::jsonb,$6::boolean,$7::timestamptz,$7::timestamptz)`,
    randomUUID(), j.jobId, tool, JSON.stringify(args), JSON.stringify(result), outside, new Date(s.clock.ms++).toISOString())
  await step('web', { address: 'https://www.tender.example/page' }, { text: 'Write to Office@Page.example now' }, true)
  await step('contacts', { words: 'Rao' }, { people: [{ email: 'rao@contact.example' }] }, false)
  await step('mail', { message: 'm1' }, { text: 'or to rao@contact.example and boss@mail.example' }, true)
  const { factsFor } = await import('../../../lib/coworkers/card-facts')
  const card = { id: randomUUID(), jobId: j.jobId, rootId: j.jobId, risk: 'S', tool: 'mail', fit: 'no' as const, args: { to: ['office@page.example', 'rao@contact.example', 'boss@mail.example', 'x@nobody.example'], text: 'The password is Mango42' }, createdAt: new Date(s.clock.ms), jobUserId: 'asha' }
  const f = await t.db.tx((q) => factsFor(q, ASHA, card, []))
  assert.deepEqual(f.to.map((r) => [r.address, r.from, r.fromWhat]), [['office@page.example', 'page', 'tender.example'], ['rao@contact.example', 'contacts', null], ['boss@mail.example', 'mail', 'an email'], ['x@nobody.example', 'nobody', null]])
  assert.deepEqual([f.asked, f.after, f.secret], ['no', 'an email', true], 'the last thing read from outside')
  const plain = await t.db.tx((q) => factsFor(q, ASHA, { ...card, id: randomUUID(), fit: 'fits' as const, args: { to: 'x@nobody.example', text: 'See you on Friday' } }, []))
  assert.deepEqual([plain.after, plain.secret], [null, false])
})

test('one letter off: added, left out, changed or swapped; plain names and short ones are left alone', () => {
  for (const [a, b] of [['gmail', 'gmial'], ['gmail', 'gmaill'], ['gmail', 'gmal'], ['gmail', 'gmoil']] as const) assert.equal(oneOff(a, b) && oneOff(b, a), true, b)
  for (const [a, b] of [['gmail', 'gmail'], ['gmail', 'hmoil'], ['gmail', 'gm'], ['', 'ab']] as const) assert.equal(oneOff(a, b), false, b)
  assert.equal(looksLike('a@gmail.com', []), null)
  assert.equal(looksLike('ravi@firm.example', ['rani@firm.example']), null, 'four letters: too short to tell')
  assert.equal(looksLike('sureshk@firm.example', ['suresh@firm.example']), 'suresh@firm.example')
  assert.equal(looksLike('sureshk@firm.example', ['suresh@firm.example', 'sureshk@firm.example']), null, 'both were written to before')
  assert.equal(looksLike('a@gmаil.com', []), OTHER_LETTERS)
  assert.equal(looksLike('a@xn--gmil-6na.com', []), OTHER_LETTERS)
})

test('a limit is taken back once, by its owner, and the coworkers hear it; when they cannot be told, it stays', { skip }, async () => {
  const w = await world(() => 'end')
  const j = await w.job('at most 5,000')
  await t.db.tx((q) => keepLimits(q, 'firm-a', j.jobId, ['at most 5,000', 'not before Friday'], new Date(w.s.clock.ms)))
  const [l, other] = (await seen(w, j.jobId)).limits
  const now = new Date(w.s.clock.ms)
  for (const who of STRANGERS) assert.equal((await dropLimit(t.db, who, j.jobId, l!.id, now)).ok, false)
  assert.deepEqual((await Promise.all([1, 2].map(() => dropLimit(t.db, ASHA, j.jobId, l!.id, now)))).map((r) => r.ok).sort(), [false, true])
  const v = await seen(w, j.jobId)
  assert.deepEqual([v.limits.map((x) => x.quote), v.messages.map((m) => m.text)], [['not before Friday'], ['You no longer have to keep to this: "at most 5,000"']])
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","createdAt") SELECT 'full' || i, 'firm-a', $1, 'person', 'x', now() FROM generate_series(1, 300) i`, j.jobId)
  assert.equal((await dropLimit(t.db, ASHA, j.jobId, other!.id, now)).ok, false)
  assert.deepEqual((await seen(w, j.jobId)).limits.map((x) => x.quote), ['not before Friday'], 'still there')
})

test('the team: who works on what, what each one asked and gave back; one can be stopped while the others go on', { skip }, async () => {
  const w = await world((h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'sent'
    if (h.coworker === 'w05') return h.turn === 1 ? [['odd.look', {}]] : 'The area is worked out.'
    return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'write to the client\n\n(Written on Wednesday 23 December 2026, 16:22 (Indian time).)' }], ['team.ask', { coworker: 'w05', task: `work out the area${whoseNote('Asha')}` }]] : `end ${/You stopped it|stopped/i.test(h.all)}`
  })
  const j = await w.job('do it')
  await w.drain()
  const v = await seen(w, j.jobId)
  assert.deepEqual(byCoworker(v).map((h) => [h.coworkerId, h.parentId === j.jobId, h.task, h.state, h.open, h.answer, h.steps.length]), [['w04', true, 'write to the client', 'you', true, null, 0], ['w05', true, 'work out the area', 'done', false, 'The area is worked out.', 1]])
  assert.deepEqual([v.steps, v.still?.text], [[], 'Waiting for your OK'], 'the work of helpers stands with the helpers')
  const [a, b] = byCoworker(v)
  for (const who of STRANGERS) assert.equal(await stopHelper(t.db, who, j.jobId, a!.id), false)
  assert.equal(await stopHelper(t.db, ASHA, j.jobId, b!.id), false, 'it has finished')
  assert.equal(await stopHelper(t.db, ASHA, j.jobId, j.jobId), false, 'the job itself is stopped another way')
  const other = await w.job('another job')
  assert.equal(await stopHelper(t.db, ASHA, other.jobId, a!.id), false, 'not a helper of that job')
  assert.deepEqual((await Promise.all([1, 2].map(() => stopHelper(t.db, ASHA, j.jobId, a!.id, new Date(w.s.clock.ms))))).sort(), [false, true])
  assert.equal((await desk(w).waiting(ASHA)).length, 0, 'its open card goes with it')
  await w.drain()
  const end = await seen(w, j.jobId)
  assert.deepEqual([end.status, end.answer, byCoworker(end)[0]!.state, byCoworker(end)[0]!.line], ['done', 'end true', 'stopped', 'Stopped by you'], 'the one that leads hears it and ends the job')
  assert.equal((await w.s.chain('firm-a')).ok, true)
})

test('one line says why nothing moves: the line, the model, a helper, a colleague, a time', { skip }, async () => {
  const w = await world(() => 'end')
  const j = await w.job('mine')
  const now = w.s.clock.ms
  const set = (more: string) => t.q(`UPDATE "CoworkerJob" SET ${more} WHERE "id" = $1`, j.jobId)
  const still = async (): Promise<[string, string, string | null]> => { const s = (await seen(w, j.jobId)).still!; return [s.kind, s.text, s.at?.toISOString() ?? null] }
  assert.deepEqual(await still(), ['line', 'Starting', null])
  for (const [orgId, userId] of [['secret-firm', 'x'], ['firm-a', 'ravi']] as const) await w.s.job({ orgId, userId, status: 'queued' })
  await t.q(`UPDATE "CoworkerJob" SET "createdAt" = "createdAt" - interval '1 hour' WHERE "id" <> $1`, j.jobId)
  assert.deepEqual(await still(), ['line', 'Waiting for its turn, 2 before it', null], 'only a number of the others')
  const at = new Date(now + 60_000).toISOString()
  await set(`"notBefore" = '${at}', "statusReason" = 'waiting-for-model'`)
  assert.deepEqual(await still(), ['away', 'The model is away, trying again', at])
  await set(`"statusReason" = NULL`)
  assert.deepEqual(await still(), ['later', 'Goes on', at])
  await set(`"status" = 'working', "notBefore" = NULL`)
  assert.deepEqual(await still(), ['thinking', 'Thinking', null])
  await t.q(`INSERT INTO "CoworkerModelCall" ("id","organizationId","jobId","userId","requestKey","requestHash","modelId","status","reservedMicros","createdAt") SELECT 'c' || n, o, CASE WHEN o = 'firm-a' THEN $1 ELSE (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = 'secret-firm') END, 'u', 't1', 'h', 'qwen', 'running', 0, $2::timestamptz FROM (VALUES (1,'firm-a'),(2,'secret-firm')) v(n,o)`, j.jobId, new Date(now).toISOString())
  assert.deepEqual(await still(), ['thinking', 'Thinking. The model also has 1 other to answer', null])
  assert.doesNotMatch(JSON.stringify(await seen(w, j.jobId)), /secret-firm/)
})

test('a card for a senior: the asker sees whom it waits for, the senior sees the card and not the job', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'x' }]] : 'end'))
  await t.q(`INSERT INTO "User" ("id","organizationId","name","isActive") VALUES ('boss','firm-a','Kavya',true) ON CONFLICT DO NOTHING`)
  const j = await w.job('do it')
  await w.drain()
  await t.q(`UPDATE "CoworkerAction" SET "seniorUserId" = 'boss' WHERE "jobId" = $1`, j.jobId)
  const v = await seen(w, j.jobId)
  assert.deepEqual([v.still?.text, v.needsYes, v.needs, v.stand, v.line, v.waiting.length], ['Waiting for Kavya to say yes', 0, null, 'working', 'Waits for a colleague', 0])
  assert.deepEqual((await desk(w).jobs(ASHA)).map((l) => [l.needsYes, l.stand, l.line]), [[0, 'working', 'Waits for a colleague']])
  await t.q(`INSERT INTO "User" ("id","organizationId","name","isActive") VALUES ('asha','firm-a','Asha R',true) ON CONFLICT DO NOTHING`)
  const [c] = await desk(w).waiting({ orgId: 'firm-a', userId: 'boss' })
  assert.deepEqual([c!.kind, c!.colleague], ['yes', 'Asha R'])
})

test('what a running step does, in our own words; a file is shown by its name, a page by its site', () => {
  const fileName = (id: string) => (id === 'f1' ? 'Tender.pdf' : null)
  for (const [tool, action, args, line] of [
    ['web', 'search', { words: 'steel price' }, 'Searching the web for “steel price”'], ['web', 'read', { address: 'https://www.site.example/a?key=1' }, 'Reading site.example'], ['files', 'read', { file: 'f1' }, 'Reading Tender.pdf'],
    ['files', 'read', { file: 'gone' }, 'Reading a file'], ['projects', 'read', { project: 'p1' }, 'Looking in project Shanti'], ['mail', 'send', { to: 'x' }, 'Sending the email'], ['never', 'heard', null, 'Working'], ['web', 'read', { address: 'nonsense' }, 'Reading a page'],
  ] as const) assert.equal(doingNow({ tool, action, args }, { project: 'Shanti', fileName }), line)
})

test('what came back: the start of it, for the owner only, with passwords, codes and keys taken out', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.read', { id: 'm1' }]] : 'end'))
  const j = await w.job('read it')
  await w.drain()
  const [step] = (await seen(w, j.jobId)).steps
  assert.equal(step!.hasResult, true)
  const r = await stepResult(t.db, ASHA, step!.id)
  assert.match(r!.text, /fee is 12 lakh/)
  assert.deepEqual([r!.more, r!.hidden], [false, false])
  for (const who of STRANGERS) assert.equal(await stepResult(t.db, who, step!.id), null)
  assert.equal(await stepResult(t.db, ASHA, 'nothing'), null)
  await t.q(`ALTER TABLE "CoworkerAction" DISABLE TRIGGER USER`)
  await t.q(`UPDATE "CoworkerAction" SET "result" = to_jsonb($2::text) WHERE "id" = $1`, step!.id, `${'क'.repeat(1990)} password: Mango42! ${'x'.repeat(9000)}`)
  await t.q(`ALTER TABLE "CoworkerAction" ENABLE TRIGGER USER`)
  const long = (await stepResult(t.db, ASHA, step!.id))!
  assert.deepEqual([long.text.length <= 2000, long.more, long.hidden, /Mango/.test(long.text)], [true, true, true, false])
})

test('codes are hidden, ordinary words are not', () => {
  for (const [text, gone] of [['Your OTP is 482913', '482913'], ['पासवर्ड है Aam@123', 'Aam@123'], ['"password": "tree#99"', 'tree#99'], [`key ${['sk', 'live1234567890abcdef'].join('-')}`, 'live1234567890'], ['-----BEGIN KEY-----\nabc\n-----END KEY-----', 'abc'], ['api_key=abc123def', 'abc123def']] as const) assert.doesNotMatch(withoutCodes(text), new RegExp(gone.replace(/[@#]/g, '.')), text)
  for (const text of ['The password is on the desk', 'PAN ABCDE1234F, fee 12,00,000', 'pin code 500034', 'The token of thanks']) assert.equal(withoutCodes(text), text)
})

test('writing again wakes the job; what was asked but not answered stays in the talk', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['person.ask', { questions: [{ question: 'Which site?' }] }]] : 'end'))
  const j = await w.job('do it')
  await w.drain()
  assert.equal((await say(t.db, ASHA, j.jobId, 'forget it', new Date(w.s.clock.ms++))).ok, true)
  await w.drain()
  assert.deepEqual((await seen(w, j.jobId)).messages.map((m) => m.text), ['Which site?', 'forget it', 'end'])
})

test('a no to a card that ran out of time says so, and does not claim that somebody answered it', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { to: 'c@example.com', text: 'fee 12 lakh' }]] : 'end'))
  const j = await w.job('write to c@example.com')
  await w.drain()
  const [card] = (await seen(w, j.jobId)).waiting
  await t.q(`UPDATE "CoworkerAction" SET "status" = 'expired' WHERE "id" = $1`, card!.id)
  assert.deepEqual(await w.approvals.reject('firm-a', 'asha', card!.id, undefined, false, card!.hash), { ok: false, why: 'expired' })
})
