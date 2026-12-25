// What an ordinary field takes, on the real page: the coworker's own browser, a made-up site, no model.
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'

import { OUTSIDE, startKit, type Kit } from './browser-kit'
import { startPortal, type Portal } from './browser-portal'

let kit: Kit
let portal: Portal
before(async () => { portal = await startPortal(OUTSIDE); kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null)) })
after(async () => { await kit?.close(); portal?.close() })

interface Typed { page: string; typed: string[]; wrong: string[] }
interface Card { values: Record<string, string> }
function worker() {
  const who = { orgId: 'firm-a', userId: 'asha', jobId: randomUUID() }
  let page = ''
  const go = async <T>(what: string, args: Record<string, unknown>, effect = false): Promise<T> => {
    const r = await kit.run(who, `site.${what}`, { job: who.jobId, ...args }, effect)
    if (r.status !== 'done') throw new Error((r.result as { why: string }).why)
    page = (r.result as { page?: string }).page ?? page
    return r.result as T
  }
  const numberOf = async (name: string): Promise<number> => Number(new RegExp(`\\[(\\d+) button\\] ${name}`).exec((await go<{ text: string }>('look', { page })).text)?.[1])
  return {
    open: (path: string) => go('open', { address: `http://tender.localhost:${portal.port}${path}` }), type: (values: Record<string, string>) => go<Typed>('type', { page, values }),
    ready: async (name: string) => { const n = await numberOf(name); return go<Card>('ready', { page, n, name }) }, send: (card: Card) => go('send', { card }, true),
  }
}

test('a value that does not fit its field: the others are filled in, and it is named with what the field takes', { timeout: 120_000 }, async () => {
  const w = worker()
  portal.setPage('/kinds', '<form method=post action="/save?via=kinds"><label>Firm <input name=firm></label><label>Workers <input type=number name=n></label><label>Can start on <input type=date name=day></label><label>Opens at <input type=time name=at></label><label>Share <input type=range name=share min=0 max=10></label><label>Zone <select name=zone><option value="">-</option><option>R1</option><option>C1</option></select></label><label><input type=checkbox name=ok> I agree</label><label>Bid closes <input name=close readonly placeholder="Pick a date" class=datepicker></label><button>Hand in</button></form>')
  portal.changes.length = 0
  await w.open('/kinds')
  // One way to read it: it goes in as the field wants it, and that is no fault.
  assert.deepEqual(await w.type({ 'Can start on': '3 March 2027' }).then((t) => [t.typed, t.wrong]), [['Can start on'], []])
  const t = await w.type({ Workers: '38 people', Firm: 'Rao & Sons', 'Can start on': '03/04/2027', 'Opens at': '6:30 pm', Share: '40', Zone: 'Z9', 'I agree': 'perhaps', 'Bid closes': 'soon' })
  assert.deepEqual(t.typed, ['Firm'])
  assert.deepEqual(t.wrong, [
    'Workers: not filled in. It takes only a number like 12.5, without words or commas', 'Can start on: not filled in. It takes a date like 2027-03-31', 'Opens at: not filled in. It takes a time like 18:30',
    'Zone: not filled in. It takes one of its choices, such as R1 / C1', 'I agree: not filled in. It takes yes or no', 'Bid closes: not filled in. It takes a date like 15 March 2027', 'Share: not filled in. The page did not take this value',
  ])
  // The date that could be the 3rd or the 4th changed nothing: what stood there stands.
  const next = await w.type({ Workers: '38', 'Opens at': '18:30', Share: '4', Zone: 'C1', 'I agree': 'yes' })
  assert.deepEqual(next.wrong, [])
  // Nothing fits: nothing is filled in, and it fails with the name of the field.
  await assert.rejects(w.type({ 'Can start on': '03/04/2027' }), /^Error: does-not-fit: Can start on takes a date like 2027-03-31/)
  await assert.rejects(w.type({ Share: '99' }), /does-not-fit: Share/)
  const card = await w.ready('Hand in')
  assert.deepEqual(card.values, { Firm: 'Rao & Sons', Workers: '38', 'Can start on': '2027-03-03', 'Opens at': '18:30', Share: '4', Zone: 'C1', 'I agree': 'yes' })
  assert.equal(portal.changes.length, 0)
  await w.send(card)
  assert.equal(new URLSearchParams(portal.changes[0]!.body).get('day'), '2027-03-03')
})
