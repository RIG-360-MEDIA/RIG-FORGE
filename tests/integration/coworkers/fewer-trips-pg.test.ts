// The database may be far away: what is asked together goes as one question, and gives the same answers as one by one.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { quick, together, type CoworkerDb, type Query } from '../../../lib/coworkers/db'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase() })
after(async () => { if (!skip) await t.close() })

const count = (q: Query): { q: Query; asked: string[] } => {
  const asked: string[] = []
  return { asked, q: (sql, ...p) => { asked.push(sql); return q(sql, ...p) } }
}

test('asked together: one trip, each with its own values, the same rows in the same order', { skip }, async () => {
  const c = count(quick(t.db))
  const at = together(c.q)
  const [a, b, none, deep] = await Promise.all([
    at<{ n: number; s: string }>(`SELECT n, $1::text AS s FROM unnest($2::int[]) AS n ORDER BY n DESC`, 'x', [1, 3, 2]),
    at<{ yes: boolean; j: unknown }>(`SELECT $1::int > 1 AS yes, $2::jsonb AS j`, 2, '{"a":[1,"b"]}'),
    at(`SELECT 1 AS x WHERE $1::text IS NULL`, 'here'),
    at<{ id: number }>(`WITH RECURSIVE up AS (SELECT 1 AS id UNION SELECT id + 1 FROM up WHERE id < $1::int) SELECT id FROM up WHERE id = ANY($2::int[])`, 12, [2, 11, 99]),
  ])
  assert.deepEqual(a, [{ n: 3, s: 'x' }, { n: 2, s: 'x' }, { n: 1, s: 'x' }])
  assert.deepEqual(b, [{ yes: true, j: { a: [1, 'b'] } }])
  assert.deepEqual(none, [])
  assert.deepEqual(deep, [{ id: 2 }, { id: 11 }])
  assert.equal(c.asked.length, 1)
  assert.deepEqual(await at(`SELECT $1::text AS s`, 'alone'), [{ s: 'alone' }])
  assert.equal(c.asked.at(-1), `SELECT $1::text AS s`)
})

test('asked together: when one of them is wrong, none of them has an answer', { skip }, async () => {
  const at = together(quick(t.db))
  const said = await Promise.allSettled([at(`SELECT 1 AS x`), at(`SELECT nothing_there`)])
  assert.deepEqual(said.map((s) => s.status), ['rejected', 'rejected'])
})

test('a lone statement that clashes is done again the long way; another fault is told', async () => {
  let long = 0
  const db = (fault: unknown): CoworkerDb => ({ ask: async () => { throw fault }, tx: async (fn) => { long += 1; return fn(async <T>() => [{ x: 1 }] as T[]) } })
  assert.deepEqual(await quick(db({ code: 'P2010', meta: { code: '40P01' } }))(`UPDATE`), [{ x: 1 }])
  await assert.rejects(quick(db(new Error('gone')))(`UPDATE`), /gone/)
  assert.equal(long, 1)
})
