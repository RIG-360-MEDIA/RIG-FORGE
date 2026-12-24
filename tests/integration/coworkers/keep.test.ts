// How long things are kept (S13): each kind has its time, only what is over it goes, in bites, for one firm, and "keep this"
// stops it. The chain of the record can still be checked afterwards.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'

import { say } from '../../../lib/coworkers/chat'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import { download, jobFiles, openFile } from '../../../lib/coworkers/files'
import { chainOf } from '../../../lib/coworkers/job-report'
import { Keep, KEEP, type KeepTimes } from '../../../lib/coworkers/keep'
import { Keeper } from '../../../lib/coworkers/keep-run'
import { firmChain, shortenRecord } from '../../../lib/coworkers/record-cut'
import { appendRecord, type RecordRow } from '../../../lib/coworkers/record'
import { dropTalk } from '../../../lib/coworkers/take-away'
import { adminWorld, asha, boss, must, omar, ravi, why, zoya, type AdminWorld } from './admin-world'
import { skip } from './harness'

describe('how long things are kept', { skip }, () => {
  let w: AdminWorld
  let keep: Keep
  let keeper: Keeper
  before(async () => { w = await adminWorld(); keep = new Keep({ db: w.db, now: w.now }); keeper = new Keeper({ db: w.db, now: w.now }) })
  after(async () => { await w?.close() })
  beforeEach(async () => { for (const x of ['CoworkerJob', 'CoworkerCommand', 'CoworkerKeep', 'CoworkerHold', 'CoworkerGone', 'Notification', 'CoworkerKeepRun', 'CoworkerPage']) await w.q(`DELETE FROM "${x}"`) })

  const times = async (t: Partial<KeepTimes>, who = boss): Promise<void> => {
    const all = { ...KEEP, ...t }
    must(await keep.set(who, all, must(await keep.preview(who, all)).go))
  }
  const ids = async (orgId = 'firm-a'): Promise<string[]> => (await w.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 ORDER BY "id"`, orgId)).map((r) => r.id)
  const last = async (orgId: string, event: string): Promise<RecordRow | undefined> => (await w.q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = $1 AND "event" = $2 ORDER BY "seq" DESC LIMIT 1`, orgId, event))[0]
  const lines = async (orgId: string, event: string): Promise<number> => w.count('CoworkerRecord', orgId, `"event" = '${event}'`)

  test('without a choice talks stay, and only an admin can choose, within limits', async () => {
    const old = await w.job(asha, 3000)
    await keeper.firm('firm-a')
    assert.deepEqual(await ids(), [old])
    assert.deepEqual((await keep.show(asha)).times, KEEP)
    assert.equal((await keep.show(asha)).admin, false)
    assert.equal(why(await keep.preview(asha, KEEP)), 'not-allowed')
    assert.equal(why(await keep.set(asha, KEEP, { talks: 9, steps: 9, pictures: 9, files: 9, lines: 9 })), 'not-allowed')
    for (const bad of [{ talkDays: 29 }, { stepDays: 6 }, { recordDays: 364 }, { recordDays: 4000 }, { pictureDays: 0 }, { fileDays: 1.5 }, { stepDays: null as never }]) assert.equal(why(await keep.preview(boss, { ...KEEP, ...bad })), 'out-of-range', JSON.stringify(bad))
  })

  test('a talk over its time goes with its helpers and everything that hangs on it; others stay', async () => {
    const old = await w.fill(asha, 'OLDWORD', { CoworkerJob: { updatedAt: w.at(100), createdAt: w.at(100) } })
    const helper = await w.job(asha, 100, { parentJobId: old })
    const look = await w.put('CoworkerLookOver', { organizationId: 'firm-a', userId: 'asha', jobId: old, status: 'done', target: 'x1', doneAt: null })
    const reading = await w.job(asha, 100, { checkId: look.id })
    await w.q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo") VALUES ('n1','firm-a','asha','TASK_DONE','t','OLDWORD','/dashboard/coworkers?job=${old}'), ('n2','firm-a','asha','TASK_DONE','t','other','/dashboard/tasks')`)
    const young = await w.job(asha, 80)
    const other = await w.job(omar, 100)
    await times({ talkDays: 90 })
    const n = await keeper.firm('firm-a')
    assert.equal(n.talks, 1, 'the talk is one, whatever helped in it')
    assert.deepEqual(await ids(), [young])
    assert.deepEqual(await ids('firm-b'), [other], 'another firm has its own times')
    for (const table of ['CoworkerAction', 'CoworkerMessage', 'CoworkerModelCall', 'CoworkerFile', 'CoworkerCommand', 'CoworkerOpened', 'CoworkerJobSetup', 'CoworkerLookOver', 'CoworkerReport', 'CoworkerLimit', 'CoworkerRefused', 'CoworkerKnownValue']) assert.equal(await w.count(table, 'firm-a', table === 'CoworkerOpened' ? `"actionId" = 'act-${old}'` : `"jobId" IN ('${old}','${helper}','${reading}')`), 0, table)
    assert.deepEqual((await w.q<{ id: string }>(`SELECT "id" FROM "Notification"`)).map((x) => x.id), ['n2'], 'the bell held the first words of the job')
    assert.equal(await w.count('CoworkerNote', 'firm-a'), 1, 'what coworkers know is not part of a talk')
    assert.match((await last('firm-a', 'cleaned-up'))!.summary, /^over their time and deleted: 1 talks, the steps of 0 talks, 0 pictures, 0 files, 0 old lines/)
    assert.equal(await lines('firm-b', 'cleaned-up'), 0)
    // Again: nothing to do, and nothing written.
    const before = await lines('firm-a', 'cleaned-up')
    assert.equal((await keeper.firm('firm-a')).talks, 0)
    assert.equal(await lines('firm-a', 'cleaned-up'), before)
  })

  test('what is still at work, waits for a yes or is being done is never taken, however old', async () => {
    const open = await Promise.all(['queued', 'planning', 'working', 'waiting', 'paused', 'unsure'].map((status) => w.job(asha, 500, { status })))
    const card = await w.job(asha, 500)
    await w.put('CoworkerAction', { organizationId: 'firm-a', jobId: card, risk: 'C', hash: 'b'.repeat(64), status: 'waiting', expiresAt: w.at(-1), undoes: 'something', fit: null, sameAs: null })
    const lead = await w.job(asha, 500)
    await w.job(asha, 1, { parentJobId: lead, status: 'working' })
    const sent = await w.job(asha, 500)
    await w.put('CoworkerCommand', { organizationId: 'firm-a', userId: 'asha', jobId: sent, status: 'sent', hasEffect: true, expiresAt: w.at(-1) })
    await times({ talkDays: 30, stepDays: 7 })
    const n = await keeper.firm('firm-a')
    assert.deepEqual([n.talks, n.steps], [0, 0])
    for (const id of [...open, card, lead, sent]) assert.ok((await ids()).includes(id))
  })

  test('steps go before the talk: question, answer, words and costs stay, and the job can never go on', async () => {
    const id = await w.fill(asha, 'STEPWORD', { CoworkerJob: { updatedAt: w.at(200), createdAt: w.at(200) } })
    await keeper.firm('firm-a')
    const [j] = await w.q<{ goal: string; answer: string; remembered: string | null; stepsGoneAt: Date | null; updatedAt: Date }>(`SELECT * FROM "CoworkerJob" WHERE "id" = $1`, id)
    assert.deepEqual([j!.goal, j!.answer, j!.remembered], ['STEPWORD', 'STEPWORD', null])
    assert.ok(j!.stepsGoneAt)
    assert.equal(j!.updatedAt.getTime(), w.at(200).getTime(), 'it does not become young by being cleaned')
    for (const table of ['CoworkerAction', 'CoworkerCommand', 'CoworkerRefused', 'CoworkerKnownValue', 'CoworkerJobSetup', 'CoworkerReport']) assert.equal(await w.count(table, 'firm-a', `"jobId" = '${id}'`), 0, table)
    const [call] = await w.q<{ answer: unknown; costMicros: bigint }>(`SELECT * FROM "CoworkerModelCall" WHERE "jobId" = $1`, id)
    assert.deepEqual([call!.answer, Number(call!.costMicros)], [null, 5], 'what it cost is still known')
    assert.equal(await w.count('CoworkerMessage', 'firm-a', `"jobId" = '${id}'`), 1)
    assert.equal(why(await say(w.db, asha, id, 'Do it again', new Date(w.now()))), 'steps-gone')
    await assert.rejects(w.q(`UPDATE "CoworkerJob" SET "status" = 'queued' WHERE "id" = $1`, id), /cannot go on/)
    await assert.rejects(w.q(`UPDATE "CoworkerJob" SET "stepsGoneAt" = NULL WHERE "id" = $1`, id), /do not come back/)
    assert.equal((await keeper.firm('firm-a')).steps, 0, 'once is enough')
  })

  test('a job at 179 days keeps its steps, and one that was said something to yesterday too', async () => {
    const id = await w.fill(asha, 'YOUNG', { CoworkerJob: { updatedAt: w.at(179.9), createdAt: w.at(900) } })
    await keeper.firm('firm-a')
    assert.equal(await w.count('CoworkerAction', 'firm-a', `"jobId" = '${id}'`), 1)
  })

  test('screen pictures go after a day, files only when the firm set a time; the talk still names them', async () => {
    const id = await w.job(asha, 40)
    const file = (o: Record<string, unknown>) => w.put('CoworkerFile', { organizationId: 'firm-a', userId: 'asha', jobId: id, messageId: null, actionId: null, text: 'words', createdAt: w.at(40), size: 3, goneAt: null, ...o })
    const [shot, given, made] = [await file({ source: 'computer', type: 'png', name: 'shot.png', no: 1 }), await file({ source: 'person', type: 'png', name: 'site photo.png', no: 2 }), await file({ source: 'coworker', type: 'docx', name: 'पत्र.docx', no: 3 })]
    const fresh = await file({ source: 'computer', type: 'png', name: 'now.png', no: 4, createdAt: w.at(0.5) })
    assert.equal((await keeper.firm('firm-a')).pictures, 1)
    const gone = async (): Promise<string[]> => (await w.db.tx((q) => jobFiles(q, 'firm-a', id))).filter((f) => f.gone).map((f) => f.name)
    assert.deepEqual(await gone(), ['shot.png'])
    await times({ fileDays: 30 })
    assert.equal((await keeper.firm('firm-a')).files, 2)
    assert.deepEqual(await gone(), ['shot.png', 'site photo.png', 'पत्र.docx'])
    assert.equal(await w.db.tx((q) => download(q, asha, String(made.id))), null)
    assert.equal(await w.db.tx((q) => openFile(q, 'firm-a', id, String(given.id))), null, 'a coworker never sends an emptied file')
    assert.deepEqual(await w.q(`SELECT "text", octet_length("bytes") AS n FROM "CoworkerFile" WHERE "id" = $1`, String(shot.id)), [{ text: null, n: 0 }])
    assert.ok(await w.db.tx((q) => openFile(q, 'firm-a', id, String(fresh.id))))
  })

  test('pictures and files of a job that is kept on purpose stay, and go once it is let go', async () => {
    const [kept, other] = [await w.job(asha, 40), await w.job(asha, 40)]
    for (const jobId of [kept, other]) for (const source of ['computer', 'person']) await w.put('CoworkerFile', { organizationId: 'firm-a', userId: 'asha', jobId, messageId: null, actionId: null, source, type: 'png', text: 'words', createdAt: w.at(40), size: 3, no: null, goneAt: null })
    await times({ fileDays: 30 })
    const h = must(await keep.hold(asha, { scope: 'job', target: kept, why: 'Court case' }))
    await keeper.firm('firm-a')
    const left = (jobId: string): Promise<number> => w.count('CoworkerFile', 'firm-a', `"jobId" = '${jobId}' AND "goneAt" IS NULL AND octet_length("bytes") > 0`)
    assert.deepEqual([await left(kept), await left(other)], [2, 0])
    must(await keep.release(asha, h.id))
    await keeper.firm('firm-a')
    assert.equal(await left(kept), 0)
  })

  test('"keep this": one job, one person or the whole firm is left alone until the hold ends', async () => {
    const [a, b, c] = [await w.job(asha, 100), await w.job(asha, 100), await w.job(ravi, 100)]
    const helper = await w.job(asha, 100, { parentJobId: b })
    await times({ talkDays: 30, stepDays: 30 })
    const job = must(await keep.hold(asha, { scope: 'job', target: a, why: 'Court case' }))
    must(await keep.hold(boss, { scope: 'job', target: helper, why: 'a helper counts for its talk' }))
    assert.equal(why(await keep.hold(asha, { scope: 'person', target: 'asha', why: '' })), 'not-allowed')
    assert.equal(why(await keep.hold(asha, { scope: 'job', target: c, why: '' })), 'not-found', 'not the job of a colleague')
    assert.equal(why(await keep.hold(boss, { scope: 'job', target: await w.job(omar, 1), why: '' })), 'not-found', 'not of another firm')
    await keeper.firm('firm-a')
    assert.deepEqual(await ids(), [a, b, helper].sort())
    assert.equal(why(await dropTalk(w.db, asha, a)), 'on-hold')
    assert.equal(why(await keep.release(ravi, job.id)), 'not-found')
    must(await keep.release(asha, job.id))
    await keeper.firm('firm-a')
    assert.deepEqual(await ids(), [b, helper].sort())
    // A person, and then everybody.
    await w.q(`DELETE FROM "CoworkerHold"`)
    const all = [await w.job(ravi, 100), await w.job(asha, 100)]
    const p = must(await keep.hold(boss, { scope: 'person', target: 'ravi', why: '' }))
    assert.equal(why(await keep.release(asha, p.id)), 'not-found')
    await keeper.firm('firm-a')
    assert.deepEqual(await ids(), [all[0]])
    must(await keep.release(boss, p.id))
    must(await keep.hold(boss, { scope: 'firm', target: 'anything', why: '' }))
    await keeper.firm('firm-a')
    assert.deepEqual(await ids(), [all[0]])
  })

  test('an admin on top of the person: then the person alone cannot let it go', async () => {
    const a = await w.job(asha, 100)
    const h = must(await keep.hold(asha, { scope: 'job', target: a, why: 'mine' }))
    assert.equal(must(await keep.hold(boss, { scope: 'job', target: a, why: 'court' })).id, h.id)
    assert.equal(why(await keep.release(asha, h.id)), 'not-found')
    assert.deepEqual((await keep.show(boss)).holds.map((x) => [x.name, x.why, x.by]), [[`Job ${a.slice(0, 8)}`, 'court', 'Boss']])
    must(await keep.release(boss, h.id))
  })

  test('an admin who read a smaller number is asked again', async () => {
    await w.job(asha, 100)
    const t = { ...KEEP, talkDays: 30 }
    const { go } = must(await keep.preview(boss, t))
    assert.equal(go.talks, 1)
    await w.job(asha, 100)
    assert.equal(why(await keep.set(boss, t, go)), 'content-changed')
    assert.deepEqual((await keep.show(boss)).times, KEEP, 'nothing was set')
  })

  test('cut off in the middle, the next round goes on and the one line counts both', async () => {
    for (let i = 0; i < 5; i++) await w.job(asha, 100 + i)
    await times({ talkDays: 30, stepDays: 3650 })
    const lines0 = await lines('firm-a', 'cleaned-up')
    let left = 4
    const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('the line is down'))) }
    await assert.rejects(new Keeper({ db: breaks, now: w.now }).firm('firm-a'), /down/)
    const now = (await ids()).length
    assert.ok(now > 0 && now < 5, `some are gone: ${now}`)
    assert.equal(await lines('firm-a', 'cleaned-up'), lines0)
    assert.equal((await keeper.firm('firm-a')).talks, 5)
    assert.equal(await lines('firm-a', 'cleaned-up'), lines0 + 1)
  })

  test('one round takes a part of a big firm, and one firm that fails does not hold up the others', async () => {
    for (let i = 0; i < 5; i++) { await w.job(asha, 100 + i); await w.job(omar, 100 + i) }
    await times({ talkDays: 30 }); await times({ talkDays: 30 }, zoya)
    assert.equal((await new Keeper({ db: w.db, now: w.now, most: 2 }).firm('firm-a')).talks, 2)
    const failed: unknown[] = []
    await w.q(`CREATE OR REPLACE FUNCTION no_a() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD."organizationId" = 'firm-a' THEN RAISE EXCEPTION 'no'; END IF; RETURN OLD; END $$`)
    await w.q(`CREATE TRIGGER no_a BEFORE DELETE ON "CoworkerJob" FOR EACH ROW EXECUTE FUNCTION no_a()`)
    await keeper.allFirms((e) => { failed.push(e) })
    await w.q(`DROP TRIGGER no_a ON "CoworkerJob"`)
    assert.equal(failed.length, 1)
    assert.deepEqual([(await ids('firm-a')).length, (await ids('firm-b')).length], [3, 0])
  })

  test('a person deletes a talk of their own; not one at work, not a colleague\'s, not twice', async () => {
    const [mine, busy, his] = [await w.fill(asha, 'MINE'), await w.job(asha, 1, { status: 'working' }), await w.job(ravi, 1)]
    assert.equal(why(await dropTalk(w.db, asha, his)), 'not-found')
    assert.equal(why(await dropTalk(w.db, zoya, mine)), 'not-found')
    assert.equal(why(await dropTalk(w.db, asha, busy)), 'still-open')
    must(await dropTalk(w.db, asha, mine))
    assert.equal(why(await dropTalk(w.db, asha, mine)), 'not-found')
    assert.deepEqual(await ids(), [busy, his].sort())
    assert.equal((await last('firm-a', 'talk-deleted'))!.jobId, mine)
  })

  describe('the record', () => {
    const cut = (daysAgo: number, bite = 2) => shortenRecord(w.db, 'rec', w.at(daysAgo), new Date(w.now()), { bite })
    const seqs = async (): Promise<number[]> => (await w.q<{ seq: bigint }>(`SELECT "seq" FROM "CoworkerRecord" WHERE "organizationId" = 'rec' ORDER BY "seq"`)).map((r) => Number(r.seq))

    test('old lines go, and every line that is left can still be checked', async () => {
      await w.lines('rec', 5, 1200); await w.lines('rec', 4, 10)
      const anchor = (await w.q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = 'rec' AND "seq" = 7`))[0]!
      assert.equal(await cut(1095), 5)
      assert.deepEqual(await seqs(), [6, 7, 8, 9, 10])
      assert.deepEqual(await firmChain(w.db, 'rec').then((c) => c.ok && c.rows), 5)
      assert.equal((await chainOf(w.db, 'rec')).ok, true, 'the report of a job says so too')
      const [ten] = await w.q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = 'rec' AND "seq" = 10`)
      assert.deepEqual([ten!.event, ten!.summary], ['record-shortened', 'lines 1 to 5 were older than the firm keeps them'])
      assert.equal((await firmChain(w.db, 'rec', { seq: 7, hash: anchor.hash })).ok, true)
      assert.deepEqual(await firmChain(w.db, 'rec', { seq: 7, hash: 'f'.repeat(64) }), { ok: false, brokenAt: 7, why: 'anchor' })
      assert.deepEqual(await firmChain(w.db, 'rec', { seq: 99, hash: 'f'.repeat(64) }), { ok: false, brokenAt: 11, why: 'anchor' }, 'its end was cut off')
      assert.equal((await firmChain(w.db, 'rec', { seq: 2, hash: 'f'.repeat(64) })).ok, true, 'older than what is kept')
      // New lines go on from there.
      await w.lines('rec', 2, 0)
      assert.equal((await firmChain(w.db, 'rec')).ok, true)
    })

    test('not every hour a new line about it, and a week later it goes on', async () => {
      const n = (await seqs()).length
      assert.equal(await cut(5), 0)
      assert.equal((await seqs()).length, n)
      w.clock.ms += 8 * 86_400_000
      assert.ok((await cut(12)) > 0)
      assert.equal((await firmChain(w.db, 'rec')).ok, true)
    })

    test('the database refuses every other deletion or change', async () => {
      for (const s of [`DELETE FROM "CoworkerRecord" WHERE "organizationId" = 'rec' AND "seq" = (SELECT max("seq") FROM "CoworkerRecord" WHERE "organizationId" = 'rec')`, `DELETE FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a'`, `UPDATE "CoworkerRecord" SET "summary" = 'x' WHERE "organizationId" = 'rec'`, `TRUNCATE "CoworkerRecord"`]) await assert.rejects(w.q(s), /append-only/, s)
      await assert.rejects(w.q(`UPDATE "CoworkerRecordStart" SET "seq" = "seq" + 1 WHERE "organizationId" = 'rec'`), /only be shortened with a line/)
      await assert.rejects(w.q(`UPDATE "CoworkerRecordStart" SET "seq" = 1 WHERE "organizationId" = 'rec'`), /never starts earlier/)
      await assert.rejects(w.q(`INSERT INTO "CoworkerRecordStart" ("organizationId","seq","hash","at") SELECT 'firm-a', "seq", "hash", now() FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a' ORDER BY "seq" LIMIT 1`), /only be shortened with a line/)
      await assert.rejects(w.q(`DELETE FROM "CoworkerRecordStart" WHERE "organizationId" = 'rec'`), /not forgotten/)
    })

    test('the first line of a held job, and all after it, stay; so does the newest line', async () => {
      const id = await w.job(asha, 2000)
      const add = (event: string, jobId: string | null, days: number) => w.db.tx((q) => appendRecord(q, { orgId: 'hold-firm', event, jobId, actorId: 'boss', summary: 'x' }, w.at(days)))
      await add('a', null, 2000); await add('b', null, 1999); await add('c', id, 1998); await add('d', null, 1997)
      await w.put('CoworkerHold', { organizationId: 'hold-firm', scope: 'job', target: id, endedAt: null, byUserId: 'boss' })
      assert.equal(await shortenRecord(w.db, 'hold-firm', w.at(1095), new Date(w.now())), 2)
      await w.q(`UPDATE "CoworkerHold" SET "endedAt" = now() WHERE "organizationId" = 'hold-firm'`)
      w.clock.ms += 8 * 86_400_000
      assert.equal(await shortenRecord(w.db, 'hold-firm', w.at(1095), new Date(w.now())), 2)
      assert.equal((await firmChain(w.db, 'hold-firm')).ok, true)
      await add('only', null, 0)
      assert.equal(await shortenRecord(w.db, 'one-line', w.at(-5), new Date(w.now())), 0, 'an empty record')
    })

    test('cut off in the middle of the bites it goes on, and is right all the time', async () => {
      await w.db.tx(async (q) => { for (let i = 0; i < 9; i++) await appendRecord(q, { orgId: 'cut', event: 'x', actorId: 'boss', summary: 'x' }, w.at(1200)) })
      let left = 3
      const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('down'))) }
      await assert.rejects(shortenRecord(breaks, 'cut', w.at(1095), new Date(w.now()), { bite: 2 }), /down/)
      assert.equal((await firmChain(w.db, 'cut')).ok, true)
      assert.equal(await shortenRecord(w.db, 'cut', w.at(1095), new Date(w.now()), { bite: 2 }), 4)
      assert.equal(await w.count('CoworkerRecord', 'cut'), 2)
    })
  })

  test('the list of what is gone holds random names and no words', async () => {
    const id = await w.fill(asha, 'SECRETWORD', { CoworkerJob: { updatedAt: w.at(100), createdAt: w.at(100) } })
    await w.q(`DELETE FROM "CoworkerGone"`)
    await times({ talkDays: 30 })
    await keeper.firm('firm-a')
    const rows = await w.q<{ kind: string; ref: string }>(`SELECT "kind","ref" FROM "CoworkerGone" ORDER BY "no"`)
    assert.deepEqual(rows, [{ kind: 'job', ref: id }], 'one line for the talk, not one for each file in it')
  })
})
