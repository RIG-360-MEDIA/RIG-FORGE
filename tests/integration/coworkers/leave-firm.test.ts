// A firm leaves (S13): everything stops, its things become files, and after a second yes with its name typed everything is
// deleted for good, also after a crash. Another firm is the same afterwards, to the letter.
import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import JSZip from 'jszip'

import { Approvals } from '../../../lib/coworkers/approvals'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import { FirmPacker, LISTS, listed, safeName } from '../../../lib/coworkers/firm-files'
import { FirmDeleter, leftOf } from '../../../lib/coworkers/firm-gone'
import { confirmationText, FirmLeaves, firmGoing, type FirmLeaveView } from '../../../lib/coworkers/firm-leaves'
import { Keep } from '../../../lib/coworkers/keep'
import type { Person } from '../../../lib/coworkers/passkeys'
import { checkChain, type RecordRow } from '../../../lib/coworkers/record'
import { TABLES } from '../../../lib/coworkers/tables'
import { adminWorld, asha, boss, must, omar, P, ravi, why, zoya, type AdminWorld } from './admin-world'
import { fakeVerify, skip } from './harness'

test('every list in the files has a name and says what it holds; names of files are safe', () => {
  assert.deepEqual(listed().filter((n) => !(n in LISTS)), [])
  assert.deepEqual(Object.keys(LISTS).filter((n) => !listed().includes(n)), [])
  assert.deepEqual(['../../etc/pass', 'a/b\\c:d', '...', 'पत्र.docx', 'x'.repeat(200), 'con\u202egnp.exe'].map(safeName), ['etc pass', 'a b c d', 'without a name', 'पत्र.docx', 'x'.repeat(80), 'con gnp.exe'])
})

describe('a firm leaves', { skip }, () => {
  let w: AdminWorld
  let firm: FirmLeaves
  let approvals: Approvals
  let packer: FirmPacker
  let deleter: FirmDeleter
  before(async () => {
    w = await adminWorld()
    approvals = new Approvals({ db: w.db, now: w.now, verifyAssertion: fakeVerify })
    firm = new FirmLeaves({ db: w.db, approvals, now: w.now }); packer = new FirmPacker({ db: w.db, now: w.now }); deleter = new FirmDeleter({ db: w.db, now: w.now })
  })
  after(async () => { await w?.close() })
  beforeEach(async () => { await w.clear(); await w.q(`UPDATE "User" SET "role" = 'ADMIN' WHERE "id" = 'boss'`) })

  const check = async (who: Person, shown: { id: string; hash: string }) => { const s = await approvals.beginStepUp(who.orgId, who.userId, [shown]); return { stepUpId: s.stepUpId, assertion: `signed:${who.userId}:${s.challenge}` } }
  const view = async (who = boss): Promise<FirmLeaveView> => { const v = await firm.show(who); assert.ok(v); return v }
  const begin = async (who = boss) => firm.begin(who, await check(who, (await view(who)).begin))
  const pack = async (p = packer): Promise<number> => { let n = 0; while (await p.runOne()) assert.ok(++n < 200); return n }
  const files = async (who = boss): Promise<Map<string, Buffer>> => {
    const out = new Map<string, Buffer>()
    for (const p of (await view(who)).parts) {
      const got = await firm.part(who, p.no)
      assert.ok(got); assert.match(got.name, /^coworkers-2026-12-\d\d-\d{3}\.zip$/)
      for (const f of Object.values((await JSZip.loadAsync(got.bytes)).files)) if (!f.dir) { assert.ok(!out.has(f.name), `${f.name} is in two parts`); out.set(f.name, await f.async('nodebuffer')) }
    }
    return out
  }
  const confirm = async (o: Partial<{ name: string; hash: string; withoutFiles: boolean }> = {}, who = boss) => {
    const v = await view(who)
    return firm.confirm(who, { name: 'Asha & Sons', hash: v.delete?.hash ?? '', withoutFiles: false, check: await check(who, v.delete ?? { id: 'x', hash: 'x' }), ...o })
  }
  const all = async (orgId: string): Promise<Record<string, string[]>> => {
    const out: Record<string, string[]> = {}
    for (const name of Object.keys(await w.counts(orgId))) out[name] = (await w.q<{ r: string }>(`SELECT to_jsonb(x)::text AS r FROM "${name}" x WHERE "organizationId" = $1 ORDER BY 1`, orgId)).map((r) => r.r)
    return out
  }
  const jobWithFile = async (who: Person, o: { goal: string; name: string; bytes: string; days?: number }): Promise<string> => {
    const id = await w.job(who, o.days ?? 3, { goal: o.goal, title: null, answer: `Answer to ${o.goal}` })
    await w.put('CoworkerFile', { organizationId: who.orgId, userId: who.userId, jobId: id, messageId: null, actionId: null, source: 'coworker', type: 'txt', name: o.name, bytes: Buffer.from(o.bytes), size: o.bytes.length, no: 1, goneAt: null })
    return id
  }

  test('only an admin sees it; only with a device check it begins; where there is a head, only the head', async () => {
    assert.equal(await firm.show(asha), null)
    assert.equal((await view()).state, 'none')
    assert.equal(why(await firm.begin(asha, await check(asha, (await view()).begin))), 'only-the-head')
    assert.equal(why(await firm.begin(boss)), 'check-failed')
    assert.equal(why(await firm.begin(boss, await check(boss, { id: 'firm-leaves', hash: 'other' }))), 'check-failed')
    assert.equal(why(await firm.begin(boss, await check(zoya, (await view()).begin))), 'check-failed')
    assert.equal(await w.count('CoworkerSwitch', 'firm-a'), 0, 'nothing was stopped by any of these')
    await w.q(`UPDATE "User" SET "role" = 'SUPER_ADMIN' WHERE "id" = 'ravi'`)
    assert.equal((await view()).mayDelete, false)
    assert.equal(why(await begin()), 'only-the-head')
    must(await begin(ravi))
    await pack()
    await files(ravi)
    assert.equal(await firm.part(boss, 1), null)
    assert.equal(why(await confirm()), 'only-the-head')
    await w.q(`UPDATE "User" SET "role" = 'EMPLOYEE' WHERE "id" = 'ravi'`)
  })

  test('it stops everything at once and packs jobs, answers, files, notes and the record; nothing private, no keys', async () => {
    const job = await jobWithFile(asha, { goal: 'Write to the ../client', name: '../../पत्र.txt', bytes: 'the letter' })
    await w.fill(asha, 'MARKWORD')
    await w.q(`UPDATE "CoworkerNote" SET "text" = 'PRIVATENOTE' WHERE "scope" = 'me'`)
    await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'asha', scope: 'firm', projectId: null, status: 'kept', kind: 'fact', replacesId: null, text: 'We round to whole rupees' })
    await w.q(`UPDATE "CoworkerPlugin" SET "secret" = 'v1:SECRETKEY', "settings" = '{"key":"SECRETKEY"}'`)
    await w.q(`UPDATE "CoworkerModel" SET "keyRef" = 'SECRETKEY' WHERE "organizationId" = 'firm-a'`)
    await w.q(`UPDATE "CoworkerCaller" SET "secret" = 'v1:SECRETKEY'`)
    await w.put('CoworkerTable', { organizationId: 'firm-a', jobId: job, no: 2, part: 0, actionId: 'a1', name: 'Rates / 2026', file: 'f1', columns: ['Item', 'Rate'], rows: [{ at: 2, cells: ['Cement, "OPC"', 390.5] }, { at: 3, cells: ['=1+1', null] }], notes: [] })
    await w.put('CoworkerWord', { organizationId: 'firm-a', userId: '', word: 'shuttering' }); await w.put('CoworkerWord', { organizationId: 'firm-a', userId: 'asha', word: 'PRIVATENOTE' })
    // Written ways of working: the firm's go along with every version, a private one with none.
    for (const [id, scope, text] of [['Letters', 'firm', 'Greet by name'], ['Secret way', 'me', 'PRIVATENOTE']]) await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'asha', id, scope, projectId: null, status: 'kept', kind: 'skill', replacesId: null, topic: id, text, useWhen: text, jobId: null, why: null, says: [text] })
    await w.put('CoworkerBoard', { organizationId: 'firm-a', userId: 'asha', id: 'b1', goal: 'Bid for the school', state: 'paused' })
    await w.q(`INSERT INTO "CoworkerBoardCard" ("boardId","no","place","title","task") VALUES ('b1',2,1,'Never begun','Ask for the soil report'), ('b1',1,2,'Later','Price it')`)
    await w.fill(omar, 'OTHERFIRM')
    const open = await w.job(ravi, 0, { status: 'working' })
    must(await begin())
    must(await begin()) // a second press changes nothing
    assert.equal(await w.count('CoworkerLeaving', 'firm-a', `"kind" = 'firm'`), 1)
    assert.deepEqual(await w.q(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, open), [{ status: 'stopped' }])
    assert.equal((await view()).state, 'exporting')
    assert.equal(why(await confirm()), 'not-ready')
    await pack()
    const v = await view()
    assert.deepEqual([v.state, v.parts.map((p) => p.what)], ['ready', ['Jobs, answers and files', 'Notes, rules, costs and the record', 'Read me first']])
    assert.equal(why(await confirm()), 'files-not-taken')
    const got = await files()
    const text = [...got.values()].map((b) => b.toString()).join('\n')
    assert.equal(/PRIVATENOTE|SECRETKEY|OTHERFIRM/.test(text), false)
    for (const p of got.keys()) assert.equal(/\.\.|^\/|\\/.test(p), false, p)
    const at = [...got.keys()].find((p) => p.includes(job.slice(0, 8)) && p.endsWith('job.txt'))!
    assert.match(at, /^jobs\/2026-12-20 Write to the client [0-9a-f]{8}\/job\.txt$/)
    assert.match(got.get(at)!.toString(), /WHAT WAS ASKED\r\nWrite to the \.\.\/client\r\n[^]*THE ANSWER\r\nAnswer to Write/)
    assert.equal(got.get(at.replace('job.txt', 'files/1 पत्र.txt'))?.toString(), 'the letter')
    assert.equal(got.get(at.replace('job.txt', 'tables/2 Rates 2026.csv'))?.toString(), '\ufeff"Item","Rate"\r\n"Cement, ""OPC""","390.5"\r\n"\'=1+1",""\r\n')
    assert.match(got.get('lists/words.jsonl')!.toString(), /shuttering/)
    const rowsIn = (name: string) => got.get(`lists/${LISTS[name]![0]}.jsonl`)!.toString().trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
    assert.deepEqual([rowsIn('CoworkerSkill').map((r) => r.topic), rowsIn('CoworkerSkillVersion').map((r) => r.steps)], [['letters'], ['Greet by name']])
    assert.deepEqual((rowsIn('CoworkerBoard').find((r) => r.id === 'b1')!.cards as Array<{ title: string }>).map((c) => c.title), ['Never begun', 'Later'], 'also a card nobody worked on')
    assert.match(got.get('lists/notes and skills.jsonl')!.toString(), /We round to whole rupees/)
    const lines = got.get('lists/record.jsonl')!.toString().trim().split('\n').map((l) => { const r = JSON.parse(l) as RecordRow; return { ...r, seq: BigInt(r.seq), at: new Date(r.at) } })
    assert.equal(checkChain(lines as never).ok, true, 'the record in the files can be checked by itself')
    const readme = got.get('READ ME.txt')!.toString()
    assert.match(readme, /jobs: 3 jobs, each in its own folder, with 2 files/)
    assert.match(readme, /belongs to one person, not to the firm/)
    assert.ok(JSON.parse(got.get('people.json')!.toString()).length >= 4)
    for (const [name] of Object.values(LISTS)) if (got.has(`lists/${name}.jsonl`)) assert.ok(readme.includes(name), name)
  })

  test('in small parts and after a crash: every job and every line is in there once', async () => {
    for (let i = 0; i < 6; i++) await jobWithFile(asha, { goal: `Job number ${i}`, name: `f${i}.txt`, bytes: `content ${i} ${'x'.repeat(200)}` })
    for (let i = 0; i < 25; i++) await w.put('CoworkerNote', { organizationId: 'firm-a', userId: 'asha', scope: 'firm', projectId: null, status: 'kept', kind: 'fact', replacesId: null, topic: `note ${i}` })
    must(await begin())
    let left = 9
    const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('down'))) }
    await assert.rejects(async () => { while (await new FirmPacker({ db: breaks, now: w.now, partBytes: 900, rowsAtOnce: 10 }).runOne()); }, /down/)
    await pack(new FirmPacker({ db: w.db, now: w.now, partBytes: 900, rowsAtOnce: 10 }))
    const v = await view()
    assert.ok(v.parts.length > 6, String(v.parts.length))
    const seen: string[] = []; const notes: string[] = []
    for (const p of v.parts) for (const f of Object.values((await JSZip.loadAsync((await firm.part(boss, p.no))!.bytes)).files)) {
      if (f.name.endsWith('job.json')) seen.push((JSON.parse(await f.async('string')) as { question: string }).question)
      if (f.name === 'lists/notes and skills.jsonl') notes.push(...(await f.async('string')).trim().split('\n').map((l) => (JSON.parse(l) as { topic: string }).topic))
    }
    assert.deepEqual(seen.filter((x) => x.startsWith('Job number')).sort(), [0, 1, 2, 3, 4, 5].map((i) => `Job number ${i}`))
    assert.equal(new Set(notes).size, 25); assert.equal(notes.length, 25)
  })

  test('it can be called off until the last yes; the packed files go, the firm\'s things stay', async () => {
    await jobWithFile(asha, { goal: 'Stay', name: 'a.txt', bytes: 'a' })
    must(await begin()); await pack()
    assert.equal(why(await firm.callOff(asha)), 'not-allowed')
    must(await firm.callOff(boss))
    assert.equal(why(await firm.callOff(boss)), 'not-found')
    assert.deepEqual([(await view()).state, (await view()).parts.length, await w.count('CoworkerExportPart', 'firm-a')], ['none', 0, 0])
    assert.equal(await w.count('CoworkerJob', 'firm-a'), 1)
    assert.equal(await w.count('CoworkerSwitch', 'firm-a', `"scope" = 'all'`), 1, 'they stay stopped until an admin turns them on')
    assert.equal(await deleter.runOne(), false)
  })

  test('the second yes: the name to the letter, a check for exactly this, every file taken or not wanted, nothing kept on purpose', async () => {
    await jobWithFile(asha, { goal: 'x', name: 'a.txt', bytes: 'a' })
    must(await begin()); await pack()
    for (const name of ['', 'asha & sons', 'Asha', 'Zoya Builders', 'firm-a']) assert.equal(why(await confirm({ name, withoutFiles: true })), 'wrong-name', name)
    assert.equal(why(await confirm({ hash: 'old', withoutFiles: true })), 'content-changed')
    const v = await view()
    assert.equal(why(await firm.confirm(boss, { name: 'Asha & Sons', hash: v.delete!.hash, withoutFiles: true })), 'check-failed')
    assert.equal(why(await firm.confirm(boss, { name: 'Asha & Sons', hash: v.delete!.hash, withoutFiles: true, check: await check(boss, v.begin) })), 'check-failed', 'the check of the first step does not count')
    assert.equal(why(await confirm()), 'files-not-taken')
    const keep = new Keep({ db: w.db, now: w.now })
    const h = must(await keep.hold(boss, { scope: 'person', target: 'asha', why: 'Court' }))
    assert.equal((await view()).holds, 1)
    assert.equal(why(await confirm({ withoutFiles: true })), 'on-hold')
    assert.equal(await deleter.runOne(), false)
    assert.equal(await w.count('CoworkerJob', 'firm-a'), 1)
    must(await keep.release(boss, h.id))
    must(await confirm({ withoutFiles: true }))
    assert.equal(why(await firm.callOff(boss)), 'not-found', 'now it is too late')
    assert.equal(await w.db.tx((q) => firmGoing(q, 'firm-a')), 'deleting')
  })

  test('then everything of the firm is gone, over a crash too, and nothing of another firm', async () => {
    await w.fill(asha, 'A1'); await w.fill(ravi, 'A2')
    const lead = await w.job(asha, 1)
    await w.job(asha, 1, { parentJobId: await w.job(asha, 1, { parentJobId: lead }) })
    await w.lines('firm-a', 30, 20)
    await w.fill(omar, 'OTHER'); await w.lines('firm-b', 5, 20)
    await w.q(`INSERT INTO "Notification" ("id","organizationId","userId","type","title","body","linkTo") VALUES ('x1','firm-a','asha','TASK_DONE','t','words','/dashboard/coworkers?job=1'), ('x2','firm-a','asha','TASK_DONE','t','words','/dashboard/tasks'), ('x3','firm-b','omar','TASK_DONE','t','words','/dashboard/coworkers?job=2')`)
    await w.q(`DELETE FROM "CoworkerFirmGone"`)
    const other = await all('firm-b')
    must(await begin()); await pack(); const got = await files()
    must(await confirm())
    const before = await w.counts('firm-a')
    for (const [name, r] of Object.entries(TABLES)) if (name in before && !r.kept && !['CoworkerRecordStart', 'CoworkerKeepRun', 'CoworkerStepUp'].includes(name)) assert.ok(before[name]! > 0, `${name}: this test proves nothing for an empty table`)

    let left = 25
    const breaks: CoworkerDb = { tx: (fn) => (left-- > 0 ? w.db.tx(fn) : Promise.reject(new Error('down'))) }
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'over' WHERE "organizationId" = 'firm-a'`)
    await assert.rejects(new FirmDeleter({ db: breaks, now: w.now, bite: 7 }).runOne(), /down/)
    assert.ok((await w.db.tx((q) => leftOf(q, 'firm-a'))).length > 0)
    assert.equal((await view()).state, 'deleting')
    assert.equal(await new FirmDeleter({ db: w.db, now: w.now, bite: 7 }).runOne(), true)

    const now = await w.counts('firm-a')
    assert.deepEqual(Object.fromEntries(Object.entries(now).filter(([, n]) => n > 0)), { CoworkerSwitch: 1, CoworkerGone: 1, CoworkerFirmGone: 1 })
    assert.deepEqual(await w.q(`SELECT "kind","ref" FROM "CoworkerGone" WHERE "organizationId" = 'firm-a'`), [{ kind: 'firm', ref: 'firm-a' }])
    assert.deepEqual((await w.q<{ id: string }>(`SELECT "id" FROM "Notification" ORDER BY 1`)).map((x) => x.id), ['x2', 'x3'])
    assert.deepEqual(await all('firm-b'), other)
    // The confirmation: who, when, how much, and what the record in the files must end with.
    const v = await view()
    assert.equal(v.state, 'gone')
    const c = v.confirmations[0]!
    assert.deepEqual([c.firm, c.by, c.files, c.counts.CoworkerJob, c.counts.CoworkerRecord], ['Asha & Sons', 'Boss', 3, 5, before.CoworkerRecord])
    const last = JSON.parse(got.get('lists/record.jsonl')!.toString().trim().split('\n').at(-1)!) as { seq: number; hash: string }
    assert.deepEqual([c.lastLine, c.lastHash], [last.seq, last.hash])
    assert.match(confirmationText(c), /Company: Asha & Sons\r\n[^]*Confirmed by: Boss[^]*  job: 5\r\n/)
    assert.equal(await deleter.runOne(), false, 'nothing more to do')
    // It can use coworkers again later, from nothing: the record begins at one.
    await w.lines('firm-a', 1, 0)
    assert.equal(await w.count('CoworkerRecord', 'firm-a', '"seq" = 1'), 1)
  })

  test('a firm whose services have not answered yet is waited for, and the next firm goes on meanwhile', async () => {
    await w.fill(asha, 'A1')
    must(await begin()); await pack(); must(await confirm({ withoutFiles: true }))
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'ending' WHERE "organizationId" = 'firm-a'`)
    await w.q(`UPDATE "CoworkerLeaving" SET "place" = "place" || '{"signedOut":true}' WHERE "organizationId" = 'firm-a' AND "kind" = 'firm'`)
    assert.equal(await deleter.runOne(), false)
    await w.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt","confirmedBy","confirmedAt","counts","place") SELECT 'next','firm-next','firm',"byUserId",'deleting',"askedAt","confirmedBy","confirmedAt" + interval '1 second','{}',"place" FROM "CoworkerLeaving" WHERE "organizationId" = 'firm-a' AND "kind" = 'firm'`)
    assert.equal(await deleter.runOne(), true)
    assert.equal(await w.count('CoworkerFirmGone', 'firm-next'), 1)
    assert.equal((await view()).state, 'deleting')
    assert.ok(await w.count('CoworkerJob', 'firm-a') > 0, 'nothing of the first firm is touched before')
  })

  test('a table this program has never heard of holds it up, and says its name', async () => {
    await w.t.prisma.$executeRawUnsafe(`CREATE TABLE "CoworkerNewThing" ("organizationId" text NOT NULL, "words" text)`)
    await w.q(`INSERT INTO "CoworkerNewThing" VALUES ('firm-a','left behind'), ('firm-b','theirs')`)
    must(await begin()); await pack(); must(await confirm({ withoutFiles: true }))
    assert.equal(await deleter.runOne(), false)
    assert.deepEqual([(await view()).state, (await view()).stuck], ['deleting', 'CoworkerNewThing'])
    // Another firm that said yes later does not wait behind it.
    await w.q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt","confirmedBy","confirmedAt","counts","place") SELECT 'later','firm-later','firm',"byUserId",'deleting',"askedAt","confirmedBy","confirmedAt" + interval '1 hour','{}',"place" FROM "CoworkerLeaving" WHERE "organizationId" = 'firm-a'`)
    assert.equal(await deleter.runOne(), true)
    assert.equal(await w.count('CoworkerFirmGone', 'firm-later'), 1)
    assert.equal((await view()).state, 'deleting')
    await w.q(`DELETE FROM "CoworkerNewThing" WHERE "organizationId" = 'firm-a'`)
    assert.equal(await deleter.runOne(), true)
    assert.equal((await view()).state, 'gone')
    await w.t.prisma.$executeRawUnsafe(`DROP TABLE "CoworkerNewThing"`)
  })

  test('services are told first that their keys are over; one that never answers is not waited for longer than a day', async () => {
    await w.fill(asha, 'S')
    await w.q(`UPDATE "CoworkerSignIn" SET "status" = 'in', "pluginId" = (SELECT "id" FROM "CoworkerPlugin")`)
    await w.q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'in', "access" = 'v1:a', "refresh" = 'v1:r', "why" = NULL`)
    must(await begin()); await pack(); must(await confirm({ withoutFiles: true }))
    assert.equal(await deleter.runOne(), false)
    assert.deepEqual(await w.q(`SELECT "status" FROM "CoworkerSignIn"`), [{ status: 'ending' }])
    assert.equal(await w.count('CoworkerJob', 'firm-a'), 1)
    // Autodesk alone is waited for just as well.
    await w.q(`DELETE FROM "CoworkerSignIn"`)
    assert.deepEqual(await w.q(`SELECT "status" FROM "CoworkerAutodeskSignIn"`), [{ status: 'ending' }])
    assert.equal(await deleter.runOne(), false)
    w.clock.ms += 25 * 3_600_000
    assert.equal(await deleter.runOne(), true)
    assert.equal(await w.count('CoworkerJob', 'firm-a'), 0)
  })

  test('the database itself guards the record: only while its firm is really being deleted may lines go', async () => {
    await w.lines('firm-a', 3, 1)
    must(await begin()); await pack()
    await assert.rejects(w.q(`DELETE FROM "CoworkerRecord" WHERE "organizationId" = 'firm-a'`), /append-only/)
    await assert.rejects(w.q(`UPDATE "CoworkerLeaving" SET "status" = 'deleting' WHERE "organizationId" = 'firm-a'`), /CoworkerLeaving/, 'not without a name behind the yes')
    must(await firm.callOff(P('firm-a', 'boss')))
  })
})
