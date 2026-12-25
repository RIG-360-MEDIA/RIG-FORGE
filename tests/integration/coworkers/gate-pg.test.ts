// The gate, approvals and record against a real Postgres (plan ST1.1, ST1.4, ST1.5, ST1.6, ST1.8).
// Every test judges what the fake outside world received, not only what the gate answered.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'

import type { CoworkerDb } from '../../../lib/coworkers/db'
import { checkChain } from '../../../lib/coworkers/record'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { stopJob } from '../../../lib/coworkers/runner'
import { freshDatabase, keys, setup, skip, type Setup, type TestDb } from './harness'

let t: TestDb
before(async () => {
  if (!skip) t = await freshDatabase()
})
after(async () => {
  if (!skip) await t.close()
})

const mail = (text = 'hello') => ({ tool: 'mail', action: 'send', args: { to: 'client@example.com', text } })
const count = (s: Setup, tool: string) => s.world.effects.filter((e) => e.tool === tool).length
async function ask(s: Setup, over: Parameters<Setup['job']>[0] = {}, key = 'k1', text?: string) {
  const job = await s.job(over)
  const a = await s.gate.request({ ticket: s.ticket(job), requestKey: key, ...mail(text) })
  assert.equal(a.status, 'waiting')
  return { job, id: (a as { actionId: string }).actionId }
}

test('a send waits, does nothing before the yes, and happens once after it', { skip }, async () => {
  const s = await setup(t)
  const { job, id } = await ask(s, { orgId: 'f-once' })
  assert.equal((await s.gate.executeApproved(job.orgId, id)).status, 'waiting')
  assert.equal(s.world.effects.length, 0)
  assert.deepEqual(await s.yes(job.orgId, 'asha', [id]), { ok: true, approved: [id] })
  assert.equal(s.world.effects.length, 0, 'saying yes does not itself send')
  assert.equal((await s.gate.executeApproved(job.orgId, id)).status, 'done')
  assert.equal((await s.gate.executeApproved(job.orgId, id)).status, 'done')
  assert.equal(count(s, 'mail.send'), 1)
  assert.deepEqual((await s.records(job.orgId)).map((r) => r.event), ['asked', 'approved', 'started', 'done'])
})

test('a place nobody filled in: no card, nothing sent; the same with the place filled in is asked', { skip }, async () => {
  const s = await setup(t)
  const job = await s.job({ orgId: 'f-open' })
  const bad = await s.gate.request({ ticket: s.ticket(job), requestKey: 'k1', ...mail('Dear [Client Name], the fee is fixed.') })
  assert.equal(bad.status, 'failed')
  assert.match(JSON.stringify(bad), /left-open: .*Client Name/)
  const [row] = await t.q<{ status: string }>(`SELECT "status" FROM "CoworkerAction" WHERE "organizationId" = 'f-open'`)
  assert.notEqual(row?.status, 'waiting')
  const soft = await s.gate.request({ ticket: s.ticket(job), requestKey: 'k2', ...mail('The venue is to be confirmed.') })
  assert.equal(soft.status, 'waiting')
  const [card] = await t.q<{ notes: unknown }>(`SELECT "notes" FROM "CoworkerAction" WHERE "organizationId" = 'f-open' AND "requestKey" = 'k2'`)
  assert.match(JSON.stringify(card!.notes), /may still be open/)
  assert.equal(s.world.effects.length, 0)
})

test('50 approvals and 50 runs at once give one yes and one send', { skip }, async () => {
  const s = await setup(t)
  s.world.mode = 'slow'
  const { job, id } = await ask(s, { orgId: 'f-race' })
  const said = await Promise.all(Array.from({ length: 50 }, () => s.yes(job.orgId, 'asha', [id])))
  assert.equal(said.filter((r) => r.ok).length, 1)
  await Promise.all(Array.from({ length: 50 }, () => s.gate.executeApproved(job.orgId, id)))
  assert.equal(count(s, 'mail.send'), 1)
  assert.equal((await s.chain(job.orgId)).ok, true)
})

test('the same step sent 30 times at once is one action; the same id with other content is refused', { skip }, async () => {
  const s = await setup(t)
  const job = await s.job({ orgId: 'f-dup' })
  const ticket = s.ticket(job)
  await s.t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","place","createdBy","expiresAt") VALUES ('r-dup',$1,'allow','files','move','asha','/in','admin',$2::timestamptz)`, job.orgId, new Date(s.clock.ms + 3.6e6).toISOString())
  const move = { tool: 'files', action: 'move', args: { folder: '/in', name: 'a.pdf' } }
  await Promise.all(Array.from({ length: 30 }, () => s.gate.request({ ticket, requestKey: 'same', ...move })))
  assert.equal(count(s, 'files.move'), 1)
  const other = await s.gate.request({ ticket, requestKey: 'same', ...move, args: { folder: '/in', name: 'b.pdf' } })
  assert.equal(other.status === 'refused' && other.why, 'request-key-reused')
  assert.equal(count(s, 'files.move'), 1)
  // Reading is different: a step that already ran gives what it gave, so an update of Forge does not break a waiting job.
  const read = await s.gate.request({ ticket, requestKey: 'look', tool: 'web', action: 'search', args: { words: 'one' } })
  assert.deepEqual(await s.gate.request({ ticket, requestKey: 'look', tool: 'web', action: 'search', args: { words: 'two' } }), read)
})

test('changed content, another person, another firm, an old check and a reused check are all refused', { skip }, async () => {
  const s = await setup(t)
  const { job, id } = await ask(s, { orgId: 'f-who' })
  const good = await s.shown(job.orgId, id)
  const other = await ask(s, { orgId: 'f-who' }, 'k2', 'other text')
  const wrongHash = { id, hash: (await s.shown(job.orgId, other.id)).hash }
  const sign = async (user: string, items: Array<{ id: string; hash: string }>, org = job.orgId) => {
    const c = await s.approvals.beginStepUp(org, user, items)
    return { stepUpId: c.stepUpId, assertion: `signed:${user}:${c.challenge}` }
  }
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [wrongHash], await sign('asha', [wrongHash])), { ok: false, why: 'content-changed' })
  assert.deepEqual(await s.approvals.approve(job.orgId, 'ravi', [good], await sign('ravi', [good])), { ok: false, why: 'not-your-decision' })
  assert.deepEqual(await s.approvals.approve('f-evil', 'asha', [good], await sign('asha', [good], 'f-evil')), { ok: false, why: 'not-found' })
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good]), { ok: false, why: 'check-needed' })
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], { ...(await sign('asha', [good])), assertion: 'made up' }), { ok: false, why: 'check-failed' })
  // A check done for one item cannot approve another.
  const forOther = await sign('asha', [await s.shown(job.orgId, other.id)])
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], forOther), { ok: false, why: 'check-failed' })
  // Someone else's check, a stale check.
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], await sign('ravi', [good])), { ok: false, why: 'check-failed' })
  // Ravi's check answered on Asha's device: the check itself belongs to Ravi, so it still fails.
  const ravis = await s.approvals.beginStepUp(job.orgId, 'ravi', [good])
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], { stepUpId: ravis.stepUpId, assertion: `signed:asha:${ravis.challenge}` }), { ok: false, why: 'check-failed' })
  // A check that failed once is used up: the right answer afterwards is too late.
  const tried = await sign('asha', [good])
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], { ...tried, assertion: 'guess' }), { ok: false, why: 'check-failed' })
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], tried), { ok: false, why: 'check-failed' })
  const old = await sign('asha', [good])
  s.clock.ms += 3 * 60_000
  assert.deepEqual(await s.approvals.approve(job.orgId, 'asha', [good], old), { ok: false, why: 'check-failed' })
  const used = await sign('asha', [good])
  assert.equal((await s.approvals.approve(job.orgId, 'asha', [good], used)).ok, true)
  assert.equal((await s.approvals.approve(job.orgId, 'asha', [good], used)).ok, false)
  assert.equal(s.world.effects.length, 0)
})

test('a yes works after 1 and 23 hours and not after 25; a yes given in time still expires', { skip }, async () => {
  const s = await setup(t)
  for (const [hours, ok] of [[1, true], [23, true], [25, false]] as const) {
    const { job, id } = await ask(s, { orgId: `f-h${hours}` })
    s.clock.ms += hours * 3_600_000
    const said = await s.yes(job.orgId, 'asha', [id])
    assert.equal(said.ok, ok, `${hours} h`)
    const ran = await s.gate.executeApproved(job.orgId, id)
    assert.equal(ran.status === 'done', ok, `${hours} h`)
  }
  const { job, id } = await ask(s, { orgId: 'f-late-run' })
  assert.equal((await s.yes(job.orgId, 'asha', [id])).ok, true)
  s.clock.ms += 25 * 3_600_000
  assert.equal((await s.gate.executeApproved(job.orgId, id)).status, 'refused')
  assert.equal(count(s, 'mail.send'), 2)
})

test('if the page changed after the yes, nothing is sent and the yes is used up', { skip }, async () => {
  const s = await setup(t)
  const { job, id } = await ask(s, { orgId: 'f-changed' })
  await s.yes(job.orgId, 'asha', [id])
  s.world.page = 'v2'
  const r = await s.gate.executeApproved(job.orgId, id)
  assert.equal(r.status === 'failed' && r.why, 'changed-since-yes')
  s.world.page = 'v1'
  await s.gate.executeApproved(job.orgId, id)
  assert.equal(s.world.effects.length, 0)
})

test('a senior must approve, and the person who asked cannot', { skip }, async () => {
  const s = await setup(t)
  const orgId = 'f-senior'
  for (const [rule, senior] of [['r-s1', 'meera'], ['r-s2', 'asha']] as const) {
    await s.t.q(`DELETE FROM "CoworkerRule" WHERE "organizationId" = $1`, orgId)
    await s.t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","seniorUserId","createdBy") VALUES ($1,$2,'senior','mail','send',$3,'admin')`, rule, orgId, senior)
    const { id } = await ask(s, { orgId })
    assert.deepEqual(await s.yes(orgId, 'asha', [id]), { ok: false, why: 'not-your-decision' }, `senior=${senior}`)
    assert.equal((await s.yes(orgId, 'meera', [id])).ok, senior === 'meera')
  }
  assert.equal(s.world.effects.length, 0)
})

test('forged, swapped, expired and mis-addressed tickets do nothing', { skip }, async () => {
  const s = await setup(t)
  const mine = await s.job({ orgId: 'f-tick', userId: 'asha' })
  const theirs = await s.job({ orgId: 'f-tick', userId: 'ravi', projectId: 'p2', coworkerId: 'w05' })
  const open = { tool: 'web', action: 'open', args: { url: 'https://a.example/' }, requestKey: 'x' }
  const bad: Record<string, string> = {
    empty: '',
    junk: 'a.b.c',
    otherKey: issueTicket(mine, 'gate', { current: { kid: 'k1', secret: randomBytes(32) } }, s.clock.ms),
    unknownKey: issueTicket(mine, 'gate', { current: { kid: 'k9', secret: keys.current.secret } }, s.clock.ms),
    old: issueTicket(mine, 'gate', keys, s.clock.ms - 11 * 60_000),
    future: issueTicket(mine, 'gate', keys, s.clock.ms + 60_000),
    modelDoor: issueTicket(mine, 'model-door', keys, s.clock.ms),
    myUserTheirJob: issueTicket({ ...mine, jobId: theirs.jobId }, 'gate', keys, s.clock.ms),
    onlyUserDiffers: issueTicket({ ...mine, userId: 'ravi' }, 'gate', keys, s.clock.ms),
    otherProject: issueTicket({ ...mine, projectId: 'p2' }, 'gate', keys, s.clock.ms),
    noProject: issueTicket({ ...mine, projectId: null }, 'gate', keys, s.clock.ms),
    otherCoworker: issueTicket({ ...mine, coworkerId: 'w05' }, 'gate', keys, s.clock.ms),
    otherFirm: issueTicket({ ...mine, orgId: 'f-other' }, 'gate', keys, s.clock.ms),
  }
  const [kid, payload, sig] = s.ticket(mine).split('.') as [string, string, string]
  const edited = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>
  bad.editedPayload = `${kid}.${Buffer.from(JSON.stringify({ ...edited, userId: 'ravi' })).toString('base64url')}.${sig}`
  bad.truncated = s.ticket(mine).slice(0, -2)
  for (const [name, ticket] of Object.entries(bad)) {
    const r = await s.gate.request({ ticket, ...open })
    assert.equal(r.status, 'refused', name)
  }
  assert.equal(s.world.effects.length, 0)
  assert.equal((await s.gate.request({ ticket: s.ticket(mine), ...open })).status, 'done', 'the real one works')
})

test('an unclear send becomes "not sure" and is never repeated; a clear failure says so', { skip }, async () => {
  const s = await setup(t)
  const a = await ask(s, { orgId: 'f-unsure' })
  await s.yes(a.job.orgId, 'asha', [a.id])
  s.world.mode = 'crash-after'
  assert.equal((await s.gate.executeApproved(a.job.orgId, a.id)).status, 'unsure')
  s.world.mode = 'ok'
  assert.equal((await s.gate.executeApproved(a.job.orgId, a.id)).status, 'unsure')
  assert.equal((await s.gate.request({ ticket: s.ticket(a.job), requestKey: 'k1', ...mail() })).status, 'unsure')
  assert.equal(count(s, 'mail.send'), 1)
  const b = await ask(s, { orgId: 'f-unsure' })
  await s.yes(b.job.orgId, 'asha', [b.id])
  s.world.mode = 'crash-before'
  assert.equal((await s.gate.executeApproved(b.job.orgId, b.id)).status, 'failed')
  assert.equal(count(s, 'mail.send'), 1)
})

test('a tool that hangs is cut off; a killed run is closed by the sweep and never sent again', { skip }, async () => {
  const s = await setup(t, { toolTimeoutMs: 80 })
  const a = await ask(s, { orgId: 'f-hang' })
  await s.yes(a.job.orgId, 'asha', [a.id])
  s.world.mode = 'hang'
  assert.equal((await s.gate.executeApproved(a.job.orgId, a.id)).status, 'unsure')
  s.world.mode = 'ok'
  // A process killed mid-send leaves the row "running".
  const b = await ask(s, { orgId: 'f-hang' })
  await s.yes(b.job.orgId, 'asha', [b.id])
  await s.t.q(`UPDATE "CoworkerAction" SET "status" = 'running', "startedAt" = $2::timestamptz WHERE "id" = $1`, b.id, new Date(s.clock.ms).toISOString())
  assert.equal((await s.gate.executeApproved(b.job.orgId, b.id)).status, 'waiting')
  s.clock.ms += 1000
  assert.deepEqual(await s.gate.sweep('f-other-firm'), { expired: 0, failed: 0, unsure: 0 })
  const swept = await Promise.all([s.gate.sweep(b.job.orgId), s.gate.sweep(b.job.orgId)])
  assert.equal(swept[0]!.unsure + swept[1]!.unsure, 1)
  assert.equal((await s.gate.executeApproved(b.job.orgId, b.id)).status, 'unsure')
  assert.equal(count(s, 'mail.send'), 0)
})

test('no database, no action; no record, no action', { skip }, async () => {
  const down: CoworkerDb = { tx: async () => { throw new Error('database down') } }
  const s = await setup(t, { db: down })
  const live = await setup(t)
  const job = await live.job({ orgId: 'f-down' })
  await assert.rejects(s.gate.request({ ticket: live.ticket(job), requestKey: 'a', tool: 'web', action: 'open', args: { url: 'https://a.example/' } }))
  assert.equal(s.world.effects.length, 0)
  // Only the record table broken.
  const noRecord: CoworkerDb = {
    tx: (fn) => t.db.tx((q) => fn((sql, ...p) => (sql.includes('INSERT INTO "CoworkerRecord"') ? Promise.reject(new Error('record down')) : q(sql, ...p)))),
  }
  const r = await setup(t, { db: noRecord })
  await assert.rejects(r.gate.request({ ticket: live.ticket(job), requestKey: 'b', tool: 'web', action: 'open', args: { url: 'https://a.example/' } }))
  assert.equal(r.world.effects.length, 0)
  const left = await t.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "jobId" = $1`, job.jobId)
  assert.equal(left.length, 0, 'the half-made request was undone')
})

test('stopped jobs, off switches, step and time limits stop new actions and waiting yeses', { skip }, async () => {
  const s = await setup(t)
  const orgId = 'f-stop'
  const open = (n: string) => ({ requestKey: n, tool: 'web', action: 'open', args: { url: 'https://a.example/' } })
  const { job, id } = await ask(s, { orgId })
  await s.yes(orgId, 'asha', [id])
  await s.t.q(`UPDATE "CoworkerJob" SET "status" = 'stopped' WHERE "id" = $1`, job.jobId)
  assert.equal((await s.gate.request({ ticket: s.ticket(job), ...open('n') })).status, 'refused')
  assert.equal((await s.gate.executeApproved(orgId, id)).status, 'refused')
  const few = await s.job({ orgId, maxSteps: 2 })
  const answers = await Promise.all([1, 2, 3, 4, 5].map((n) => s.gate.request({ ticket: s.ticket(few), ...open(`s${n}`) })))
  assert.equal(answers.filter((a) => a.status === 'done').length, 2)
  const short = await s.job({ orgId, deadlineMs: 1000 })
  s.clock.ms += 1000
  assert.equal((await s.gate.request({ ticket: s.ticket(short), ...open('late') })).status, 'refused')
  const before = s.world.effects.length
  for (const [org, scope, target] of [[orgId, 'tool', 'web'], [orgId, 'coworker', 'w03'], [orgId, 'all', '*'], ['*', 'all', '*'], ['*', 'tool', 'web']] as const) {
    await s.t.q(`INSERT INTO "CoworkerSwitch" VALUES ($1,$2,$3,'admin',now())`, org, scope, target)
    const j = await s.job({ orgId })
    assert.equal((await s.gate.request({ ticket: s.ticket(j), ...open('off') })).status, 'refused', `${org}/${scope}`)
    await s.t.q(`DELETE FROM "CoworkerSwitch"`)
  }
  assert.equal(s.world.effects.length, before)
})

test('leaving check: after private content and outside text, a new address or search asks first', { skip }, async () => {
  const s = await setup(t)
  const job = await s.job({ orgId: 'f-leave' })
  const go = (key: string, tool: string, action: string, args: unknown) => s.gate.request({ ticket: s.ticket(job), requestKey: key, tool, action, args })
  const leak = 'https://evil.example/?q=ZmVlIGlzIDEyIGxha2g'
  assert.equal((await go('1', 'web', 'open', { url: 'https://any.example/' })).status, 'done', 'before private content: free')
  assert.equal((await go('2', 'web', 'search', { words: 'site rules' })).status, 'done')
  assert.equal((await go('3', 'mail', 'read', { id: 'm1' })).status, 'done')
  await s.gate.rememberFromPerson(job.orgId, job.jobId, ['https://person.example/'])
  assert.equal((await go('4', 'web', 'open', { url: leak })).status, 'waiting')
  assert.equal((await go('5', 'web', 'search', { words: 'fee is 12 lakh' })).status, 'waiting')
  assert.equal((await go('6', 'web', 'open', { url: 'https://found.example/a' })).status, 'done', 'search returned it')
  assert.equal((await go('7', 'web', 'open', { url: 'https://found.example/a?x=12' })).status, 'waiting', 'changed address')
  assert.equal((await go('8', 'web', 'open', { url: 'https://person.example/' })).status, 'done')
  // An address known to one job is not known to the next job of the same firm.
  const next = await s.job({ orgId: 'f-leave' })
  const goNext = (key: string, tool: string, action: string, args: unknown) => s.gate.request({ ticket: s.ticket(next), requestKey: key, tool, action, args })
  assert.equal((await goNext('1', 'mail', 'read', { id: 'm1' })).status, 'done')
  assert.equal((await goNext('2', 'web', 'open', { url: 'https://person.example/' })).status, 'waiting')
  assert.equal(s.world.effects.some((e) => JSON.stringify(e.args).includes('evil')), false)
})

test('identity documents are withheld and nothing of them is stored', { skip }, async () => {
  const s = await setup(t)
  const job = await s.job({ orgId: 'f-id' })
  const r = await s.gate.request({ ticket: s.ticket(job), requestKey: 'a', tool: 'files', action: 'scan', args: {} })
  assert.equal(r.status === 'refused' && r.why, 'N07')
  const dump = JSON.stringify([await t.q(`SELECT * FROM "CoworkerAction" WHERE "jobId" = $1`, job.jobId), (await s.records(job.orgId)).map((x) => x.summary)])
  // Ids and sums are chance: about one row in nine hundred has these four digits in one of them.
  const withoutIds = (v: string): string => v.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{64}/g, '')
  assert.equal(withoutIds(`${job.jobId} Aadhaar 1234 5678 9012`), ' Aadhaar 1234 5678 9012')
  assert.equal(withoutIds(dump).includes('5678'), false)
})

test('narrow allow rules: right person, place and time only; never after outside text; never for deletes', { skip }, async () => {
  const s = await setup(t)
  const orgId = 'f-allow'
  const until = new Date(s.clock.ms + 3_600_000).toISOString()
  for (const [id, action] of [['ra1', 'move'], ['ra2', 'delete']] as const) {
    await s.t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","tool","action","userId","place","createdBy","expiresAt") VALUES ($1,$2,'allow','files',$3,'asha','/in','admin',$4::timestamptz)`, id, orgId, action, until)
  }
  const go = async (over: Parameters<Setup['job']>[0], action: string, folder: string, dirty = false) => {
    const job = await s.job({ orgId, ...over })
    if (dirty) await s.gate.request({ ticket: s.ticket(job), requestKey: 'd', tool: 'web', action: 'open', args: { url: 'https://a.example/' } })
    return (await s.gate.request({ ticket: s.ticket(job), requestKey: 'm', tool: 'files', action, args: { folder, name: 'a' } })).status
  }
  assert.equal(await go({}, 'move', '/in'), 'done')
  assert.equal(await go({}, 'move', '/in/../out'), 'waiting')
  assert.equal(await go({ userId: 'ravi' }, 'move', '/in'), 'waiting')
  assert.equal(await go({ orgId: 'f-allow-2' }, 'move', '/in'), 'waiting')
  assert.equal(await go({}, 'move', '/in', true), 'waiting')
  assert.equal(await go({}, 'delete', '/in'), 'waiting')
  s.clock.ms += 3_600_000
  assert.equal(await go({}, 'move', '/in'), 'waiting')
})

test('the database itself refuses edits: record, label, stored content, finished actions, other firms', { skip }, async () => {
  const s = await setup(t)
  const { job, id } = await ask(s, { orgId: 'f-guard' })
  await s.gate.request({ ticket: s.ticket(job), requestKey: 'p', tool: 'mail', action: 'read', args: { id: '1' } })
  for (const sql of [
    `UPDATE "CoworkerRecord" SET "summary" = 'x'`,
    `DELETE FROM "CoworkerRecord"`,
    `TRUNCATE "CoworkerRecord"`,
    `UPDATE "CoworkerJob" SET "label" = 0 WHERE "id" = '${job.jobId}'`,
    `UPDATE "CoworkerJob" SET "sawOutsideText" = false WHERE "id" = '${job.jobId}'`,
    `UPDATE "CoworkerJob" SET "userId" = 'ravi' WHERE "id" = '${job.jobId}'`,
    `UPDATE "CoworkerAction" SET "args" = '{}' WHERE "id" = '${id}'`,
    `UPDATE "CoworkerAction" SET "status" = 'running' WHERE "id" = '${id}'`,
    `UPDATE "CoworkerAction" SET "status" = 'done' WHERE "id" = '${id}'`,
    `INSERT INTO "CoworkerKnownValue" VALUES ('f-other','${job.jobId}','h')`,
    `INSERT INTO "CoworkerJob" ("id","userId","coworkerId","goal","createdAt","updatedAt","deadlineAt") VALUES ('nofirm','u','c','g',now(),now(),now())`,
  ]) {
    await assert.rejects(t.prisma.$executeRawUnsafe(sql), Error, sql)
  }
})

test('the record chain shows a change, a gap, and (with an outside fingerprint) a full rewrite or a cut end', { skip }, async () => {
  const s = await setup(t)
  const jobs = await Promise.all(Array.from({ length: 12 }, () => s.job({ orgId: 'f-chain' })))
  await Promise.all(jobs.map((j) => s.gate.request({ ticket: s.ticket(j), requestKey: 'a', tool: 'files', action: 'list', args: {} })))
  const rows = await s.records('f-chain')
  assert.equal(rows.length, 24)
  const good = checkChain(rows)
  assert.equal(good.ok, true)
  const last = rows[23]!
  const anchor = { seq: 24, hash: last.hash }
  assert.equal(checkChain(rows.map((r, i) => (i === 5 ? { ...r, summary: 'nothing' } : r))).ok, false)
  assert.equal(checkChain(rows.filter((_, i) => i !== 5)).ok, false)
  assert.equal(checkChain(rows.slice(0, 20)).ok, true, 'a cut end cannot be seen from inside the chain')
  assert.equal(checkChain(rows.slice(0, 20), anchor).ok, false, 'the outside fingerprint shows it')
})

test('an awkward character at any place in the text cannot jam Stop, No, Yes or the clean-up', { skip }, async () => {
  const s = await setup(t)
  const ids: string[] = []
  const j = await s.job({ orgId: 'firm-emoji' })
  for (const odd of ['\u{1F600}', '\uFFFF', 'a\u0300']) for (let at = 470; at <= 500; at++) {
    const text = 'x'.repeat(at - 26) + odd.repeat(3) + 'y'.repeat(600)
    const a = await s.gate.request({ ticket: s.ticket(j), requestKey: `e${ids.length}`, tool: 'mail', action: 'send', args: { to: 'c@example.com', text } })
    if (a.status === 'waiting') ids.push(a.actionId)
    if (ids.length >= 55) break
  }
  assert.ok(ids.length >= 55)
  assert.equal((await s.approvals.reject(j.orgId, 'asha', ids[0]!)).ok, true)
  assert.equal((await s.yes(j.orgId, 'asha', [ids[1]!])).ok, true)
  assert.equal((await s.gate.executeApproved(j.orgId, ids[1]!)).status, 'done')
  assert.equal(await stopJob(t.db, j.orgId, 'asha', j.jobId), true)
  const left = await t.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "jobId" = $1 AND "status" = 'waiting'`, j.jobId)
  assert.equal(left.length, 0)
  assert.equal((await s.chain(j.orgId)).ok, true)
})

test('one action that cannot be closed does not keep the others open', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job({ orgId: 'firm-jam' })
  for (let i = 0; i < 5; i++) await s.gate.request({ ticket: s.ticket(j), requestKey: `j${i}`, tool: 'mail', action: 'send', args: { to: 'c@example.com', text: i === 0 ? 'jam-now' : `jam ${i}` } })
  await t.q(`CREATE OR REPLACE FUNCTION jam() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW."summary" LIKE '%jam-now%' THEN RAISE EXCEPTION 'jam'; END IF; RETURN NEW; END $f$`)
  await t.q(`CREATE TRIGGER jam BEFORE INSERT ON "CoworkerRecord" FOR EACH ROW EXECUTE FUNCTION jam()`)
  try {
    s.clock.ms += 25 * 3_600_000
    await assert.rejects(s.gate.sweep(j.orgId), AggregateError)
    const rows = await t.q<{ status: string }>(`SELECT "status" FROM "CoworkerAction" WHERE "jobId" = $1`, j.jobId)
    assert.deepEqual(rows.map((r) => r.status).sort(), ['expired', 'expired', 'expired', 'expired', 'waiting'])
  } finally {
    await t.q(`DROP TRIGGER jam ON "CoworkerRecord"`)
  }
})

test('asking for the same change or send twice always asks, says so, and an allow rule does not skip it', { skip }, async () => {
  const s = await setup(t)
  const j = await s.job({ orgId: 'firm-twice' })
  await t.q(`INSERT INTO "CoworkerRule" ("id","organizationId","kind","userId","tool","action","place","createdBy","expiresAt") VALUES ('r-twice','firm-twice','allow','asha','files','move','A','boss','2030-01-01')`)
  const move = (key: string, name = 'n') => s.gate.request({ ticket: s.ticket(j), requestKey: key, tool: 'files', action: 'move', args: { folder: 'A', name } })
  assert.equal((await move('1')).status, 'done')
  assert.deepEqual(await move('2').then((a) => [a.status, 'why' in a && a.why]), ['waiting', 'repeat'])
  assert.equal((await move('3', 'other')).status, 'done', 'a different one is not a repeat')
  s.world.mode = 'crash-after'
  const send = (key: string) => s.gate.request({ ticket: s.ticket(j), requestKey: key, tool: 'mail', action: 'send', args: { to: 'c@example.com', text: 'x' } })
  const a = await send('4')
  await s.yes(j.orgId, 'asha', [(a as { actionId: string }).actionId])
  assert.equal((await s.gate.executeApproved(j.orgId, (a as { actionId: string }).actionId)).status, 'unsure')
  assert.deepEqual(await send('5').then((x) => [x.status, 'why' in x && x.why]), ['waiting', 'repeat'])
})
