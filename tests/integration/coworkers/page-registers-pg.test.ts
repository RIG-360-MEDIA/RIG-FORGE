// Lists that live on after a job, through the page's own routes. A colleague, an admin and somebody of another firm knock
// on every one, as if the page were hostile.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { skip } from './harness'
import { routeWorld, type Routes, type User } from './route-world'

let r: Routes
before(async () => { if (!skip) r = await routeWorld() })
after(async () => { if (!skip) await r.close() })
beforeEach(async () => { if (!skip) await r.t.q(`DELETE FROM "CoworkerRegister"`) })
interface Row { id: string; ver: number; cells: unknown[]; state: string }
interface Open { rows: Row[]; found: number }
const COLUMNS = [{ name: 'Tender', kind: 'text', key: true }, { name: 'Fee', kind: 'money', key: false }, { name: 'Closes', kind: 'date', key: false }]
const post = (u: User, body: object) => r.post(u, 'registers', body)
const value = async <T>(a: ReturnType<typeof post>): Promise<T> => (await r.ok<{ value: T }>(a)).value
const make = async (u: User, more: object = {}): Promise<string> => (await value<{ id: string }>(post(u, { what: 'make', name: 'Tenders', columns: COLUMNS, scope: 'me', projectId: null, ...more }))).id
const open = (id: string, more: object = {}) => ({ what: 'open', id, state: 'open', words: '', sort: null, page: 0, ...more })
const add = (id: string, rows: unknown[][], press = `press-${Math.random()}`) => ({ what: 'add', id, columns: COLUMNS.map((c) => c.name), rows, press })

test('a person makes a list, fills it, searches, changes a row and sees what it was', { skip }, async () => {
  const id = await make('asha')
  const first = add(id, [['T-1', '2,50,000', '31-03-2027'], ['T-2', null, null]])
  await r.ok(post('asha', first))
  await r.ok(post('asha', first))
  const all = await value<Open>(post('asha', open(id)))
  assert.deepEqual([all.found, all.rows.map((x) => x.cells)], [2, [['T-1', '2,50,000', '31-03-2027'], ['T-2', null, null]]], 'the same press puts nothing in twice')
  assert.equal((await value<Open>(post('asha', open(id, { words: 't-2' })))).found, 1)
  const row = all.rows[0]!
  const change = { what: 'change', id, rowId: row.id, ver: row.ver, cells: ['T-1', '3,00,000', '31-03-2027'], state: 'open' }
  await r.ok(post('asha', change))
  await r.no(post('asha', { ...change, cells: ['T-1', '9', null] }), 409)
  const story = await value<Array<{ what: string; before: unknown[] | null }>>(post('asha', { what: 'story', id, rowId: row.id }))
  assert.deepEqual([story[0]!.what, story[0]!.before], ['Changed', row.cells])
  const bad = await r.no(post('asha', { ...change, ver: row.ver + 1, cells: ['T-1', 'a lot', null] }), 422)
  assert.match(bad.error ?? '', /^Fee: /)
  const file = await r.get('asha', `registers/${id}`)
  assert.deepEqual([file.status, file.headers.get('content-type')], [200, 'application/octet-stream'])
})

test('nobody else gets into a private list by any way', { skip }, async () => {
  const id = await make('asha')
  await r.ok(post('asha', add(id, [['T-1', null, null]])))
  const [row] = (await value<Open>(post('asha', open(id)))).rows
  for (const u of ['ravi', 'boss', 'zoya'] as const) {
    assert.deepEqual((await r.ok<{ registers: unknown[] }>(r.get(u, 'registers'))).registers, [], u)
    for (const b of [open(id), { what: 'story', id, rowId: row!.id }, add(id, [['T-9', null, null]]), { what: 'change', id, rowId: row!.id, ver: row!.ver, cells: ['X', null, null], state: 'closed' }, { what: 'delete-row', id, rowId: row!.id, ver: row!.ver }, { what: 'agree', id }, { what: 'delete', id }]) assert.ok((await post(u, b)).status >= 400, `${u} ${b.what}`)
    await r.no(r.get(u, `registers/${id}`), 404)
  }
  assert.deepEqual((await value<Open>(post('asha', open(id)))).rows.map((x) => [x.cells[0], x.state]), [['T-1', 'open']])
})

test('a list for the whole company counts only once an admin agreed, and never in another company', { skip }, async () => {
  const id = await make('asha', { scope: 'firm' })
  const list = async (u: User) => (await r.ok<{ registers: Array<{ id: string; waits: boolean; mayAgree: boolean }> }>(r.get(u, 'registers'))).registers
  assert.equal((await list('ravi')).length, 0)
  await r.no(post('asha', { what: 'agree', id }), 404)
  assert.deepEqual((await list('boss')).map((x) => [x.waits, x.mayAgree]), [[true, true]])
  await r.ok(post('boss', { what: 'agree', id }))
  assert.deepEqual([(await list('ravi')).map((x) => x.waits), await list('zoya')], [[false], []])
})

test('a person deletes one row with all that ever stood in it', { skip }, async () => {
  const id = await make('asha')
  await r.ok(post('asha', add(id, [['T-1', null, null], ['T-2', null, null]])))
  const [row] = (await value<Open>(post('asha', open(id)))).rows
  await r.no(post('asha', { what: 'delete-row', id, rowId: row!.id, ver: 9 }), 409)
  await r.ok(post('asha', { what: 'delete-row', id, rowId: row!.id, ver: row!.ver }))
  assert.deepEqual((await value<Open>(post('asha', open(id, { state: 'all' })))).rows.map((x) => x.cells[0]), ['T-2'])
  assert.equal((await r.t.q(`SELECT 1 AS x FROM "CoworkerRegisterChange" WHERE "rowId" = $1`, row!.id)).length, 0)
  await r.no(post('asha', { what: 'delete-row', id, rowId: row!.id, ver: row!.ver }), 404)
})

test('what makes no sense is refused at the door', { skip }, async () => {
  await r.no(r.get(null, 'registers'), 401)
  await r.no(post('asha', { what: 'make', name: 'X', columns: [], scope: 'me', projectId: null }), 400)
  await r.no(post('asha', { what: 'make', name: 'X', columns: [{ name: 'A', kind: 'sql', key: true }], scope: 'me', projectId: null }), 400)
  const id = await make('asha')
  await r.no(post('asha', add(id, [['T-1', null, null]], 'short')), 400)
  assert.ok((await post('asha', { what: 'make', name: 'P', columns: COLUMNS, scope: 'project', projectId: 'pz' })).status >= 400, 'a project of another firm')
})
