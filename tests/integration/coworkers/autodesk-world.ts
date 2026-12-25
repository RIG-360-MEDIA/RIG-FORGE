// A pretended Autodesk that behaves as its documentation says, also with its unpleasant sides, and a small firm that uses it
// through the real gate. All names, projects and files are made up.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

process.env.FIELD_ENCRYPTION_KEY ??= randomBytes(24).toString('hex')

import { Approvals } from '../../../lib/coworkers/approvals'
import { Autodesk } from '../../../lib/coworkers/autodesk'
import { AutodeskKeys } from '../../../lib/coworkers/autodesk-keys'
import { AutodeskSignIns } from '../../../lib/coworkers/autodesk-sign-in'
import { Gate, rememberKnown } from '../../../lib/coworkers/gate'
import type { OutboundResponse } from '../../../lib/coworkers/outbound'
import { issueTicket } from '../../../lib/coworkers/ticket'
import { autodeskTools } from '../../../lib/coworkers/tools-autodesk'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { answer, asha, boss, must, Outside, ravi, zoya, type Seen } from './connect-world'
import { fakeVerify, freshDatabase, keys, oddResult, type TestDb } from './harness'

export { asha, boss, must, ravi, zoya }
export const FORGE = 'https://forge.example'
export const APP = { clientId: 'forge-test-number', clientSecret: 'forge-test-secret-91' }
export const API = 'developer.api.autodesk.com'
export const S3 = 'wip-dm-prod.s3.amazonaws.com'
export const HUB = 'b.11111111-aaaa-4aaa-8aaa-111111111111'
export const P1 = { hub: HUB, id: 'b.22222222-bbbb-4bbb-8bbb-222222222222', name: 'River House' }
/** The company the projects belong to. */
export const FIRM = 'Studio One'
export const OLD = { hub: HUB, id: 'b.33333333-cccc-4ccc-8ccc-333333333333', name: 'Old Mill' }
export const TOP = 'urn:adsk.wipprod:fs.folder:co.top'
export const PLAN = { id: 'urn:adsk.wipprod:dm.lineage:plan', name: 'A-101 Plan.pdf' }
export const ISSUE = { id: '44444444-dddd-4ddd-8ddd-444444444444', number: 12, title: 'Stair is too narrow' }
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF')

interface Grant { user: string; scope: string; refresh: string; dead: boolean }
export interface Trouble { /** How the next answers to this path go wrong. */ at: RegExp; reply: (s: Seen) => OutboundResponse | Promise<OutboundResponse>; times: number }

/** Autodesk itself: sign-in, files, issues, and the place files are fetched from. */
export class PretendAutodesk {
  readonly codes = new Map<string, { challenge: string; redirect: string; scope: string; user: string }>()
  readonly grants = new Map<string, Grant>()
  readonly usedRefresh = new Set<string>()
  readonly revoked: string[] = []
  readonly asked: Array<Record<string, string>> = []
  readonly signed = new Map<string, number>()
  trouble: Trouble[] = []
  projects: Array<{ id: string; name: string; type: string }> = [{ ...P1, type: 'ACC' }, { ...OLD, type: 'BIM360' }]
  hubs = [{ id: HUB, name: 'Studio One', region: 'EMEA' }]
  entries: Array<{ id: string; name: string; folder?: boolean; versions?: Array<{ number: number; by: string; bytes: Buffer; size?: number }> }> = []
  issues: Array<Record<string, unknown>> = []
  comments: Array<{ id: string; body: string; createdAt: string; createdBy: string }> = []
  posted = 0
  /** What Autodesk says about who signed in, when it is not simply their own address. */
  email: unknown = undefined
  fileHost = S3
  pageSize = 200
  constructor(private readonly now: () => number) { this.reset() }

  reset(): void {
    this.trouble = []; this.email = undefined; this.comments = []; this.posted = 0; this.fileHost = S3; this.pageSize = 200
    this.hubs = [{ id: HUB, name: 'Studio One', region: 'EMEA' }]
    this.projects = [{ ...P1, type: 'ACC' }, { ...OLD, type: 'BIM360' }]
    this.entries = [
      { id: 'urn:adsk.wipprod:fs.folder:co.plans', name: 'Plans', folder: true },
      { ...PLAN, versions: [{ number: 1, by: 'Asha Rao', bytes: PDF }, { number: 2, by: 'Ravi Nair', bytes: Buffer.concat([PDF, Buffer.from('\n% second')]) }] },
      { id: 'urn:adsk.wipprod:dm.lineage:model', name: 'Tower.rvt', versions: [{ number: 1, by: 'Asha Rao', bytes: Buffer.from('not a kind that is opened \u0000\u0001\u0002') }] },
    ]
    this.issues = [{ ...ISSUE, displayId: ISSUE.number, description: 'Only 90 cm between the walls.', status: 'open', dueDate: '2027-01-10', locationDetails: 'Level 2', commentCount: 0, createdAt: '2026-12-20T05:00:00Z', updatedAt: '2026-12-21T05:00:00Z', closedAt: null, deleted: false, permittedActions: ['add_comment'] }]
  }
  /** The person says yes on Autodesk's own page. What comes back in the address. */
  approve(address: string, user: string): { state: string; code: string; error: null; description: null } {
    const p = new URL(address).searchParams
    assert.equal(new URL(address).origin + new URL(address).pathname, `https://${API}/authentication/v2/authorize`)
    assert.equal(p.get('client_id'), APP.clientId)
    // With openid a nonce must be there: https://aps.autodesk.com/en/docs/oauth/v2/reference/http/authorize-GET/
    if (p.get('scope')!.split(' ').includes('openid')) assert.ok(p.get('nonce'), 'nonce is missing')
    const code = `code-${randomUUID()}`
    this.codes.set(code, { challenge: p.get('code_challenge')!, redirect: p.get('redirect_uri')!, scope: p.get('scope')!, user })
    return { state: p.get('state')!, code, error: null, description: null }
  }
  private pair(user: string, scope: string): OutboundResponse {
    const [key, refresh] = [`key-${randomUUID()}`, `renew-${randomUUID()}`]
    this.grants.set(key, { user, scope, refresh, dead: false })
    return answer(200, { access_token: key, token_type: 'Bearer', expires_in: 3599, refresh_token: refresh })
  }
  private token(s: Seen): OutboundResponse {
    const f = Object.fromEntries(new URLSearchParams(s.body))
    this.asked.push(f)
    if (s.headers.authorization !== `Basic ${Buffer.from(`${APP.clientId}:${APP.clientSecret}`).toString('base64')}`) return answer(401, { error: 'invalid_client', error_description: 'The client_id specified does not have access to the api product' })
    if ('client_id' in f) return answer(400, { error: 'invalid_request', error_description: 'client_id in body and header' })
    if (f.grant_type === 'authorization_code') {
      const c = this.codes.get(f.code ?? '')
      this.codes.delete(f.code ?? '')
      if (!c) return answer(400, { error: 'invalid_grant', error_description: 'The authorization code is invalid.' })
      if (c.redirect !== f.redirect_uri || createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== c.challenge) return answer(400, { error: 'invalid_grant', error_description: 'PKCE verification failed.' })
      return this.pair(c.user, c.scope)
    }
    const [old] = [...this.grants.values()].filter((g) => g.refresh === f.refresh_token)
    if (!old || old.dead || this.usedRefresh.has(old.refresh)) return answer(400, { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired.' })
    this.usedRefresh.add(old.refresh)
    return this.pair(old.user, old.scope)
  }
  private revoke(s: Seen): OutboundResponse {
    const token = new URLSearchParams(s.body).get('token')!
    this.revoked.push(token)
    for (const [k, g] of this.grants) if (k === token || g.refresh === token) g.dead = true
    return answer(200, '')
  }
  /** Every key ends here, as after an hour. */
  endKeys(): void { for (const [k, g] of [...this.grants]) this.grants.set(`${k}-ended`, g), this.grants.delete(k) }

  readonly reply = async (s: Seen): Promise<OutboundResponse> => {
    const wrong = this.trouble.find((t) => t.times > 0 && t.at.test(`${s.method} ${s.path}`))
    if (wrong) { wrong.times -= 1; return wrong.reply(s) }
    if (s.path === '/authentication/v2/token') return this.token(s)
    if (s.path === '/authentication/v2/revoke') return this.revoke(s)
    const g = this.grants.get((s.headers.authorization ?? '').replace('Bearer ', ''))
    if (!g || g.dead) return answer(401, { developerMessage: 'The token has expired or is invalid' })
    // openid is a must, and the address comes only with `email`: https://aps.autodesk.com/en/docs/profile/v2/developers_guide/custom_scopes/
    if (s.path === '/userinfo') return g.scope.includes('openid') ? answer(200, { sub: `id-${g.user}`, ...(g.scope.split(' ').includes('email') ? { email: this.email ?? `${g.user}@studio.example`, email_verified: true } : {}) }) : answer(403, { errorCode: 'invalid_scope' })
    const u = new URL(s.address)
    const path = decodeURIComponent(u.pathname)
    const write = s.method !== 'GET'
    if (!g.scope.split(' ').includes(write ? 'data:write' : 'data:read')) return answer(403, { developerMessage: 'Token does not have the privilege for this request.' })
    return this.data(path, u.searchParams, s)
  }
  private paged(all: unknown[], q: URLSearchParams, included: (x: never) => unknown[] = () => []): OutboundResponse {
    const [page, size] = [Number(q.get('page[number]') ?? 0), Math.min(this.pageSize, Number(q.get('page[limit]') ?? 200))]
    const some = all.slice(page * size, (page + 1) * size)
    // The next address leads elsewhere on purpose: nobody may simply follow it with a key.
    return answer(200, { jsonapi: { version: '1.0' }, links: { ...((page + 1) * size < all.length ? { next: { href: `https://elsewhere.example/next?page=${page + 1}` } } : {}) }, data: some, included: some.flatMap((x) => included(x as never)) })
  }
  private version(e: (typeof this.entries)[number], v: { number: number; by: string; bytes: Buffer; size?: number }): Record<string, unknown> {
    return { type: 'versions', id: `${e.id}?version=${v.number}`, attributes: { name: e.name, displayName: e.name, versionNumber: v.number, storageSize: v.size ?? v.bytes.length, fileType: e.name.split('.').pop(), createTime: `2026-12-1${v.number}T05:00:00Z`, createUserName: v.by, lastModifiedTime: `2026-12-1${v.number}T05:00:00Z` }, relationships: { storage: { data: { type: 'objects', id: `urn:adsk.objects:os.object:wip.dm.prod/${encodeURIComponent(e.id)}-${v.number}` } } } }
  }
  private data(path: string, q: URLSearchParams, s: Seen): OutboundResponse {
    if (path === '/project/v1/hubs') return answer(200, { data: this.hubs.map((h) => ({ type: 'hubs', id: h.id, attributes: { name: h.name, region: h.region } })) })
    const hub = this.hubs.find((h) => path === `/project/v1/hubs/${h.id}`)
    if (hub) return answer(200, { data: { type: 'hubs', id: hub.id, attributes: { name: hub.name, region: hub.region } } })
    if (path === `/project/v1/hubs/${HUB}/projects`) return this.paged(this.projects.filter((p) => !q.get('filter[id]') || p.id === q.get('filter[id]')).map((p) => ({ type: 'projects', id: p.id, attributes: { name: p.name, extension: { data: { projectType: p.type } } } })), q)
    if (path === `/project/v1/hubs/${HUB}/projects/${P1.id}/topFolders`) return answer(200, { data: [{ type: 'folders', id: TOP, attributes: { name: 'Project Files', displayName: 'Project Files', objectCount: this.entries.length } }] })
    if (path === `/data/v1/projects/${P1.id}/folders/${TOP}/contents`) return this.paged(this.entries.map((e) => (e.folder ? { type: 'folders', id: e.id, attributes: { name: e.name, displayName: e.name, objectCount: 3 } } : { type: 'items', id: e.id, attributes: { displayName: e.name }, relationships: { tip: { data: { type: 'versions', id: `${e.id}?version=${e.versions!.at(-1)!.number}` } } } })), q,
      (x: { id: string }) => { const e = this.entries.find((o) => o.id === x.id)!; return e.folder ? [] : [this.version(e, e.versions!.at(-1)!)] })
    const item = /^\/data\/v1\/projects\/(.+)\/items\/(.+)\/versions$/.exec(path)
    if (item && item[1] === P1.id) { const e = this.entries.find((o) => o.id === item[2]); return e?.versions ? this.paged(e.versions.map((v) => this.version(e, v)), q) : answer(404, { errors: [{ code: 'NOT_FOUND' }] }) }
    const object = /^\/oss\/v2\/buckets\/wip\.dm\.prod\/objects\/(.+)\/signeds3download$/.exec(path)
    if (object) {
      const b = this.bytesOf(object[1]!)
      if (!b) return answer(404, {})
      const token = randomUUID()
      this.signed.set(token, this.now() + Number(q.get('minutesExpiration') ?? 2) * 60_000)
      return answer(200, { status: 'complete', url: `https://${this.fileHost}/${encodeURIComponent(object[1]!)}?X-Amz-Signature=${token}`, size: b.length, sha1: createHash('sha1').update(b).digest('hex') })
    }
    return this.issuePart(path, q, s)
  }
  bytesOf(key: string): Buffer | null { for (const e of this.entries) for (const v of e.versions ?? []) if (key === `${e.id}-${v.number}` || key === `${encodeURIComponent(e.id)}-${v.number}`) return v.bytes; return null }
  private issuePart(path: string, q: URLSearchParams, s: Seen): OutboundResponse {
    // The number without "b.": with it Autodesk knows no such project.
    const base = `/construction/issues/v1/projects/${P1.id.slice(2)}/issues`
    if (!path.startsWith(base)) return answer(404, { title: 'Not found' })
    const [limit, offset] = [Math.min(100, Number(q.get('limit') ?? 100)), Number(q.get('offset') ?? 0)]
    const list = (all: unknown[]): OutboundResponse => answer(200, { pagination: { limit, offset, totalResults: all.length }, results: all.slice(offset, offset + limit) })
    const rest = path.slice(base.length).split('/').filter(Boolean)
    if (rest.length === 0) return list(this.issues.filter((i) => (!q.get('filter[status]') || i.status === q.get('filter[status]')) && (!q.get('filter[search]') || String(i.title).toLowerCase().includes(q.get('filter[search]')!.toLowerCase()))))
    const issue = this.issues.find((i) => i.id === rest[0])
    if (!issue) return answer(404, { title: 'Not found' })
    if (rest.length === 1) return answer(200, issue)
    if (s.method === 'GET') return list([...this.comments].reverse())
    this.posted += 1
    const c = { id: randomUUID(), body: (JSON.parse(s.body) as { body: string }).body, createdAt: new Date(this.now()).toISOString(), createdBy: 'A3RGM375QTZ7' }
    this.comments.push(c)
    return answer(201, c)
  }
  /** The place files lie. It knows no key, and an old address no longer works. */
  readonly files = async (s: Seen): Promise<OutboundResponse> => {
    const u = new URL(s.address)
    if ((this.signed.get(u.searchParams.get('X-Amz-Signature') ?? '') ?? 0) < this.now()) return { ...answer(403, '<Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>') }
    const b = this.bytesOf(decodeURIComponent(u.pathname.slice(1)))
    return b ? { url: s.address, status: 200, headers: {}, body: b } : answer(404, '')
  }
}

export async function autodeskWorld() {
  const t: TestDb = await freshDatabase()
  for (const [id, org, role] of [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,$1,$3,true)`, id, org, role)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,false,false,60000,4000,0,0,'{tools}',true)`)
  const clock = { ms: Date.parse('2026-12-23T04:00:00Z') }
  const now = (): number => clock.ms
  const [out, far] = [new Outside(), new PretendAutodesk(now)]
  const waits: number[] = []
  const page = new AutodeskSignIns({ db: t.db, clientId: APP.clientId, now })
  const held = new AutodeskKeys({ db: t.db, fetcher: out.fetch, app: APP, now, pauseMs: 20 })
  const door = new Autodesk({ keys: held, fetcher: out.fetch, sleep: async (ms) => { waits.push(ms) } })
  const registry = new ToolRegistry(autodeskTools(door, t.db))
  const stillHere = async (q: TestDb['q'], orgId: string, userId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $2 AND "organizationId" = $1 AND "isActive"`, orgId, userId)).length === 1
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, stillHere, mayUse: async () => true })
  const approvals = new Approvals({ db: t.db, verifyAssertion: fakeVerify, now })
  const run = async (): Promise<number> => { let n = 0; while (n < 20 && (await held.runOne())) n++; return n }
  /** All the way to connected. */
  const connect = async (who = asha, comments = false): Promise<void> => {
    if (!(await page.look(who)).on) must(await page.turn(who.orgId === 'firm-a' ? boss : zoya, true))
    const r = must(await page.begin(who, { comments }, FORGE))
    must(await page.cameBack(who, far.approve((r as { address: string }).address, who.userId)))
    await run()
    assert.equal((await page.look(who)).state, 'signed-in')
  }
  const job = async (who = asha) => {
    const jobId = randomUUID()
    const at = new Date(now()).toISOString()
    await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,'w05','Look at the plan','working','qwen',$4::timestamptz,$4::timestamptz,$5::timestamptz)`, jobId, who.orgId, who.userId, at, new Date(now() + 7 * 86_400_000).toISOString())
    await rememberKnown(t.q, who.orgId, jobId, [])
    return { jobId, act: (action: string, args: unknown, requestKey: string = randomUUID()) => gate.request({ ticket: issueTicket({ ...who, projectId: null, jobId, coworkerId: 'w05' }, 'gate', keys, now()), tool: 'autodesk', action, args, requestKey }) }
  }
  const cards = (jobId: string) => t.q<{ id: string; hash: string; status: string; reason: string | null }>(`SELECT "id","hash","status","reason" FROM "CoworkerAction" WHERE "jobId" = $1 ORDER BY "createdAt","id"`, jobId)
  const yes = async (who: typeof asha, ids: string[]) => {
    const items = await Promise.all(ids.map(async (id) => ({ id, hash: (await t.q<{ hash: string }>(`SELECT "hash" FROM "CoworkerAction" WHERE "id" = $1`, id))[0]!.hash })))
    const s = await approvals.beginStepUp(who.orgId, who.userId, items)
    return approvals.approve(who.orgId, who.userId, items, { stepUpId: s.stepUpId, assertion: `signed:${who.userId}:${s.challenge}` })
  }
  const clean = async (): Promise<void> => {
    clock.ms += 60_000
    for (const x of ['CoworkerAutodeskSignIn', 'CoworkerAutodeskFirm', 'CoworkerSwitch']) await t.q(`DELETE FROM "${x}"`)
    far.reset(); far.grants.clear(); far.codes.clear(); far.usedRefresh.clear(); far.revoked.length = 0; far.asked.length = 0; far.signed.clear(); waits.length = 0; out.seen.length = 0
    out.hosts.clear(); out.hosts.set(API, far.reply); out.hosts.set(S3, far.files)
  }
  return { t, q: t.q, db: t.db, clock, now, out, far, waits, page, held, door, registry, gate, approvals, run, connect, job, cards, yes, clean, close: t.close }
}
export type AutodeskWorld = Awaited<ReturnType<typeof autodeskWorld>>
