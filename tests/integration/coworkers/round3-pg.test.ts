// Third round of engine rules with the real gate, runner and database: a no that holds, "I did it myself", reads side by
// side of which one needs a yes, one call for many, and looking through everything from before.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { say } from '../../../lib/coworkers/chat'
import { Desk } from '../../../lib/coworkers/desk'
import { Gate } from '../../../lib/coworkers/gate'
import { personTool } from '../../../lib/coworkers/tools-person'
import { defineAction, type ActionDef } from '../../../lib/coworkers/tools'
import { resultTools, storedResult } from '../../../lib/coworkers/tools-results'
import { freshDatabase, keys, skip, type TestDb } from './harness'
import { makeWorld, type Script, type WorldOptions } from './world'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const asha = { orgId: 'firm-a', userId: 'asha' }
type W = Awaited<ReturnType<typeof makeWorld>>
const world = (script: Script, o: WorldOptions = {}): Promise<W> => makeWorld(t, script, o)
const desk = (): Desk => new Desk({ db: t.db })
const MAIL = { to: 'ravi@client.example', text: 'The fee is 12 lakh.' }
const actions = (tool: string) => t.q<{ id: string; jobId: string; status: string; reason: string | null; requestKey: string; args: Record<string, unknown> }>(`SELECT * FROM "CoworkerAction" WHERE "tool" = $1 AND "jobId" IN (SELECT "id" FROM "CoworkerJob") ORDER BY "createdAt", "id"`, tool)
async function sayNo(w: W, words?: string, did = false): Promise<void> {
  for (const a of await w.waiting()) {
    w.s.clock.ms += 1000
    assert.equal((await w.approvals.reject(a.organizationId, 'asha', a.id, words, did)).ok, true)
    await w.main.wakeAfterAnswer(a.organizationId, a.id)
  }
  w.s.clock.ms += 1000
}

test('a no holds: the same is not asked again by the job or a helper, until the person writes', { skip }, async () => {
  const w = await world((h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? [['mail.send', MAIL]] : 'It was refused.'
    if (h.turn === 1 || h.turn === 2) return [['mail.send', MAIL]]
    if (h.turn === 3) return [['team.ask', { coworker: 'w04', task: 'send the mail to Ravi' }]]
    if (/send it after all/.test(h.last)) return [['mail.send', MAIL]]
    return 'Not sent.'
  })
  const { jobId } = await w.job()
  // What the person wrote before the card says nothing about the no.
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ('before-'||$1,'firm-a',$1,'person','Tell Ravi the fee',0,$2::timestamptz)`, jobId, new Date(w.s.clock.ms).toISOString())
  await w.drain()
  await sayNo(w)
  await w.drain()
  assert.equal((await w.waiting()).length, 0, 'no second card')
  assert.deepEqual((await actions('mail')).map((a) => [a.status, a.reason]), [['rejected', 'rejected'], ['refused', 'said-no'], ['refused', 'said-no']])
  assert.match(w.heard.find((h) => h.coworker === 'w03' && h.turn === 3)!.last, /already said no to exactly this/)
  assert.deepEqual(w.s.world.effects, [])
  assert.ok((await say(t.db, asha, jobId, 'OK, send it after all', new Date(w.s.clock.ms))).ok)
  await w.drain()
  assert.equal((await w.waiting()).length, 1, 'after a new message it may be asked again')
  await w.sayYes()
  await w.drain()
  assert.equal(w.s.world.effects.length, 1)
})

test('a no is about exactly that: other words are asked, and another job of the same person is not bound by it', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', MAIL]] : h.turn === 2 && h.goal !== 'other' ? [['mail.send', { ...MAIL, text: 'The fee is 11 lakh.' }]] : 'end'))
  await w.job()
  await w.drain()
  await sayNo(w)
  await w.drain()
  assert.equal((await w.waiting()).length, 1)
  await sayNo(w)
  await w.job('other')
  await w.drain()
  assert.equal((await w.waiting()).length, 1, 'the other job asks')
})

test('a no with words: once something was changed for it, the same may be asked again; before that, or after a plain no, not', { skip }, async () => {
  for (const [change, words] of [[true, 'First put the date in the file.'], [false, 'First put the date in the file.'], [true, undefined]] as const) {
    const w = await world((h) => (h.turn === 1 || h.turn === 3 ? [['mail.send', MAIL]] : h.turn === 2 ? [[change ? 'draft.make' : 'odd.look', {}]] : 'end'), {
      more: () => [{ id: 'draft', name: 'Draft', actions: { make: defineAction({ risk: 'D', args: z.object({}).strict(), summary: () => 'make', run: async () => ({ result: { ok: true }, label: 'public', outsideText: false }) }) } }],
    })
    await w.job()
    await w.drain()
    await sayNo(w, words)
    await w.drain()
    assert.equal((await w.waiting()).length, change && words ? 1 : 0)
  }
})

test('"I did it myself": nothing runs, the coworker hears it, the record keeps it, and the same is not done later', { skip }, async () => {
  const w = await world((h) => (h.turn <= 2 ? [['mail.send', MAIL]] : 'You sent it yourself.'))
  const { jobId, orgId } = await w.job()
  await w.drain()
  await sayNo(w, undefined, true)
  await w.drain()
  assert.match(w.heard[1]!.last, /The person did this themselves\. Do not do it again/)
  assert.deepEqual((await actions('mail')).map((a) => [a.status, a.reason]), [['rejected', 'done-by-person'], ['refused', 'done-by-person']])
  assert.deepEqual(w.s.world.effects, [])
  assert.equal((await w.row(jobId)).status, 'done')
  const events = (await w.s.records(orgId)).map((r) => r.event)
  assert.ok(events.includes('done-by-person'))
  assert.equal((await w.s.chain(orgId)).ok, true)
})

test('reads side by side and one goes to an address nobody gave: the job waits, and both results arrive after the yes', { skip }, async () => {
  for (const order of [0, 1]) {
    const two: Array<[string, unknown]> = [['web.open', { url: 'https://found.example/a' }], ['web.open', { url: 'https://elsewhere.example/b' }]]
    const w = await world((h) => (h.turn === 1 ? [['mail.read', { id: 'm1' }], ['web.search', { words: 'rates' }]] : h.turn === 2 ? (order ? [...two].reverse() : two) : 'Both are read.'))
    const { jobId } = await w.job()
    await w.drain()
    // The search words are asked about too, because the job has read a private mail.
    if ((await w.row(jobId)).status === 'waiting' && w.heard.at(-1)!.turn === 1) { await w.sayYes(); await w.drain() }
    assert.equal((await w.row(jobId)).status, 'waiting')
    assert.equal(w.heard.at(-1)!.turn, 2, 'the model waits as well')
    const open = await w.waiting()
    assert.ok(open.length >= 1)
    await w.sayYes()
    await w.drain()
    assert.equal((await w.row(jobId)).answer, 'Both are read.')
    assert.equal(w.s.world.effects.filter((e) => e.tool === 'web.open').length, 2)
    assert.equal(w.heard.find((h) => h.turn === 3)!.all.match(/"text":"page"/g)!.length, 2)
  }
})

const sheet = (id: string) => ({ text: `Sheet ${id}: the area is ${Number(id) * 100 + 50} sqm.` })
const sheets = () => [{ id: 'sheets', name: 'Sheets', actions: {
  list: defineAction({ risk: 'R', args: z.object({}).strict(), summary: () => 'list', run: async () => ({ result: { count: 9 }, label: 'work', outsideText: false, cover: { listed: Array.from({ length: 9 }, (_x, i) => ({ id: String(i + 1), name: `Sheet ${i + 1}` })) } }) }),
  read: defineAction({ risk: 'R', args: z.object({ id: z.string() }).strict(), summary: (a) => `Read sheet ${a.id}`, run: async (a) => ({ result: sheet(a.id), label: 'work', outsideText: true, cover: { opened: [{ id: a.id, name: `Sheet ${a.id}` }] } }) }),
} }]

test('one call for many with the real gate: every item has its own row, and a crash anywhere in the middle repeats none', { skip }, async () => {
  let cutShort = 0
  for (const dieAt of [0, 6, 9, 12, 15, 18, 22, 26, 30, 36]) {
    const ran: string[] = []
    const counted = () => {
      const [d] = sheets()
      const read = d!.actions.read as unknown as ActionDef<{ id: string }>
      return [{ ...d!, actions: { ...d!.actions, read: { ...read, run: async (a: { id: string }, x: never) => { ran.push(a.id); return read.run(a, x) } } } }] as never
    }
    const w = await world((h) => (h.turn === 1 ? [['sheets.list', {}]] : h.turn === 2 ? [['many.read', { tool: 'sheets__read', each: Array.from({ length: 9 }, (_x, i) => ({ id: String(i + 1) })) }]] : h.last.includes('Sheet 9: the area is 950') && h.last.includes('Sheet 1: the area is 150') ? 'All nine are read.' : 'lost'), { more: counted, leaseMs: 1000 })
    const { jobId, orgId } = await w.job('Read all sheets')
    if (dieAt > 0) {
      // The database of this runner stops answering for good, as if the power went.
      let left = dieAt
      const dying = { tx: <T,>(fn: Parameters<typeof t.db.tx<T>>[0]) => (left-- > 0 ? t.db.tx(fn) : Promise.reject(new Error('killed'))) }
      await w.runner('dying', new Gate({ db: dying as never, tools: w.registry, keys, now: () => w.s.clock.ms, stillHere: async () => true })).runOne()
      const half = (await actions('sheets')).filter((a) => a.jobId === jobId && a.args.id && a.status === 'done').length
      if (half > 0 && half < 9) cutShort++
      for (let i = 0; i < 8 && (await w.row(jobId)).status !== 'done'; i++) {
        w.s.clock.ms += 5 * 60_000
        await w.gate.sweep(orgId)
        await w.main.wakeLost(orgId)
        await w.drain()
      }
    } else await w.drain()
    assert.match((await w.row(jobId)).answer!, /^All nine are read\./, `stopped at ${dieAt}`)
    // A read that was cut off is set aside under another name, with its row kept.
    const all = (await actions('sheets')).filter((a) => a.jobId === jobId && a.args.id)
    const rows = all.filter((a) => !a.requestKey.includes('#'))
    assert.ok(all.filter((a) => a.requestKey.includes('#')).every((a) => a.status === 'failed' && a.reason === 'interrupted'))
    assert.equal(rows.length, 9, `stopped at ${dieAt}`)
    assert.equal(new Set(rows.map((r) => r.requestKey)).size, 9)
    assert.ok(rows.every((r) => /^t2c\d+$/.test(r.requestKey) && r.status === 'done'))
    // What was written down as done is never read again. Only the ones in the air when the power went may be read twice.
    const twice = ran.length - 9
    assert.ok(twice >= 0 && twice <= 4, `${twice} read twice, stopped at ${dieAt}`)
    if (dieAt === 0) assert.equal(twice, 0)
  }
  assert.ok(cutShort >= 2, 'some stops were really in the middle of the nine')
})

test('looking through everything from before: results, own words, the person’s words and what a helper read; never another job', { skip }, async () => {
  const found = (last: string) => last
  const looks: string[] = []
  const ask = (words: string): Array<[string, unknown]> => [['results.find', { words }]]
  const w = await world((h) => {
    if (h.goal === 'secret job') return h.turn === 1 ? [['sheets.read', { id: '7' }]] : 'The zebra crossing stands in job two.'
    if (h.coworker === 'w04') return h.turn === 1 ? [['sheets.read', { id: '4' }]] : 'It is 450.'
    if (h.turn > 4) looks.push(found(h.last))
    return [
      [['sheets.read', { id: '2' }]], [['team.ask', { coworker: 'w04', task: 'read sheet 4' }]], [['sheets.read', { id: '3' }]],
      ask('area is 250'), ask('area is 450'), ask('zebra crossing'), ask('100% teak'), ask('the marble floor'), ask('sheet_3'), 'end',
    ][h.turn - 1] as Array<[string, unknown]> | string | undefined ?? 'end'
  }, { more: () => [...sheets(), ...resultTools(t.db)] })
  await w.job('secret job')
  await w.drain()
  const { jobId } = await w.job('Use 100% teak and leave out the marble floor')
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ('m-r3','firm-a',$1,'person','Use 100% teak and leave out the marble floor',0,now())`, jobId)
  await w.drain()
  const end = await w.row(jobId)
  assert.equal(end.status, 'done', `${end.statusReason} ${w.heard.at(-1)!.last.slice(0, 500)}`)
  assert.match(looks[0]!, /area is 250[^]*step t1c0 \(sheets\.read\)/)
  assert.match(looks[1]!, /area is 450[^]*step t2h0:t1c0 \(sheets\.read\)/)
  assert.match(looks[2]!, /"found":0/, 'another job of the same person stays closed')
  assert.match(looks[3]!, /100% teak[^]*the person wrote/)
  assert.match(looks[4]!, /marble floor/)
  assert.match(looks[5]!, /"found":0/, '_ and % are plain signs, not "anything"')
})

test('what is found carries the label of the job, and what a helper read is reached only through its own result', { skip }, async () => {
  const w = await world((h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? [['sheets.read', { id: '4' }]] : 'It is 450.'
    if (h.turn === 1) return [['team.ask', { coworker: 'w04', task: 'read sheet 4' }], ['mail.read', { id: 'm1' }]]
    // A step that is no helper's result, though it names a job id.
    if (h.turn === 2) return [['results.read', { step: 't1c1:t1c0' }], ['results.read', { step: 't1h0:t1c0' }], ['results.find', { words: 'area' }]]
    return 'end'
  }, { more: () => [...sheets(), ...resultTools(t.db)] })
  const { jobId } = await w.job()
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'done', w.faults.join('\n'))
  const rows = await t.q<{ requestKey: string; status: string; reason: string | null; result: { text?: string; found?: number } }>(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'results' ORDER BY "requestKey"`, jobId)
  assert.ok(rows.some((r) => r.result?.text?.includes('area is 450')))
  assert.ok((await w.row(jobId)).label >= 2, 'the private mail set it, and nothing took it down')
})

test('the look-up itself: only a helper of this very job, only by its result, with the label of the job it stands in', { skip }, async () => {
  const w = await world(() => 'end')
  const mine = await w.job()
  const kid = await w.job()
  const stranger = await w.job()
  await t.q(`UPDATE "CoworkerJob" SET "parentJobId" = $2, "label" = 1 WHERE "id" = $1`, kid.jobId, mine.jobId)
  await t.q(`UPDATE "CoworkerJob" SET "label" = 2, "sawOutsideText" = true WHERE "id" = $1`, mine.jobId)
  const put = (jobId: string, key: string, tool: string, action: string, args: unknown, result: unknown) => t.q(
    `INSERT INTO "CoworkerAction" ("id","organizationId","jobId","requestKey","tool","action","risk","args","hash","summary","status","result","createdAt","finishedAt") VALUES ($1,'firm-a',$2,$3,$4,$5,'R',$6::jsonb,repeat('a',64),'x','done',$7::jsonb,now(),now())`,
    `${jobId}-${key}`, jobId, key, tool, action, JSON.stringify(args), JSON.stringify(result))
  await put(kid.jobId, 't1c0', 'sheets', 'read', {}, 'the roof is flat')
  await put(stranger.jobId, 't1c0', 'sheets', 'read', {}, 'the vault code is 4471')
  await put(mine.jobId, 't1h0', 'team', 'collect', { jobId: kid.jobId }, {})
  await put(mine.jobId, 't1h1', 'team', 'collect', { jobId: stranger.jobId }, {})
  await put(mine.jobId, 't1c2', 'sheets', 'read', { jobId: kid.jobId }, {})
  await put(mine.jobId, 't1c3', 'team', 'stop', { jobId: kid.jobId }, {})
  const see = (id: string) => t.db.tx((q) => storedResult(q, 'firm-a', mine.jobId, id))
  assert.equal((await see('t1h0:t1c0'))?.result, 'the roof is flat')
  for (const id of ['t1h1:t1c0', 't1c2:t1c0', 't1c3:t1c0', 't9h0:t1c0']) assert.equal(await see(id), null, id)
  assert.equal(await t.db.tx((q) => storedResult(q, 'firm-b', mine.jobId, 't1h0')), null, 'another firm sees nothing')
  const [tool] = resultTools(t.db)
  const ctx = { orgId: 'firm-a', userId: 'asha', projectId: 'p1', jobId: mine.jobId, idempotencyKey: 'x', signal: new AbortController().signal } as never
  const act = (action: string, args: unknown): ReturnType<ActionDef<never>['run']> => (tool!.actions[action] as unknown as ActionDef<unknown>).run(args, ctx)
  for (const [action, args] of [['read', { step: 't1h0' }], ['find', { step: 't1h0', words: 'xx' }], ['find', { words: 'roof is flat' }]] as const) {
    const got = await act(action, args)
    assert.deepEqual([got.label, got.outsideText], ['private', true], action)
  }
  const all = JSON.stringify((await act('find', { words: 'the' })).result)
  assert.ok(all.includes('roof is flat') && !all.includes('vault'), 'and the wide search has the same borders')
  // Signs that mean "anything" to a database are plain signs here: twenty newer lines must not hide the one that has them.
  for (let i = 0; i <= 20; i++) await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ($1,'firm-a',$2,'person',$3,0,now() + ($4::int * interval '1 second'))`, `sign-${mine.jobId}-${i}`, mine.jobId, i === 0 ? 'write it as %_% please' : `line number ${i} of the talk`, i)
  assert.match(JSON.stringify((await act('find', { words: '%_%' })).result), /write it as/)
})

test('a finding written beside a question or a card: the person reads it once in the talk, also after a restart', { skip }, async () => {
  const found = 'Both sheets are read. Sheet 1 has a wall of 230 mm and sheet 2 one of 200 mm.'
  const w = await makeWorld(t, (h) => (h.turn === 1 ? { text: found, calls: [['person.ask', { questions: [{ question: 'Which one shall I use?', choices: ['230 mm', '200 mm'] }] }]] } : 'end'), { more: () => [personTool()] })
  const { jobId } = await w.job()
  await w.drain()
  assert.equal((await w.row(jobId)).status, 'waiting')
  assert.equal((await w.waiting()).length, 1)
  const talk = () => t.q<{ role: string; text: string }>(`SELECT "role","text" FROM "CoworkerMessage" WHERE "jobId" = $1 ORDER BY "seq"`, jobId)
  assert.deepEqual((await talk()).filter((m) => m.role === 'coworker').map((m) => m.text), [found])
  // The same step runs again, as after a crash: the finding is not written a second time.
  await t.q(`UPDATE "CoworkerJob" SET "status" = 'queued' WHERE "id" = $1`, jobId)
  await w.drain()
  assert.equal((await talk()).filter((m) => m.text === found).length, 1)
})

test('figures in a mail that stand in nothing read are named on the card, and cannot be changed afterwards', { skip }, async () => {
  const body = 'Area 150 sqm, fee Rs 7,50,000, due 3 March 2027.'
  const w = await world((h) => {
    if (h.coworker === 'w04') return h.turn === 1 ? [['sheets.read', { id: '1' }]] : 'The area is 150 sqm. The fee may be 7,50,000.'
    return h.turn === 1 ? [['team.ask', { coworker: 'w04', task: 'read sheet 1; the fee is 7,50,000' }], ['note.make', {}]] : h.turn === 2 ? [['mail.send', { ...MAIL, text: body }]] : 'end'
  }, { more: () => [...sheets(), { id: 'note', name: 'Note', actions: { make: defineAction({ risk: 'D', args: z.object({}).strict(), summary: () => 'make', run: async () => ({ result: { text: 'Fee 7,50,000' }, label: 'public', outsideText: false }) }) } }] })
  const { jobId, orgId } = await w.job('Send Ravi the area. It is due on 3 March.')
  await w.drain()
  const [card] = (await desk().waiting(asha)).filter((c) => c.jobId === jobId)
  assert.deepEqual(card!.nowhere, ['7,50,000'], 'the area was read by the helper, the day is the person’s; the fee stands only in what the team itself wrote')
  await assert.rejects(t.q(`UPDATE "CoworkerAction" SET "nowhere" = '{}' WHERE "jobId" = $1 AND "tool" = 'mail'`, jobId), /cannot be changed/)
  // Nothing of another firm or another job counts as read.
  const other = await w.job('Send Ravi the area.')
  await w.drain()
  void orgId
  const [second] = (await desk().waiting(asha)).filter((c) => c.jobId === other.jobId)
  assert.deepEqual(second!.nowhere, ['7,50,000', '3 March 2027'])
})

test('a mail without figures, or with the person’s own, has nothing to say', { skip }, async () => {
  const w = await world((h) => (h.turn === 1 ? [['mail.send', { ...MAIL, text: h.goal.includes('12') ? 'The fee is 12 lakh.' : 'See you soon.' }]] : 'end'))
  const a = await w.job('Tell Ravi the fee is 12,00,000')
  const b = await w.job('Say hello to Ravi')
  await w.drain()
  for (const j of [a, b]) assert.deepEqual((await desk().waiting(asha)).find((c) => c.jobId === j.jobId)!.nowhere, [])
})
