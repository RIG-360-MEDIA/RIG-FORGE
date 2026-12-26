// A small firm with added tools, the real gate, and pretend outside services that can misbehave on purpose.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'

process.env.FIELD_ENCRYPTION_KEY ??= randomBytes(24).toString('hex')

import { CheckRunner } from '../../../lib/coworkers/check-run'
import { toolTest } from '../../../lib/coworkers/check-tool'
import { Gate, rememberKnown } from '../../../lib/coworkers/gate'
import type { OutboundRequest, OutboundResponse } from '../../../lib/coworkers/outbound'
import { describePlugin } from '../../../lib/coworkers/plugin-client'
import { Plugins, type PluginAction, type PluginInput } from '../../../lib/coworkers/plugins'
import { SignInRunner } from '../../../lib/coworkers/sign-in-run'
import { SignIns } from '../../../lib/coworkers/sign-in'
import { socialDoor } from '../../../lib/coworkers/social'

import { issueTicket } from '../../../lib/coworkers/ticket'
import { ToolRegistry } from '../../../lib/coworkers/tools'
import { addedTools, lookAtNew } from '../../../lib/coworkers/tools-added'
import { CHECK_TOOL, CHECKER, checkTools } from '../../../lib/coworkers/tools-check'
import { fakeTools, freshDatabase, keys, newWorld, oddResult, type TestDb } from './harness'

export const GOOD_KEY = ['forge', 'test', 'key', '0123456789'].join('-')
export const P = (orgId: string, userId: string) => ({ orgId, userId })
export const [boss, asha, ravi, zoya] = [P('firm-a', 'boss'), P('firm-a', 'asha'), P('firm-a', 'ravi'), P('firm-b', 'zoya')]
export const must = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { assert.ok(r.ok, JSON.stringify(r)); return r as Extract<T, { ok: true }> }

export interface Seen { address: string; host: string; path: string; method: string; headers: Record<string, string>; body: string }
export type Reply = (s: Seen) => OutboundResponse | Promise<OutboundResponse>
export const answer = (status: number, body: unknown, headers: Record<string, string> = {}): OutboundResponse => ({ url: 'x', status, headers: { 'content-type': 'application/json', ...headers }, body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) })

/** The outside: every host is a function. A host nobody made does not exist. */
export class Outside {
  readonly hosts = new Map<string, Reply>()
  readonly seen: Seen[] = []
  readonly fetch = async (address: string, req: OutboundRequest = {}): Promise<OutboundResponse> => {
    const u = new URL(address)
    assert.equal(req.httpsOnly, true, 'only secure addresses')
    assert.equal(req.maxRedirects, 0, 'a key never follows a redirect')
    const s: Seen = { address, host: u.host, path: `${u.pathname}${u.search}`, method: req.method ?? 'GET', headers: req.headers ?? {}, body: Buffer.from(req.body ?? '').toString('utf8') }
    this.seen.push(s)
    const host = this.hosts.get(u.host)
    if (!host) throw new Error('no such host')
    return host(s)
  }
  to(host: string): Seen[] { return this.seen.filter((s) => s.host === host) }
}

export interface ToolServer { tools: Array<{ name: string; description: string; inputSchema: object; outputSchema?: object }>; ran: Array<{ name: string; args: unknown; key: string }>; /** Null: any key may call. The list is always open. */ key: string | null; say: (name: string, args: unknown) => object }
export const RATE = { name: 'get_rate', description: 'Price of a material', inputSchema: { type: 'object', properties: { item: { type: 'string', description: 'What to look for' } }, required: ['item'] } }
export const ORDER = { name: 'place_order', description: 'Order a material', inputSchema: { type: 'object', properties: { item: { type: 'string' }, bags: { type: 'integer', minimum: 1 } }, required: ['item', 'bags'] } }
export function toolServer(o: Partial<ToolServer> = {}): { server: ToolServer; reply: Reply } {
  const server: ToolServer = { tools: [RATE, ORDER], ran: [], key: null, say: () => ({ content: [{ type: 'text', text: 'Rate is 540 per bag.' }] }), ...o }
  return { server, reply: (s) => {
    const m = JSON.parse(s.body) as { id: number; method: string; params: { name: string; arguments: unknown } }
    const say = (result: object): OutboundResponse => answer(200, { jsonrpc: '2.0', id: m.id, result: { resultType: 'complete', ...result } })
    if (m.method === 'tools/list') return say({ tools: server.tools })
    if (server.key !== null && s.headers.authorization !== `Bearer ${server.key}`) return answer(401, 'no')
    server.ran.push({ name: m.params.name, args: m.params.arguments, key: s.headers.authorization ?? '' })
    return say(server.say(m.params.name, m.params.arguments))
  } }
}

export const MCP: PluginInput = { kind: 'mcp', name: 'Materials', address: 'https://tools.example/mcp', secret: GOOD_KEY, secretHeader: 'authorization', settings: {}, actions: [] }
export const PRICE: PluginAction = { name: 'price', describe: 'Price of an item', schema: { type: 'object', properties: { id: { type: 'string' }, city: { type: 'string' } }, required: ['id'] }, risk: 'R', on: true, method: 'GET', path: '/items/{id}' }
export const SVC: PluginInput = { ...MCP, kind: 'service', name: 'Shop', address: 'https://shop.example/api', secretHeader: 'x-api-key', actions: [PRICE] }

export async function connectWorld() {
  const t: TestDb = await freshDatabase()
  for (const [id, org, role] of [['boss', 'firm-a', 'ADMIN'], ['asha', 'firm-a', 'EMPLOYEE'], ['ravi', 'firm-a', 'EMPLOYEE'], ['zoya', 'firm-b', 'ADMIN']]) await t.q(`INSERT INTO "User" ("id","organizationId","name","role","isActive") VALUES ($1,$2,$1,$3,true)`, id, org, role)
  await t.q(`INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled") VALUES ('*','qwen','Qwen','q','http://x',true,false,false,60000,4000,0,0,'{tools}',true)`)
  const clock = { ms: Date.parse('2026-12-23T04:00:00Z') }
  const now = (): number => clock.ms
  const out = new Outside()
  const plugins = new Plugins({ db: t.db, now })
  const signIns = new SignIns({ db: t.db, now })
  const signInRun = new SignInRunner({ db: t.db, fetcher: out.fetch, plugins, now, pauseMs: 20 })
  const registry = new ToolRegistry([...fakeTools(newWorld()), ...addedTools({ db: t.db, plugins, fetcher: out.fetch, withKey: signInRun.withKey }), ...checkTools({ plugins, fetcher: out.fetch, social: socialDoor(out.fetch), withKey: signInRun.withKey })])
  const stillHere = async (q: TestDb['q'], orgId: string, userId: string): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $2 AND "organizationId" = $1 AND "isActive"`, orgId, userId)).length === 1
  const gate = new Gate({ oddResult, db: t.db, tools: registry, keys, now, stillHere, mayUse: async (id, tool) => (tool === CHECK_TOOL) === (id === CHECKER) })
  const checks = new CheckRunner({ db: t.db, stillHere, now, does: { tool: toolTest({ db: t.db, gate, keys, plugins, now }) } })
  const look = (): Promise<boolean> => lookAtNew(plugins, (p) => signInRun.withKey(p, (key) => describePlugin(key, out.fetch)))
  const view = async (id: string, who = boss) => (await plugins.list(who)).find((p) => p.id === id)!
  /** Adds the tool server and accepts these actions. */
  const accepted = async (risks: Record<string, 'R' | 'C' | 'S' | 'X'> = { get_rate: 'R', place_order: 'S' }, input: PluginInput = MCP): Promise<{ id: string; name: string }> => {
    const { id } = must(await plugins.add(boss, input))
    await look()
    must(await plugins.review(boss, id, { fingerprint: (await view(id)).fingerprint!, choices: Object.entries(risks).map(([name, risk]) => ({ name, risk, on: true })) }))
    return { id, name: input.name }
  }
  /** A running job of this person, with its way to the gate. */
  const job = async (who = asha, coworkerId = 'forgie', given: string[] = []) => {
    const jobId = randomUUID()
    const at = new Date(now()).toISOString()
    await t.q(`INSERT INTO "CoworkerJob" ("id","organizationId","userId","coworkerId","goal","status","modelId","createdAt","updatedAt","deadlineAt") VALUES ($1,$2,$3,$4,'Find the price of cement','working','qwen',$5::timestamptz,$5::timestamptz,$6::timestamptz)`, jobId, who.orgId, who.userId, coworkerId, at, new Date(now() + 7 * 86_400_000).toISOString())
    // What the person named themselves may go out again.
    await rememberKnown(t.q, who.orgId, jobId, given)
    return { jobId, act: (tool: string, action: string, args: unknown, requestKey: string = randomUUID()) => gate.request({ ticket: issueTicket({ ...who, projectId: null, jobId, coworkerId }, 'gate', keys, now()), tool, action, args, requestKey }) }
  }
  /** Everything the admin asked for, as the worker does it. */
  const check = async (): Promise<number> => { let n = 0; while (await checks.runOne('tool')) n++; return n }
  const clean = async (): Promise<void> => { /* Each test has a minute of its own, so "the newest" is never one of the test before. */ clock.ms += 60_000; await t.q(`DELETE FROM "CoworkerPlugin"`); await t.q(`DELETE FROM "CoworkerCheck"`); await t.q(`DELETE FROM "CoworkerSwitch"`); await t.q(`DELETE FROM "CoworkerSignIn"`); await t.q(`DELETE FROM "CoworkerSignInClient"`); out.hosts.clear(); out.seen.length = 0 }
  return { t, q: t.q, db: t.db, clock, now, out, plugins, signIns, signInRun, registry, gate, checks, check, look, view, accepted, job, clean, close: t.close }
}
export type ConnectWorld = Awaited<ReturnType<typeof connectWorld>>
