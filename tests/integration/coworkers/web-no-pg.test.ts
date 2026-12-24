// A no to a look at the web holds for looks like it: found by the exam, where one supplier page came up five times as a
// card, once for reading it, twice for searching, once for finding words in it, once for asking about it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { z } from 'zod'

import { Approvals } from '../../../lib/coworkers/approvals'
import { Gate } from '../../../lib/coworkers/gate'
import { issueTicket, type TicketSubject } from '../../../lib/coworkers/ticket'
import { defineAction, type ToolDef, ToolRegistry } from '../../../lib/coworkers/tools'
import { fakeVerify, freshDatabase, keys, skip, type TestDb } from './harness'

let t: TestDb
const NOW = Date.parse('2027-01-12T03:30:00Z')
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })

const nothing = async () => ({ result: { ok: true }, label: 'public' as const, outsideText: false })
const web: ToolDef = { id: 'web', name: 'The web', actions: {
  read: defineAction({ risk: 'R', args: z.strictObject({ address: z.string() }), summary: (a) => `Read ${a.address}`, outgoing: (a) => [{ kind: 'address' as const, value: a.address }], run: nothing }),
  ask: defineAction({ risk: 'R', args: z.strictObject({ address: z.string(), question: z.string() }), summary: (a) => `Ask ${a.address}`, outgoing: (a) => [{ kind: 'address' as const, value: a.address }], run: nothing }),
  search: defineAction({ risk: 'R', args: z.strictObject({ words: z.string() }), summary: (a) => `Search for ${a.words}`, outgoing: (a) => [{ kind: 'search-words' as const, value: a.words }], run: nothing }),
} }

let n = 0
async function world() {
  const clock = { ms: NOW }
  const now = (): number => clock.ms
  const gate = new Gate({ db: t.db, tools: new ToolRegistry([web]), keys, now, stillHere: async () => true })
  const approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now })
  const job = async (parent: string | null = null): Promise<TicketSubject> => {
    const s = { orgId: 'firm-a', userId: 'asha', projectId: null, coworkerId: 'w04', jobId: `web-no-${++n}` } as TicketSubject
    await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","maxSteps","parentJobId","label","sawOutsideText","createdAt","updatedAt","deadlineAt") VALUES ($1,'firm-a','asha','w04','Look at the door prices','working',60,$2,2,true,$3::timestamptz,$3::timestamptz,$4::timestamptz)`, s.jobId, parent, new Date(NOW).toISOString(), new Date(NOW + 86_400_000).toISOString())
    return s
  }
  const ask = async (s: TicketSubject, action: string, args: unknown) => { clock.ms += 1000; return gate.request({ ticket: issueTicket(s, 'gate', keys, now()), tool: 'web', action, args, requestKey: `k${++n}` }) }
  const no = async (id: string): Promise<void> => { clock.ms += 1000; assert.equal((await approvals.reject('firm-a', 'asha', id)).ok, true) }
  return { clock, job, ask, no }
}
const why = (a: { status: string; why?: string }): string => (a.status === 'refused' ? a.why! : a.status)

test('after a no the same site is not asked for again, by no other kind of look and by no helper; another site may be', { skip }, async () => {
  const w = await world()
  const lead = await w.job()
  const helper = await w.job(lead.jobId)
  const first = await w.ask(lead, 'read', { address: 'https://doors.example/prices' })
  assert.equal(first.status, 'waiting', JSON.stringify(first))
  await w.no(first.actionId!)
  assert.equal(why(await w.ask(lead, 'ask', { address: 'https://www.doors.example/contact', question: 'What does it cost?' })), 'no-web-now')
  assert.equal(why(await w.ask(helper, 'read', { address: 'https://doors.example/other' })), 'no-web-now')
  const other = await w.ask(lead, 'read', { address: 'https://windows.example/' })
  assert.equal(other.status, 'waiting', 'another site is another wish')
  await w.no(other.actionId!)
  assert.equal(why(await w.ask(helper, 'search', { words: 'door prices 40 units Pune 2027' })), 'no-web-now', 'two no’s hold for every look')
  // Another job of the same person knows nothing of it.
  assert.equal((await w.ask(await w.job(), 'read', { address: 'https://doors.example/prices' })).status, 'waiting')
  // They write again: then it may be asked.
  w.clock.ms += 1000
  await t.q(`INSERT INTO "CoworkerMessage" ("id","organizationId","jobId","role","text","turn","createdAt") VALUES ('again-'||$1,'firm-a',$1,'person','Do look at the page',9,$2::timestamptz)`, lead.jobId, new Date(w.clock.ms).toISOString())
  assert.equal((await w.ask(lead, 'read', { address: 'https://doors.example/other' })).status, 'waiting')
})
