// The live picture as one long answer: each picture once, in order, and never one after the person may no longer look.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Browsers } from '../../../coworkers/browser/browsers'
import { Live } from '../../../coworkers/browser/live'
import { pictureStream } from '../../../lib/coworkers/browser-stream'

type P = { open: boolean; no: number; picture?: string }
const read = async (r: Response): Promise<Array<Record<string, unknown>>> => (await r.text()).split('\n\n').filter(Boolean).map((x) => JSON.parse(x.slice(6)) as Record<string, unknown>)
const never = new AbortController().signal

test('each picture once and in order, until the page is closed', async () => {
  const asked: Array<[number | undefined, number]> = []
  const r = await pictureStream<P>(async (since, wait) => { asked.push([since, wait]); const no = (since ?? 0) + 1; return no < 4 ? { open: true, no, picture: `p${no}` } : { open: false, no } }, undefined, never)
  assert.match(r!.headers.get('cache-control')!, /no-store.*no-transform/)
  assert.deepEqual((await read(r!)).map((p) => [p.no, p.open]), [[1, true], [2, true], [3, true], [4, false]])
  assert.deepEqual(asked, [[undefined, 0], [1, 6000], [2, 6000], [3, 6000]])
})

test('not this person\u2019s job is an ordinary refusal; taken away in the middle it ends; a fault is said and ends it', async () => {
  assert.equal(await pictureStream<P>(async () => null, undefined, never), null)
  await assert.rejects(pictureStream<P>(async () => { throw new Error('line-ended') }, undefined, never))
  const away = await pictureStream<P>(async (since) => (since === undefined ? { open: true, no: 1 } : null), undefined, never)
  assert.equal((await read(away!)).length, 1)
  const broken = await pictureStream<P>(async (since) => { if (since === undefined) return { open: true, no: 1 }; throw new Error('x') }, undefined, never, { whyOf: () => 'line-ended' })
  assert.deepEqual((await read(broken!)).at(-1), { why: 'line-ended' })
})

test('it ends by itself, and when the page goes nothing more is asked for', async () => {
  let n = 0
  const more = async (): Promise<P> => { n++; await new Promise((r) => { setTimeout(r, 5) }); return { open: true, no: n } }
  assert.ok((await read((await pictureStream(more, undefined, never, { longestMs: 60 }))!)).length > 1)
  n = 0
  const r = (await pictureStream(more, undefined, never))!.body!.getReader()
  await r.read(); await r.cancel()
  const then = n
  await new Promise((x) => { setTimeout(x, 40) })
  assert.ok(n <= then + 1, 'nobody looks: no more pictures')
})

test('a slow page gets fewer pictures, never a queue of old ones', async () => {
  let made = 0
  const r = (await pictureStream<P>(async () => ({ open: true, no: ++made }), undefined, never))!.body!.getReader()
  await r.read()
  await new Promise((x) => { setTimeout(x, 50) })
  assert.ok(made <= 2, `${made} made while the page had not taken the first`)
  await r.cancel()
})

const who = { orgId: 'firm-a', userId: 'asha', jobId: 'job-1' }
test('all who look share one picture; one who waits holds up nobody; a page that stands still gives no new number', async () => {
  let shows = 1
  let calls = 0
  const hands = async (what: string, a: { after?: string; wait?: number }) => {
    calls++
    assert.equal(what, 'picture')
    const end = Date.now() + (a.wait ?? 0)
    while (a.wait && a.after === `m${shows}` && Date.now() < end) await new Promise((r) => { setTimeout(r, 5) })
    const same = a.wait !== undefined && a.after === `m${shows}`
    return { ok: true, result: { open: true, hands: 'coworker', address: 'https://a.example/', mark: `m${shows}`, ...(same ? { same } : { picture: `p${shows}` }) } }
  }
  const live = new Live({ find: async () => ({ hands }) } as unknown as Browsers)
  const [a, b] = [live.begin(who, 'watch').line, live.begin(who, 'watch').line]
  const first = await live.look(who, a, undefined, 0)
  await live.look(who, a, first.no, 40) // now it is known how the page looks
  const now = await live.look(who, a, undefined, 0)
  const waits = live.look(who, a, now.no, 400)
  const t0 = Date.now()
  const other = await live.look(who, b, undefined, 400)
  assert.ok(Date.now() - t0 < 60 && other.picture === 'p1', 'the second one gets the newest at once')
  const both = live.look(who, b, other.no, 400)
  const before = calls
  shows = 2
  assert.deepEqual([(await waits).picture, (await both).picture], ['p2', 'p2'])
  assert.ok(calls <= before + 1, 'one picture was made for both')
  const last = await live.look(who, a, undefined, 0)
  const still = await live.look(who, a, last.no, 30)
  assert.deepEqual([still.no, still.picture], [last.no, undefined])
  live.stop()
})
