// "Report a problem" (C1): without a tick nothing of the job's words goes. What goes is what was seen, to the letter, and it
// lies in a table for RIG. No mail.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { ALONG, Problems, type Along, type Sent } from '../../../lib/coworkers/problem'
import { adminWorld, asha, boss, must, ravi, why, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

const MARK = 'zebrasecret'

describe('a problem is told to RIG', { skip }, () => {
  let w: AdminWorld
  let p: Problems
  before(async () => { w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.clear(); p = new Problems({ db: w.db, now: w.now }) })
  const look = async (who: typeof asha, jobId: string, along: readonly Along[] = [], words = '') => { const r = await p.prepare(who, jobId, { along, words }); assert.ok(r); return r }

  test('without a tick: number, times, how it stands and kinds of faults. Not one word of the job, though every text holds one', async () => {
    const id = await w.fill(asha, MARK, { CoworkerAction: { id: 'bad', risk: 'C', hash: 'a'.repeat(64), status: 'failed', reason: `${MARK}: no`, undoes: null, sameAs: null, finishedAt: w.at(1) }, CoworkerModelCall: { modelId: 'qwen', status: 'failed', reason: MARK, reservedMicros: 5, costMicros: 5, finishedAt: w.at(1), createdAt: w.at(1) } })
    const { sent } = await look(asha, id)
    assert.doesNotMatch(JSON.stringify(sent), new RegExp(MARK, 'i'))
    assert.deepEqual(Object.keys(sent).sort(), ['asked', 'changed', 'coworkers', 'faults', 'job', 'status', 'steps', 'words'])
    assert.deepEqual([sent.job, sent.status, sent.words, sent.faults], [id, 'done', null, [{ what: 'A tool of your company', how: 'Did not happen.', n: 1 }, { what: 'The model', how: 'It gave no good answer.', n: 1 }]])
  })

  test('known faults are named in our words and counted', async () => {
    const id = await w.job(asha, 1)
    const step = (n: number, over: object) => w.put('CoworkerAction', { id: `s${n}`, organizationId: 'firm-a', jobId: id, tool: 'mail', action: 'send', risk: 'S', hash: 'a'.repeat(64), status: 'failed', reason: 'TimeoutError', requestKey: `k${n}`, undoes: null, sameAs: null, fit: 'fits', finishedAt: w.at(1), approvedBy: null, approvedAt: null, seniorUserId: null, expiresAt: null, ...over })
    await step(1, { reason: 'switched-off', status: 'refused' }); await step(2, { reason: 'switched-off', status: 'refused' }); await step(3, { status: 'done', reason: null })
    const { sent } = await look(asha, id)
    assert.equal(sent.steps, 3)
    assert.deepEqual(sent.faults.map((f) => [f.what, f.n]), [['Email', 2]])
    assert.match(sent.faults[0]!.how, /\w+ .*\.$/)
  })

  test('each tick adds only its own part', async () => {
    const id = await w.fill(asha, MARK)
    const plain = Object.keys((await look(asha, id)).sent)
    const adds: Record<Along, keyof Sent> = { question: 'question', answer: 'answer', steps: 'done', files: 'files', talk: 'talk' }
    for (const a of ALONG) assert.deepEqual(Object.keys((await look(asha, id, [a])).sent).filter((k) => !plain.includes(k)), [adds[a]], a)
    const all = (await look(asha, id, ALONG, '  It stood still. ')).sent
    assert.deepEqual([all.question, all.answer, all.files, all.talk, all.words], [MARK, MARK, [`${MARK}.txt`], [{ from: 'you', text: MARK }], 'It stood still.'])
  })

  test('only a job of one’s own: not a colleague’s, not another firm’s, not a helper’s part', async () => {
    const id = await w.job(asha, 1)
    const helper = await w.job(asha, 1, { parentJobId: id })
    for (const [who, job] of [[ravi, id], [boss, id], [zoya, id], [asha, helper], [asha, 'nothing']] as const) {
      assert.equal(await p.prepare(who, job, { along: [], words: '' }), null)
      assert.equal(why(await p.send(who, job, { along: [], words: '', hash: 'x' })), 'not-found')
    }
    assert.equal(await w.count('CoworkerProblem', 'firm-a'), 0)
  })

  test('what is kept is what was seen, to the letter; when the job went on, or a tick is added, it is not sent', async () => {
    const id = await w.job(asha, 1)
    const seen = await look(asha, id, ['question'], 'Look')
    assert.equal(why(await p.send(asha, id, { along: ['question', 'answer'], words: 'Look', hash: seen.hash })), 'content-changed')
    assert.equal(why(await p.send(asha, id, { along: ['question'], words: 'Look here', hash: seen.hash })), 'content-changed')
    await w.q(`UPDATE "CoworkerJob" SET "goal" = 'Something new' WHERE "id" = $1`, id)
    assert.equal(why(await p.send(asha, id, { along: ['question'], words: 'Look', hash: seen.hash })), 'content-changed')
    const again = await look(asha, id, ['question'], 'Look')
    must(await p.send(asha, id, { along: ['question'], words: 'Look', hash: again.hash }))
    assert.deepEqual((await w.q<{ sent: Sent; status: string }>(`SELECT "sent","status" FROM "CoworkerProblem"`)), [{ sent: JSON.parse(JSON.stringify(again.sent)) as Sent, status: 'new' }])
    const [line] = await w.q<{ summary: string }>(`SELECT "summary" FROM "CoworkerRecord" WHERE "event" = 'problem-sent'`)
    assert.equal(line!.summary, 'told RIG about a problem; along with it: what you asked')
    // A person has twenty a day, and the next day again.
    for (let i = 0; i < 19; i++) must(await p.send(asha, id, { along: ['question'], words: 'Look', hash: again.hash }))
    assert.equal(why(await p.send(asha, id, { along: ['question'], words: 'Look', hash: again.hash })), 'too-many-today')
    w.clock.ms += 86_400_001
    must(await p.send(asha, id, { along: ['question'], words: 'Look', hash: again.hash }))
  })

  test('RIG reads it, answers, and only the person who sent it hears that', async () => {
    const id = await w.job(asha, 1)
    const other = await w.job(zoya, 1)
    for (const [who, job] of [[asha, id], [zoya, other]] as const) must(await p.send(who, job, { along: [], words: 'Help', hash: (await look(who, job, [], 'Help')).hash }))
    const got = await p.forRig()
    assert.deepEqual(got.map((g) => [g.firm, g.sent.words, g.status]).sort(), [['Asha & Sons', 'Help', 'new'], ['Zoya Builders', 'Help', 'new']])
    assert.deepEqual((await p.mine(asha)).map((m) => [m.jobId, m.status, m.reply]), [[id, 'seen', null]])
    const mine = got.find((g) => g.jobId === id)!
    assert.equal(await p.answer(mine.id, { reply: ' It is put right. ', close: true }), true)
    assert.equal(await p.answer(mine.id, { reply: 'Again', close: true }), false, 'closed is closed')
    assert.deepEqual((await p.mine(asha, id)).map((m) => [m.status, m.reply]), [['closed', 'It is put right.']])
    assert.deepEqual((await p.mine(zoya)).map((m) => m.reply), [null]); assert.deepEqual(await p.mine(ravi), [])
    assert.deepEqual(await w.q(`SELECT "userId","title","body" FROM "Notification"`), [{ userId: 'asha', title: 'RIG answered your problem report', body: 'It is put right.' }])
  })
})
