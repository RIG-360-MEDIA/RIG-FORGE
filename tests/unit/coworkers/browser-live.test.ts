// The live picture when a picture cannot be drawn just now: the page is not called closed because of it.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Browsers } from '../../../coworkers/browser/browsers'
import { Live } from '../../../coworkers/browser/live'

type Said = { ok: true; result: unknown } | { ok: false; why: string }
const who = { orgId: 'firm-a', userId: 'asha', jobId: 'job-1' }
const live = (says: Record<string, Said>): Live => new Live({ find: async () => ({ hands: async (what: string) => says[what] }) } as unknown as Browsers)
/** As it goes over the line. */
const sent = (v: unknown): unknown => JSON.parse(JSON.stringify(v))
const no: Said = { ok: false, why: 'page-is-changing' }

test('no picture because the page is changing: it still says who drives and what is waited for', async () => {
  const l = live({ picture: no, state: { ok: true, result: { open: true, hands: 'coworker', passing: 'waiting', address: 'https://a.example/' } } })
  const got = await l.look(who, l.begin(who, 'drive').line, undefined)
  l.stop()
  assert.deepEqual(sent(got), { open: true, hands: 'coworker', passing: 'waiting', address: 'https://a.example/', no: 1 })
})

test('a picture that could not be drawn is tried again at the next look, not kept', async () => {
  let n = 0
  const hands = async (what: string): Promise<Said> => (what === 'state' ? { ok: true, result: { open: true, hands: 'coworker' } } : ++n === 1 ? no : { ok: true, result: { open: true, hands: 'coworker', picture: 'p' } })
  const l = new Live({ find: async () => ({ hands }) } as unknown as Browsers)
  const { line } = l.begin(who, 'watch')
  assert.equal((await l.look(who, line, undefined)).picture, undefined)
  assert.equal((await l.look(who, line, undefined)).picture, 'p')
  l.stop()
})

test('a person who drives stays hidden from others in that moment too, and when nothing answers it is closed', async () => {
  const l = live({ picture: no, state: { ok: true, result: { open: true, hands: 'person', address: 'https://a.example/secret' } } })
  assert.deepEqual(sent(await l.look(who, l.begin(who, 'watch').line, undefined)), { open: true, no: 1, hands: 'person' })
  l.stop()
  const dead = live({ picture: no, state: no })
  assert.deepEqual(sent(await dead.look(who, dead.begin(who, 'watch').line, undefined)), { open: false, no: 1 })
  dead.stop()
})
