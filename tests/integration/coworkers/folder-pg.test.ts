// The lasting folder, as a person and their coworkers use it: kept in one job, found in the next, on the page, and never
// where it does not belong.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { keep } from '../../../lib/coworkers/files'
import { FOLDER, folderFiles, putInFolder } from '../../../lib/coworkers/folder'
import { folderTools } from '../../../lib/coworkers/tools-folder'
import { skip } from './harness'
import { routeWorld, whoIs, type Routes, type User } from './route-world'
import { makeWorld } from './world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) for (const x of ['CoworkerAction', 'CoworkerJob', 'CoworkerFolderFile']) await r.t.q(`DELETE FROM "${x}"`) })

type Seen = { id: string; name: string; size: number; by: string; projectId: string | null }
const put = (u: User, name: string, text: string | Buffer) => r.post(u, `folder?name=${encodeURIComponent(name)}`, Buffer.from(text))
const seen = async (u: User = 'asha'): Promise<Seen[]> => (await r.ok<{ files: Seen[] }>(r.get(u, 'folder'))).files
type Call = [string, unknown]
const why = (s: { status: string; reason: string | null; result: unknown }): string => { assert.equal(s.status, 'failed'); return JSON.stringify([s.reason, s.result]) }
/** One job in which the coworker makes these calls. Gives each call's row. */
async function job(calls: Call[], file?: [string, string], over: object = {}) {
  const w = await makeWorld(r.t, (h) => { const c = calls[h.turn - 1]; return c ? [c] : 'Done.' }, { more: (now) => folderTools({ db: r.t.db, now }) })
  const { jobId } = await w.job('Go on with the price list', { projectId: null, ...over })
  if (file) assert.ok((await keep(r.t.db, { ...whoIs('asha'), jobId, actionId: randomUUID() }, 'coworker', file[0], Buffer.from(file[1]))).ok)
  await w.drain()
  const steps = await r.t.q<{ status: string; reason: string | null; result: Record<string, unknown> }>(`SELECT "status","reason","result" FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'folder' ORDER BY length("requestKey"),"requestKey"`, jobId)
  const files = await r.t.q<{ name: string; bytes: Buffer }>(`SELECT "name","bytes" FROM "CoworkerFile" WHERE "jobId" = $1 ORDER BY "no"`, jobId)
  return { jobId, steps, files: files.map((f) => [f.name, Buffer.from(f.bytes).toString()]) }
}

test('one job keeps a list, the next one finds it, goes on from it and puts the newer one back; the person sees it on their page', { skip }, async () => {
  const one = await job([['folder.keep', { file: 'f1', name: 'मूल्य सूची', replaces: false }]], ['prices.csv', 'cement,400'])
  assert.deepEqual(one.steps.map((s) => [s.status, s.result.kept]), [['done', 'मूल्य सूची.csv']], 'no yes is needed, and the true ending stays')
  const two = await job([['folder.list', {}], ['folder.take', { name: 'मूल्य सूची.csv' }]])
  assert.deepEqual((two.steps[0]!.result.files as Array<{ name: string; by: string }>).map((f) => [f.name, f.by]), [['मूल्य सूची.csv', 'a coworker']])
  assert.deepEqual([two.steps[1]!.result.file, two.files], ['f1', [['मूल्य सूची.csv', 'cement,400']]])
  const three = await job([['folder.keep', { file: 'f1', name: 'मूल्य सूची.csv', replaces: false }], ['folder.keep', { file: 'f1', name: 'मूल्य सूची.csv', replaces: true }]], ['new.csv', 'cement,450'])
  assert.match(why(three.steps[0]!), /\bname-taken/)
  assert.equal(three.steps[1]!.status, 'done')
  assert.deepEqual(two.files, [['मूल्य सूची.csv', 'cement,400']], 'the job before keeps what it read')
  const [f, ...more] = await seen()
  assert.deepEqual([f!.name, f!.by, more.length], ['मूल्य सूची.csv', 'coworker', 0])
  const got = await r.get('asha', `folder/${f!.id}`)
  assert.deepEqual([got.status, got.bytes.toString()], [200, 'cement,450'])
})

test('a file the person put there is never written over by a coworker; the person’s own newer one takes its place', { skip }, async () => {
  await r.ok(put('asha', 'Letterhead.txt', 'our name'))
  const one = await job([['folder.keep', { file: 'f1', name: 'letterhead.txt', replaces: true }]], ['x.txt', 'something else'])
  assert.match(why(one.steps[0]!), /\bput-there-by-the-person/)
  await r.ok(put('asha', 'Letterhead.txt', 'our new name'))
  assert.deepEqual((await job([['folder.take', { name: 'letterhead.TXT' }]])).files, [['Letterhead.txt', 'our new name']])
  assert.equal((await seen()).length, 1)
})

test('nobody else sees it, and a file of one project never shows in another', { skip }, async () => {
  await r.ok(put('asha', 'mine.txt', 'secret'))
  const [f] = await seen()
  for (const u of ['ravi', 'boss', 'zoya'] as const) {
    assert.deepEqual(await seen(u), [])
    await r.no(r.get(u, `folder/${f!.id}`), 404, 'not-found')
    await r.no(r.post(u, 'folder/remove', { id: f!.id }), 404, 'not-found')
  }
  const projects = (await r.t.q<{ projectId: string }>(`SELECT "projectId" FROM "ProjectMember" WHERE "userId" = 'asha' ORDER BY 1`)).map((p) => p.projectId)
  const [other] = await r.t.q<{ id: string }>(`SELECT "id" FROM "Project" p WHERE NOT EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = 'asha') LIMIT 1`)
  const at = (projectId: string | null, text: string) => r.t.db.tx((q) => putInFolder(q, whoIs('asha'), { name: 'plan.txt', bytes: Buffer.from(text), projectId }, new Date()))
  assert.ok((await at(projects[0]!, 'of the project')).ok)
  assert.ok((await at(null, 'of none')).ok, 'the same name may stand in two places')
  assert.deepEqual(await at(other!.id, 'x'), { ok: false, why: 'no-such-project' })
  const names = async (projectId: string | null) => (await r.t.db.tx((q) => folderFiles(q, whoIs('asha'), { projectId }))).map((x) => [x.name, x.projectId])
  assert.deepEqual(await names(null), [['mine.txt', null], ['plan.txt', null]])
  assert.deepEqual(await names(projects[0]!), [['plan.txt', projects[0]], ['mine.txt', null], ['plan.txt', null]])
  assert.deepEqual(await names('another'), [['mine.txt', null], ['plan.txt', null]])
  assert.deepEqual((await job([['folder.take', { name: 'plan.txt' }]], undefined, { projectId: projects[0] })).files, [['plan.txt', 'of the project']])
  assert.deepEqual((await job([['folder.take', { name: 'plan.txt' }]])).files, [['plan.txt', 'of none']])
  assert.match(why((await job([['folder.take', { name: f!.id.slice(0, 8) }]])).steps[0]!), /no-such-file/)
})

test('it has an end: no programs, not more than fits, also with many at once; the same step twice puts one file', { skip }, async () => {
  await r.no(put('asha', 'run.exe', Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0])), 422)
  await r.no(put('asha', 'empty.txt', ''), 422)
  await r.t.q(`INSERT INTO "CoworkerFolderFile" ("id","organizationId","userId","name","type","size","sha256","bytes","by","at") SELECT 'n' || i, 'firm-a', 'asha', 'n' || i || '.txt', 'txt', 1, 'x', 'x', 'person', now() FROM generate_series(1, $1::int) i`, FOLDER.many - 2)
  const all = await Promise.all(Array.from({ length: 6 }, (_, i) => put('asha', `p${i}.txt`, 'x')))
  assert.deepEqual([all.filter((x) => x.status === 200).length, (await seen()).length], [2, FOLDER.many])
  await r.no(put('asha', 'one more.txt', 'x'), 422, 'folder-full')
  await r.ok(put('asha', 'N1.TXT', 'newer'))
  await r.t.q(`DELETE FROM "CoworkerFolderFile" WHERE "id" <> 'n2'`)
  await r.t.q(`UPDATE "CoworkerFolderFile" SET "size" = $1::int`, FOLDER.bytes - 3)
  await r.no(put('asha', 'big.txt', '1234'), 422, 'folder-full')
  const step = { id: randomUUID(), jobId: randomUUID(), replaces: false }
  for (let i = 0; i < 2; i++) assert.ok((await r.t.db.tx((q) => putInFolder(q, whoIs('asha'), { name: 'a.txt', bytes: Buffer.from('123'), projectId: null, step }, new Date()))).ok)
  assert.deepEqual((await seen()).map((f) => f.name), ['a.txt', 'n2.txt'])
  await r.ok(r.post('asha', 'folder/remove', { id: 'n2' }))
  assert.deepEqual((await seen()).map((f) => f.name), ['a.txt'])
})
