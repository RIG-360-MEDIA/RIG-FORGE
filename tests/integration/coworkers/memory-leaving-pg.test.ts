// Memory beside the clean-up, people who leave and an older copy that was put back: what was forgotten stays forgotten, what
// was only tidied up takes nothing with it, what is kept on purpose waits, and nothing is learned from someone who left.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { rememberKnown } from '../../../lib/coworkers/gate'
import { memoryCare } from '../../../lib/coworkers/memory-care'
import { FORGOT, forgetById } from '../../../lib/coworkers/memory-forget'
import { wipeJobs, wipeWhatEnded } from '../../../lib/coworkers/memory-wipe'
import { Notes } from '../../../lib/coworkers/notes'
import { applyAgain } from '../../../lib/coworkers/restore-again'
import { presentTables } from '../../../lib/coworkers/tables'
import { takeSteps } from '../../../lib/coworkers/take-away'
import { typedWords } from '../../../lib/coworkers/typed-words'
import { adminWorld, asha, must, ravi, type AdminWorld } from './admin-world'
import { skip } from './harness'
import { wholeWorker } from './whole-worker'

const SAID = 'I am allergic to Zorvex paint. The wall is dry.'
/** A talk the worker would learn from: the person asked for something for good. */
const LASTING = 'I am always allergic to Zorvex paint. The wall is dry.'
const TALK = { modelId: 'qwen', remembered: null, goalParts: null, mailStartId: null, quiet: false, label: 0 }

describe('memory, keeping and leaving', { skip }, () => {
  let w: AdminWorld
  before(async () => { w = await adminWorld() })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.q(`DELETE FROM "CoworkerJob" WHERE "parentJobId" IS NOT NULL`); await w.clear() })

  const notes = (): Notes => new Notes({ db: w.db, now: w.now })
  const write = async (who: typeof asha, text: string): Promise<string> => {
    must(await notes().write(who, { scope: 'me', projectId: null, topic: 'Paint allergy', text }))
    w.clock.ms += 1
    return (await notes().list(who)).find((n) => n.topic === 'Paint allergy')!.id
  }
  const goal = async (id: string): Promise<string> => (await w.q<{ goal: string }>(`SELECT "goal" FROM "CoworkerJob" WHERE "id" = $1`, id))[0]!.goal
  const gone = async (): Promise<string[]> => (await w.q<{ ref: string }>(`SELECT "ref" FROM "CoworkerGone" WHERE "kind" = 'note' ORDER BY "no"`)).map((r) => r.ref)
  const again = (ref: string) => w.db.tx((q) => applyAgain(q, { org: 'firm-a', kind: 'note', ref, at: '2026-12-23 04:00:00' }, { now: new Date(w.now()), forget: forgetById }))
  const leaves = (userId: string) => w.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","userId","byUserId","status","askedAt") VALUES ($1,'firm-a','person',$1,'boss','doing',$2::timestamptz)`, userId, new Date(w.now()).toISOString())

  test('an old version that was tidied up is no forgetting: after a restore the note of today and the talks stay', async () => {
    const job = await w.job(asha, 40, { goal: SAID })
    const old = await write(asha, 'Allergic to Zorvex paint')
    const today = await write(asha, 'Allergic to Zorvex paint and to dust')
    assert.notEqual(old, today)
    assert.equal(await again(old), 'done')
    assert.equal(await again(old), 'nothing')
    assert.deepEqual((await notes().list(asha)).map((n) => n.id), [today])
    await wipeJobs(w.db, w.now)
    assert.equal(await goal(job), SAID)
    assert.equal(await w.count('CoworkerForgotten', 'firm-a'), 0)
  })

  test('what a person had forgotten is written down for a restore, every version, before the notes go; done again it reaches the talks too', async () => {
    const old = await write(asha, 'Allergic to Zorvex paint')
    const today = await write(asha, 'Allergic to Zorvex paint and to dust')
    assert.equal(await notes().remove(asha, today), true)
    const lines = await gone()
    assert.deepEqual([...lines.slice(0, 2)].sort(), [FORGOT + old, FORGOT + today].sort())
    assert.deepEqual([...lines.slice(2)].sort(), [old, today].sort())
    // As in an older copy: the note and the talk are there again, and nobody knows of the forgetting.
    await w.q(`DELETE FROM "CoworkerForgotten"`)
    const job = await w.job(asha, 40, { goal: SAID })
    const back = await write(asha, 'Allergic to Zorvex paint')
    assert.equal(await again(FORGOT + back), 'done')
    assert.equal(await again(FORGOT + back), 'nothing')
    await wipeJobs(w.db, w.now)
    assert.equal(await goal(job), '[forgotten] The wall is dry.')
    assert.deepEqual(await notes().list(asha), [])
  })

  test('another firm cannot have it forgotten', async () => {
    const id = await write(asha, 'Allergic to Zorvex paint')
    await w.db.tx((q) => forgetById(q, 'firm-b', id, new Date(w.now())))
    assert.equal((await notes().list(asha)).length, 1)
  })

  test('someone leaves: the worker forgets each of their notes with its copies, and writes and learns nothing new from their talks', async () => {
    const [his, hers] = [await w.job(ravi, 1, { goal: LASTING, ...TALK }), await w.job(asha, 1, { goal: LASTING, ...TALK })]
    await w.put('CoworkerMessage', { organizationId: 'firm-a', jobId: his, role: 'person', text: 'Go on', extra: 'Remind ravi of his doctor', news: null, parts: null, drops: null, aloud: null })
    await write(ravi, 'Allergic to Zorvex paint')
    const asked: string[] = []
    const care = memoryCare({ db: w.db, now: w.now, notes: notes(), ask: async (s) => { asked.push(s.userId); return { ok: false, why: 'model-failed' } as never } })
    await leaves('ravi')
    const { crew, errors } = wholeWorker(w.db, () => { throw new Error('no model is asked') })
    const run = crew.run()
    const until = Date.now() + 40_000
    while (Date.now() < until && (await w.q(`SELECT 1 AS x FROM "CoworkerLeaving" WHERE "status" = 'done'`)).length === 0) await new Promise((r) => setTimeout(r, 200))
    crew.stop()
    await run
    assert.deepEqual(errors, [])
    assert.deepEqual(await w.q(`SELECT "status","stuck" FROM "CoworkerLeaving"`), [{ status: 'done', stuck: null }])
    assert.equal(await w.count('CoworkerForgotten', 'firm-a', `"userId" = 'ravi'`), 1)
    for (let i = 0; i < 3; i++) await care()
    assert.equal(await goal(his), '[forgotten] The wall is dry.')
    assert.equal(await goal(hers), LASTING)
    assert.equal((await w.q<{ extra: string | null }>(`SELECT "extra" FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person'`, his))[0]!.extra, null)
    assert.deepEqual((await w.q<{ jobId: string }>(`SELECT "jobId" FROM "CoworkerJobCard"`)).map((r) => r.jobId), [hers])
    assert.equal(await w.count('CoworkerNote', 'firm-a', `"userId" = 'ravi'`), 0)
    assert.equal(asked.includes('ravi'), false)
    assert.equal(asked.includes('asha'), true, 'the others are still learned from')
  })

  test('a leaving firm is not learned from either', async () => {
    await w.job(asha, 1, { goal: LASTING, ...TALK })
    await w.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt") VALUES ('f','firm-a','firm','boss','exporting',$1::timestamptz)`, new Date(w.now()).toISOString())
    const asked: string[] = []
    const care = memoryCare({ db: w.db, now: w.now, notes: notes(), ask: async (s) => { asked.push(s.userId); return { ok: false, why: 'model-failed' } as never } })
    await care()
    assert.deepEqual([asked, await w.count('CoworkerJobCard', 'firm-a')], [[], 0])
    await w.q(`UPDATE "CoworkerLeaving" SET "status" = 'called-off'`)
    await care()
    assert.deepEqual([asked, await w.count('CoworkerJobCard', 'firm-a')], [['asha'], 1])
  })

  test('a talk that is kept on purpose is wiped when that ends, with its helpers; the others at once', async () => {
    const [kept, other] = [await w.job(asha, 3, { goal: SAID }), await w.job(asha, 3, { goal: SAID })]
    const helper = await w.job(asha, 3, { goal: SAID, parentJobId: kept })
    const id = await write(asha, 'Allergic to Zorvex paint')
    await w.put('CoworkerHold', { organizationId: 'firm-a', scope: 'job', target: kept, why: 'Court', byUserId: 'boss', byAdmin: true, endedAt: null, endedBy: null })
    const places = (await notes().places(asha, id))!
    assert.deepEqual([places.talks, places.held], [2, 1])
    assert.equal(await notes().remove(asha, id), true)
    await wipeJobs(w.db, w.now)
    assert.deepEqual([await goal(kept), await goal(helper), await goal(other)], [SAID, SAID, '[forgotten] The wall is dry.'])
    await w.q(`UPDATE "CoworkerHold" SET "endedAt" = now()`)
    await wipeJobs(w.db, w.now)
    assert.deepEqual([await goal(kept), await goal(helper)], ['[forgotten] The wall is dry.', '[forgotten] The wall is dry.'])
  })

  test('a person or a firm that is kept on purpose: nobody deletes a note, and what was forgotten before waits', async () => {
    for (const [scope, target] of [['person', 'asha'], ['firm', 'firm-a']] as const) {
      await w.clear()
      const job = await w.job(asha, 3, { goal: SAID })
      const id = await write(asha, 'Allergic to Zorvex paint')
      await w.put('CoworkerMate', { id: `own-${scope}`, organizationId: 'firm-a', userId: 'asha', instructions: SAID, removedAt: w.at(1) })
      await w.put('CoworkerHold', { organizationId: 'firm-a', scope, target, why: 'Court', byUserId: 'boss', byAdmin: true, endedAt: null, endedBy: null })
      const says = async (): Promise<string> => (await w.q<{ instructions: string }>(`SELECT "instructions" FROM "CoworkerMate"`))[0]!.instructions
      assert.deepEqual([await notes().forget(asha, id), (await notes().list(asha)).length], [{ ok: false, why: 'on-hold' }, 1], scope)
      // Forgotten before that, as it is read again from the safe copy after a restore: the words stay as long as the hold.
      await w.db.tx((q) => forgetById(q, 'firm-a', id, new Date(w.now())))
      await wipeJobs(w.db, w.now); await wipeWhatEnded(w.db, w.now)
      assert.deepEqual([(await notes().list(asha)).length, await says(), await goal(job)], [0, SAID, SAID], scope)
      await w.q(`UPDATE "CoworkerHold" SET "endedAt" = now()`)
      await wipeJobs(w.db, w.now); await wipeWhatEnded(w.db, w.now)
      assert.deepEqual([await says(), await goal(job)], ['[forgotten] The wall is dry.', '[forgotten] The wall is dry.'], scope)
    }
  })

  test('the sums of typed words go with the words, also those a helper got; a talk that only was told the note keeps its own', async () => {
    const top = await w.job(asha, 3, { goal: SAID })
    const helper = await w.job(asha, 3, { goal: 'Sweep the hall', parentJobId: top })
    const told = await w.job(asha, 3, { goal: 'Paint the hall', remembered: 'Allergic to Zorvex paint' })
    for (const [id, text] of [[top, SAID], [helper, SAID], [told, 'Paint the hall']] as const) await w.db.tx((q) => rememberKnown(q, 'firm-a', id, typedWords(text)))
    const known = async (id: string): Promise<number> => (await w.q(`SELECT 1 AS x FROM "CoworkerKnownValue" WHERE "jobId" = $1`, id)).length
    assert.deepEqual([(await known(top)) > 3, (await known(helper)) > 3, await known(told)], [true, true, 2])
    assert.equal(await notes().remove(asha, await write(asha, 'Allergic to Zorvex paint')), true)
    await wipeJobs(w.db, w.now)
    assert.equal((await w.q<{ r: string }>(`SELECT "remembered" AS r FROM "CoworkerJob" WHERE "id" = $1`, told))[0]!.r.includes('Zorvex'), false)
    assert.deepEqual([await known(top), await known(helper), await known(told)], [0, 0, 2])
  })

  test('when the steps of a talk are over their time, what it was told later goes with what it was told at the start', async () => {
    const job = await w.job(asha, 100, { remembered: 'one' })
    await w.put('CoworkerMessage', { organizationId: 'firm-a', jobId: job, role: 'person', text: 'Go on', extra: 'two', news: null, parts: null, drops: null, aloud: null })
    assert.equal(await w.db.tx(async (q) => takeSteps(q, 'firm-a', job, new Date(w.now()), { tables: await presentTables(q) })), true)
    assert.deepEqual(await w.q(`SELECT m."text", m."extra", j."remembered" FROM "CoworkerMessage" m JOIN "CoworkerJob" j ON j."id" = m."jobId" WHERE m."jobId" = $1`, job), [{ text: 'Go on', extra: null, remembered: null }])
  })
})
