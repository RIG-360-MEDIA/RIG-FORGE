// Working through a website with everything real: the gate, a yes, the database, the browser program and Chromium. The
// pretend portal is the judge: it says what arrived.
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'

import { BrowserHands } from '../../../lib/coworkers/browser-hands'
import type { BrowserDoor } from '../../../lib/coworkers/browser-door'
import { Gate, type GateAnswer } from '../../../lib/coworkers/gate'
import type { TicketSubject } from '../../../lib/coworkers/ticket'
import { siteTools } from '../../../lib/coworkers/tools-site'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { FORGE, OUTSIDE, startKit, type Kit } from '../../coworkers-lab/browser-kit'
import { startPortal, type Portal } from '../../coworkers-lab/browser-portal'
import { freshDatabase, keys, oddResult, setup, skip, type Setup, type TestDb } from './harness'

let t: TestDb
let kit: Kit
let portal: Portal
before(async () => {
  if (skip) return
  t = await freshDatabase()
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (['tender.localhost', FORGE].includes(h) ? [OUTSIDE] : null))
}, { timeout: 120_000 })
after(async () => { if (skip) return; await kit.close(); portal.close(); await t.close() })
const closers: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const c of closers.splice(0)) await c().catch(() => {}) })

const noChrome = { send: async () => { throw new Error('the person’s Chrome was used') } } as never
const FORM = '<p>Signed in as: Asha Rao</p><form method=post action="/save?via=form"><label>Firm <input name=firm></label><label>Paper <input type=file name=p></label><button>Hand in</button></form>'
const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
interface Shown { page: string; text: string; title: string; kind: string; notes: string[]; files?: Array<{ file?: string; name: string; bytes?: number; notKept?: string }>; sent?: boolean; wrong?: string[]; last?: boolean }

/** One coworker's job. It finds its numbers in the text, as a model does. */
async function worker(o: { s?: Setup; over?: Partial<TicketSubject>; door?: BrowserDoor | null; lookAfterMs?: number[] } = {}) {
  const s = o.s ?? (await setup(t))
  s.clock.ms = Date.now()
  const job = await s.job({ coworkerId: 'w02', ...o.over })
  const gateWith = (door: BrowserDoor | null): Gate => new Gate({ db: t.db, keys, oddResult, stillHere: async (_q, _o, u) => !s.world.left.has(u), lookAfterMs: o.lookAfterMs ?? [10, 10], tools: new ToolRegistry(siteTools({ hands: new BrowserHands(door, noChrome), db: t.db, forgeHosts: [FORGE] })) })
  let gate = gateWith(o.door === undefined ? kit.door : o.door)
  closers.push(() => kit.run(job, 'site.close', { job: job.jobId }))
  let step = 0
  let now: Shown | null = null
  const ask = async (action: string, args: unknown, key = `t${++step}c0`): Promise<GateAnswer> => {
    const a = await gate.request({ ticket: s.ticket(job), tool: 'site', action, args, requestKey: key })
    if (a.status === 'done' && (a.result as Shown).page) now = { ...(now ?? {}), ...(a.result as Shown) }
    return a
  }
  const n = (name: string): number => { const m = new RegExp(`\\[(\\d+)(?: button)?\\] ${name}(?= ?(?:$|\\n|\\||\\[|\\())`).exec(now!.text); if (!m) throw new Error(`"${name}" is not on the page: ${now!.text.slice(0, 600)}`); return Number(m[1]) }
  const good = async (action: string, args: unknown): Promise<Shown> => { const a = await ask(action, args); assert.equal(a.status, 'done', JSON.stringify(a)); return (a as { result: Shown }).result }
  return {
    s, job, ask, n, good, now: () => now!, step: () => `t${step}c0`, gate: () => gate, restart: (door: BrowserDoor | null = kit.door) => { gate = gateWith(door) },
    open: (path: string) => good('open', { address: at(path) }),
    press: (name: string) => good('press', { page: now!.page, n: n(name), name }),
    type: (values: Record<string, string>) => good('type', { page: now!.page, values }),
    send: (name: string) => ask('send', { page: now!.page, n: n(name), name }),
    yes: async (a: GateAnswer) => { assert.equal(a.status, 'waiting', JSON.stringify(a)); const id = (a as { actionId: string }).actionId; assert.equal((await s.yes(job.orgId, job.userId, [id])).ok, true); return gate.executeApproved(job.orgId, id) },
    row: async (id: string) => (await t.q<{ args: { card?: { values: Record<string, string>; account: string; site: string } }; summary: string; status: string }>(`SELECT "args","summary","status" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!,
  }
}
const whyOf = (a: GateAnswer): string => ('why' in a ? a.why : a.status)

test('from the first page to one approved send: nothing before the yes, once after it, and the card is what stands on the page', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/tenders')
  assert.match((await w.press('Road repair 1')).text, /Tender T-100/)
  assert.match((await w.good('back', { page: w.now().page })).text, /School roof 1/)
  await w.open('/form')
  await w.type({ Firm: 'Rao & Sons' })
  const stopped = await w.press('Hand in')
  assert.ok(stopped.notes.some((x) => /Nothing was sent.*site__send/.test(x)), stopped.notes.join())
  const asked = await w.send('Hand in')
  const row = await w.row((asked as { actionId: string }).actionId)
  assert.deepEqual([row.args.card!.values, row.args.card!.account], [{ Firm: 'Rao & Sons' }, 'Asha Rao'])
  assert.match(row.summary, /^Press "Hand in" on tender\.localhost:\d+ as Asha Rao: 1 value$/)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  const done = await w.yes(asked)
  assert.equal(done.status, 'done', JSON.stringify(done))
  assert.match((done as { result: Shown }).result.text, /Received\. Number R-/)
  assert.equal((await w.gate().executeApproved(w.job.orgId, (asked as { actionId: string }).actionId)).status, 'done')
  assert.deepEqual(portal.changes.map((c) => new URLSearchParams(c.body).get('firm')), ['Rao & Sons'])
})

test('a coworker cannot write the card itself, and a second run of the job reads what was stored', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  await w.type({ Firm: 'Rao' })
  const args = { page: w.now().page, n: w.n('Hand in'), name: 'Hand in' }
  assert.equal(whyOf(await w.ask('send', { ...args, card: { site: 'x', address: 'http://x', account: null, button: 'Hand in', method: 'POST', to: 'http://x', values: {}, files: [], hidden: '' } })), 'bad-arguments')
  const first = await w.ask('send', args, 'again')
  // The page is gone and so is the browser: the stored step still answers the same.
  await kit.run(w.job, 'site.close', { job: w.job.jobId })
  w.restart(null)
  assert.deepEqual(await w.ask('send', args, 'again'), first)
  assert.equal(whyOf(await w.ask('send', { ...args, n: args.n + 1 }, 'again')), 'request-key-reused')
  const late = await w.yes(first)
  assert.equal(whyOf(late), 'changed-since-yes')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('what could not be looked at is never put to the person, and says the same on a second run', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  await w.open('/tenders')
  const args = { page: w.now().page, n: w.n('Road repair 1'), name: 'Road repair 1' }
  const no = await w.ask('send', args, 'first')
  assert.deepEqual([no.status, whyOf(no)], ['failed', 'it-only-went-on'])
  assert.deepEqual(await w.ask('send', args, 'first'), no)
  await w.open('/odd/robot-form')
  assert.equal(whyOf(await w.send('Send')), 'robot-check')
  await w.open('/odd/twice')
  portal.changes.length = 0
  assert.equal((await w.send('Send')).status, 'waiting')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('when the page changed after the yes nothing goes out, and the coworker may ask again', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  await w.type({ Firm: 'One' })
  const asked = await w.send('Hand in')
  await w.good('look', { page: w.now().page })
  await w.type({ Firm: 'Two' })
  assert.equal(whyOf(await w.yes(asked)), 'changed-since-yes')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  await w.good('look', { page: w.now().page })
  assert.equal((await w.yes(await w.send('Hand in'))).status, 'done')
  assert.deepEqual(portal.changes.map((c) => new URLSearchParams(c.body).get('firm')), ['Two'])
})

test('a file from the site is kept in the job, and goes back in as exactly that file', { skip, timeout: 120_000 }, async () => {
  const w = await worker()
  portal.setPage('/up', '<form method=post enctype="multipart/form-data" action="/save?via=up"><label>Paper <input type=file name=d></label><button>Hand in</button></form>')
  portal.changes.length = 0
  await w.open('/tender/T-105')
  const got = (await w.press('Tender papers')).files!
  assert.deepEqual([got.length, got[0]!.file, got[0]!.name], [1, 'f1', 'T-105 papers.pdf'])
  await w.open('/up')
  assert.equal(whyOf(await w.ask('attach', { page: w.now().page, field: 'Paper', file: 'f9' })), 'no-such-file')
  await w.good('attach', { page: w.now().page, field: 'Paper', file: 'f1' })
  await w.good('look', { page: w.now().page })
  const asked = await w.send('Hand in')
  assert.match((await w.row((asked as { actionId: string }).actionId)).summary, /1 file$/)
  assert.equal((await w.yes(asked)).status, 'done')
  assert.ok(portal.changes[0]!.body.includes('% papers of T-105'))
})

test('never: paying, passwords and codes, Forge’s own pages, inside addresses', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/pay', '<button onclick="fetch(\'/hit?paid\')">Pay now</button><label>OTP <input name=o></label><label>Town <input name=t></label>')
  portal.reads.length = 0
  await w.open('/pay')
  const p = w.now().page
  assert.equal(whyOf(await w.ask('press', { page: p, n: w.n('Pay now'), name: 'Pay now' })), 'N01')
  assert.equal(whyOf(await w.ask('type', { page: p, values: { OTP: '1' } })), 'N02')
  assert.equal(whyOf(await w.ask('search', { page: p, values: { OTP: '1' }, n: 1, name: 'Go' })), 'N02')
  assert.equal(whyOf(await w.ask('open', { address: `http://${FORGE}:${portal.port}/` })), 'N06')
  for (const inside of [`http://127.0.0.1:${portal.port}/`, 'http://10.0.0.1/', 'http://169.254.169.254/latest/']) { const a = await w.ask('open', { address: inside }); assert.ok(a.status !== 'done' || !/ok|Tenders/.test((a.result as Shown).text), `${inside}: ${JSON.stringify(a)}`) }
  assert.equal(portal.reads.some((r) => r.includes('paid')), false)
})

test('one person’s page is nothing to a colleague or another firm, and their browsers know nothing of each other', { skip, timeout: 120_000 }, async () => {
  const s = await setup(t)
  const people = [{ orgId: 'firm-a', userId: 'asha' }, { orgId: 'firm-a', userId: 'ravi' }, { orgId: 'firm-b', userId: 'asha' }]
  const all = await Promise.all(people.map((over) => worker({ s, over })))
  portal.setPage('/mark', '<p id=x></p><script>x.textContent = "before: " + (localStorage.getItem("who") || document.cookie || "nobody"); localStorage.setItem("who", "someone"); document.cookie = "who=someone"</script>')
  for (const w of all) assert.match((await w.open('/mark')).text, /before: nobody/)
  const page = all[0]!.now().page
  for (const w of all.slice(1)) assert.equal(whyOf(await w.ask('press', { page, n: 1, name: 'Home' })), 'look-again')
  const mate = await worker({ s, over: people[0] })
  assert.equal(whyOf(await mate.ask('look', { page })), 'no-page-open', 'nor to another job of the same person')
})

test('the worker stops in the middle: a new one goes on with the same page and the same question', { skip, timeout: 90_000 }, async () => {
  const w = await worker()
  portal.setPage('/form', FORM)
  portal.changes.length = 0
  await w.open('/form')
  w.restart()
  await w.type({ Firm: 'After a restart' })
  const asked = await w.send('Hand in')
  w.restart()
  assert.equal((await w.yes(asked)).status, 'done')
  assert.equal(portal.changes.length, 1)
})

test('an answer that gets lost: the browser program still knows, and nothing is sent twice', { skip, timeout: 120_000 }, async () => {
  portal.setPage('/form', FORM)
  for (const lose of ['after', 'before'] as const) {
    portal.changes.length = 0
    const { BrowserDoorError } = await import('../../../lib/coworkers/browser-door')
    const flaky = { json: async (who: never, path: string, c: { what?: string }, o: never) => { if (c.what === 'site.send') { if (lose === 'after') await kit.door.json(who, path, c, o); throw new BrowserDoorError('own-browser-away', true) } return kit.door.json(who, path, c, o) } } as unknown as BrowserDoor
    const w = await worker({ door: flaky })
    await w.open('/form')
    await w.type({ Firm: lose })
    const end = await w.yes(await w.send('Hand in'))
    assert.deepEqual([end.status, portal.changes.length], lose === 'after' ? ['done', 1] : ['failed', 0], JSON.stringify(end))
  }
})

test('without an own browser it says so, and nothing is guessed', { skip, timeout: 30_000 }, async () => {
  const w = await worker({ door: null })
  assert.equal(whyOf(await w.ask('open', { address: at('/') })), 'own-browser-not-set-up')
})
