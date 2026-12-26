/**
 * Tools an admin adds without a new release (T35): a tool server, or a web service they describe. The admin reads every
 * action and says how risky it is; until then nothing can use it. If the server later says something else, it is paused.
 * This file only keeps the list. Only the worker talks to the outside.
 */
import { createHash, randomUUID } from 'node:crypto'

import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import { z } from 'zod'

import { cleanActions, type TextNote } from './added-text'
import { canonicalJson } from './canonical'
import { askCheck, healthOf, lastChecks, type Health } from './checks'
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { endSignIns } from './sign-in'
import { RISKS, type Risk } from './tools'
import { saysItChanges } from './writes'

export type PluginKind = 'mcp' | 'service' | 'social'
export interface PluginAction { name: string; describe: string; schema: Record<string, unknown>; /** What comes back, in short. */ gives?: string; risk: Risk; on: boolean; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path?: string; /** Only these parts of the answer, like "user.login". */ keep?: string[]; /** The form of answer to ask for. */ accept?: string }
export interface Plugin {
  id: string; organizationId: string; kind: PluginKind; name: string; address: string; secret: string | null; secretHeader: string; settings: Record<string, string>
  actions: PluginAction[]; seen: PluginAction[] | null; /** What was taken out of its texts, or left out. */ notes: TextNote[]; status: 'checking' | 'review' | 'on' | 'off' | 'changed'; statusReason: string | null; version: number; older: Array<{ version: number; actions: PluginAction[] }>
  test: PluginTest | null; /** Off until its test gives a good answer, then on by itself. */ onWhenGood: boolean; goodAt: Date | null; faultAt: Date | null; fault: string | null
}
/** One reading action with its details, that the admin chose to try the connection with. */
export interface PluginTest { action: string; details: Record<string, unknown> }
export type PluginView = Omit<Plugin, 'secret' | 'organizationId' | 'older' | 'goodAt' | 'faultAt' | 'fault'> & { hasSecret: boolean; canGoBack: boolean; fingerprint: string | null; health: Health }
export type PluginFailure = 'not-allowed' | 'not-found' | 'bad-tool' | 'name-taken' | 'no-lock' | 'too-many-tools' | 'content-changed' | 'bad-test'
export type PluginResult = { ok: true; id: string } | { ok: false; why: PluginFailure }

export const MAX_PLUGINS = 200
export const MAX_ACTIONS = 100
const MAX_SCHEMA_CHARS = 8000
export const ACTION_NAME = /^[A-Za-z0-9_][\w./-]{0,79}$/
const HEADER = /^(authorization|x-[a-z0-9-]{1,40}|api-key|apikey)$/i

/** Turns a described form into a check. Parts that could run long or point elsewhere are refused or dropped. */
export function argsOf(schema: Record<string, unknown>): z.ZodType<Record<string, unknown>> | null {
  const text = JSON.stringify(schema)
  if (text.length > MAX_SCHEMA_CHARS || /"\$(ref|dynamicRef|recursiveRef)"\s*:/.test(text)) return null
  const clean = (v: unknown): unknown => Array.isArray(v) ? v.map(clean)
    : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, x]) => !((k === 'pattern' || k === 'format' || k === '$schema' || k === '$id') && typeof x === 'string') && k !== 'patternProperties').map(([k, x]) => [k, clean(x)])) : v
  try {
    const made = z.fromJSONSchema({ ...(clean(schema) as object), type: 'object' } as Parameters<typeof z.fromJSONSchema>[0])
    return made as z.ZodType<Record<string, unknown>>
  } catch {
    return null
  }
}

const same = (a: PluginAction): unknown => ({ name: a.name, describe: a.describe, schema: a.schema, gives: a.gives ?? null, method: a.method ?? null, path: a.path ?? null, ...(a.keep ? { keep: a.keep } : {}), ...(a.accept ? { accept: a.accept } : {}) })
export const fingerprint = (actions: readonly PluginAction[]): string => createHash('sha256').update(canonicalJson(actions.map(same))).digest('hex')
/** The accepted actions that are gone or read differently now. New ones do not matter: nobody accepted them. */
export function changedActions(accepted: readonly PluginAction[], now: readonly PluginAction[]): string[] {
  return accepted.filter((a) => a.on).filter((a) => { const n = now.find((x) => x.name === a.name); return !n || fingerprint([n]) !== fingerprint([a]) }).map((a) => a.name)
}

const actionShape = z.object({
  name: z.string().regex(ACTION_NAME), describe: z.string().min(1).max(1000), schema: z.record(z.string(), z.unknown()), gives: z.string().max(300).optional(), risk: z.enum(RISKS), on: z.boolean(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(), path: z.string().regex(/^\/[^\s?#\\]{0,300}$/).refine((p) => !p.split('/').includes('..')).optional(),
  keep: z.array(z.string().regex(/^\w{1,60}(\.\w{1,60}){0,4}$/)).min(1).max(40).optional(), accept: z.string().regex(/^[a-z]+\/[\w.+-]{1,80}$/).optional(),
}).strict()
/** Null when anything in the list cannot be used safely. */
export function checkActions(kind: PluginKind, raw: unknown): PluginAction[] | null {
  const r = z.array(actionShape).max(MAX_ACTIONS).safeParse(raw)
  if (!r.success || new Set(r.data.map((a) => a.name)).size !== r.data.length) return null
  if (r.data.some((a) => argsOf(a.schema) === null || (kind === 'service') !== (a.method !== undefined && a.path !== undefined) || (kind !== 'service' && (a.keep || a.accept)))) return null
  // A request that only fetches can still be called a change; one that writes can never be called a look.
  if (r.data.some((a) => a.risk === 'R' && ((a.method !== undefined && a.method !== 'GET') || (a.on && saysItChanges(a))))) return null
  return r.data
}

/** The admin may have copied a text from somewhere: hidden letters go out of it too. Null when anything cannot be used as it is. */
function cleanOwn(read: PluginAction[] | null): { actions: PluginAction[]; notes: TextNote[] } | null {
  const own = read && cleanActions(read)
  return own && own.actions.length === read.length ? own : null
}

const admin = async (q: Query, who: Person): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 1

/** With a test it stays off until that gave a good answer. */
export interface PluginInput { kind: PluginKind; name: string; address: string; secret: string | null; secretHeader: string; settings: Record<string, string>; actions: unknown; test?: PluginTest | null; /** Tried, but still off after a good answer, until an admin switches it on. */ staysOff?: boolean }
/** Reading the newest post: the one thing every social account can be tried with. */
export const SOCIAL_TEST: PluginTest = { action: 'posts', details: {} }

function testFits(kind: PluginKind, actions: readonly PluginAction[], t: PluginTest): boolean {
  if (kind === 'social') return t.action === SOCIAL_TEST.action && Object.keys(t.details).length === 0
  const a = actions.find((x) => x.name === t.action && x.on && x.risk === 'R')
  return a !== undefined && JSON.stringify(t.details).length <= 4000 && (argsOf(a.schema)?.safeParse(t.details).success ?? false)
}

export class Plugins {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  private asAdmin<T extends { ok: boolean }>(who: Person, fn: (q: Query) => Promise<T>): Promise<T | { ok: false; why: PluginFailure }> {
    return this.cfg.db.tx(async (q) => ((await admin(q, who)) ? fn(q) : { ok: false, why: 'not-allowed' }))
  }
  private note(q: Query, who: Person, event: string, summary: string): Promise<unknown> {
    return appendRecord(q, { orgId: who.orgId, event, jobId: null, actorId: who.userId, summary }, new Date(this.now()))
  }

  /** For the admin's page. The key is never in it. */
  async list(who: Person): Promise<PluginView[]> {
    return this.cfg.db.tx(async (q) => {
      if (!(await admin(q, who))) return []
      const rows = await q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 ORDER BY "createdAt" DESC`, who.orgId)
      const checks = await lastChecks(q, who.orgId, 'tool')
      return rows.map(({ secret, organizationId: _o, older, goodAt, faultAt, fault, ...p }) => ({ ...p, hasSecret: secret !== null, canGoBack: older.length > 0, fingerprint: p.seen && fingerprint(p.seen), health: healthOf({ goodAt, faultAt, fault }, checks.done.get(p.id) ?? null, checks.open.has(p.id)) }))
    })
  }

  add(who: Person, a: PluginInput): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const name = noHidden(a.name.normalize('NFC')).replace(/\s+/g, ' ').trim()
      const actions = a.kind === 'service' ? checkActions('service', a.actions) : []
      const url = URL.canParse(a.address) ? new URL(a.address) : null
      if (name === '' || name.length > 60 || !actions || (a.kind === 'service' && actions.length === 0) || url?.protocol !== 'https:' || url.username || url.password || !HEADER.test(a.secretHeader)) return { ok: false, why: 'bad-tool' }
      const own = cleanOwn(actions)
      if (!own) return { ok: false, why: 'bad-tool' }
      if (a.test && (a.kind === 'mcp' || !testFits(a.kind, own.actions, a.test))) return { ok: false, why: 'bad-test' }
      const secret = a.secret ? encryptSecret(a.secret) : null
      if (a.secret && !secret) return { ok: false, why: 'no-lock' }
      await q(`SELECT pg_advisory_xact_lock(7210, hashtext($1))::text`, who.orgId)
      const have = await q<{ name: string }>(`SELECT "name" FROM "CoworkerPlugin" WHERE "organizationId" = $1`, who.orgId)
      if (have.length >= MAX_PLUGINS) return { ok: false, why: 'too-many-tools' }
      if (have.some((h) => h.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: 'name-taken' }
      const id = randomUUID()
      const now = new Date(this.now()).toISOString()
      await q(
        `INSERT INTO "CoworkerPlugin" ("id","organizationId","kind","name","address","secret","secretHeader","settings","actions","status","version","createdBy","createdAt","changedAt","notes","test","onWhenGood")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11::int,$12,$13::timestamptz,$13::timestamptz,$14::jsonb,$15::jsonb,$16::boolean)`,
        id, who.orgId, a.kind, name, url.href, secret, a.secretHeader.toLowerCase(), JSON.stringify(a.settings), JSON.stringify(own.actions), a.kind === 'mcp' ? 'checking' : a.test || a.staysOff ? 'off' : 'on', a.kind === 'mcp' ? 0 : 1, who.userId, now, JSON.stringify(own.notes), a.test ? JSON.stringify(a.test) : null, Boolean(a.test) && !a.staysOff,
      )
      if (a.test) await askCheck(q, who, 'tool', id, new Date(this.now()))
      await this.note(q, who, 'tool-added', `${name} (${url.host})`)
      return { ok: true, id }
    })
  }

  /** The admin accepts exactly the list they saw, with a risk for each action. */
  review(who: Person, id: string, a: { fingerprint: string; choices: Array<{ name: string; risk: Risk; on: boolean }>; test?: PluginTest | null }): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      if (!p?.seen) return { ok: false, why: 'not-found' }
      if (fingerprint(p.seen) !== a.fingerprint) return { ok: false, why: 'content-changed' }
      const actions = checkActions(p.kind, p.seen.map((s) => { const c = a.choices.find((x) => x.name === s.name); return { ...s, risk: c?.risk ?? 'S', on: c?.on ?? false } }))
      if (!actions) return { ok: false, why: 'bad-tool' }
      if (a.test && !testFits(p.kind, actions, a.test)) return { ok: false, why: 'bad-test' }
      await this.put(q, p, actions, a.test ? 'off' : 'on')
      if (a.test) await this.wishTest(q, who, p.id, a.test, true)
      await this.note(q, who, 'tool-accepted', `${p.name}: ${actions.filter((x) => x.on).map((x) => `${x.name} (${x.risk})`).join(', ')}`.slice(0, 1000))
      return { ok: true, id }
    })
  }

  /** A described service is changed by its admin directly. */
  edit(who: Person, id: string, raw: unknown): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      if (!p || p.kind !== 'service') return { ok: false, why: 'not-found' }
      const own = cleanOwn(checkActions('service', raw))
      if (!own || own.actions.length === 0) return { ok: false, why: 'bad-tool' }
      await this.put(q, p, own.actions, p.status)
      await q(`UPDATE "CoworkerPlugin" SET "notes" = $2::jsonb WHERE "id" = $1`, id, JSON.stringify(own.notes))
      await this.note(q, who, 'tool-changed', p.name)
      return { ok: true, id }
    })
  }

  back(who: Person, id: string): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      const last = p?.older.at(-1)
      if (!p || !last) return { ok: false, why: 'not-found' }
      await q(`UPDATE "CoworkerPlugin" SET "actions" = $2::jsonb, "older" = $3::jsonb, "version" = "version" + 1, "status" = 'on', "statusReason" = NULL, "seen" = NULL, "changedAt" = $4::timestamptz WHERE "id" = $1`, id, JSON.stringify(last.actions), JSON.stringify(p.older.slice(0, -1)), new Date(this.now()).toISOString())
      await this.note(q, who, 'tool-put-back', p.name)
      return { ok: true, id }
    })
  }

  turn(who: Person, id: string, on: boolean): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      // Something that changed, or was never accepted, cannot be switched on: it must be read first.
      if (!p || (on ? p.status !== 'off' : p.status !== 'on')) return { ok: false, why: 'not-found' }
      await q(`UPDATE "CoworkerPlugin" SET "status" = $2, "statusReason" = NULL, "onWhenGood" = false, "changedAt" = $3::timestamptz WHERE "id" = $1`, id, on ? 'on' : 'off', new Date(this.now()).toISOString())
      await this.note(q, who, on ? 'tool-on' : 'tool-off', p.name)
      return { ok: true, id }
    })
  }

  /** Tries it once, with this test or the one chosen before. Whether it is on or off stays as it is. */
  tryOut(who: Person, id: string, test: PluginTest | null = null): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      if (!p || !['on', 'off'].includes(p.status)) return { ok: false, why: 'not-found' }
      const t = test ?? p.test ?? (p.kind === 'social' ? SOCIAL_TEST : null)
      if (!t || !testFits(p.kind, p.actions, t)) return { ok: false, why: 'bad-test' }
      await this.wishTest(q, who, id, t, p.onWhenGood)
      return { ok: true, id }
    })
  }

  /** One reading call for each connection. `without`: these have no test yet, so nothing is known about them. */
  tryAll(who: Person): Promise<{ ok: true; asked: number; without: string[] } | { ok: false; why: PluginFailure }> {
    return this.asAdmin(who, async (q) => {
      const all = await q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "status" IN ('on','off') ORDER BY "createdAt", "id"`, who.orgId)
      const ready = all.flatMap((p) => { const t = p.test ?? (p.kind === 'social' ? SOCIAL_TEST : null); return t ? [{ p, t }] : [] })
      for (const { p, t } of ready) await this.wishTest(q, who, p.id, t, p.onWhenGood)
      return { ok: true as const, asked: ready.length, without: all.filter((p) => !ready.some((r) => r.p.id === p.id)).map((p) => p.name) }
    })
  }

  /** A new key is tried before anyone works with it. Without a test it counts as not tried. */
  newKey(who: Person, id: string, a: { secret: string; secretHeader?: string }): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      if (!p) return { ok: false, why: 'not-found' }
      if (a.secret === '' || (a.secretHeader && !HEADER.test(a.secretHeader))) return { ok: false, why: 'bad-tool' }
      const secret = encryptSecret(a.secret)
      if (!secret) return { ok: false, why: 'no-lock' }
      await endSignIns(q, who.orgId, id, new Date(this.now()))
      await this.useKey(q, who, p, secret, a.secretHeader ?? p.secretHeader)
      await this.note(q, who, 'tool-key-changed', p.name)
      return { ok: true, id }
    })
  }

  private async useKey(q: Query, who: Person, p: Plugin, secret: string, header: string): Promise<void> {
    const t = p.test ?? (p.kind === 'social' ? SOCIAL_TEST : null)
    const wait = t !== null && (p.status === 'on' || p.onWhenGood)
    const status = p.kind === 'mcp' && ['review', 'changed', 'checking'].includes(p.status) ? 'checking' : wait ? 'off' : p.status
    await q(`UPDATE "CoworkerPlugin" SET "secret" = $2, "secretHeader" = $3, "status" = $4, "statusReason" = NULL, "goodAt" = NULL, "faultAt" = NULL, "fault" = NULL, "changedAt" = $5::timestamptz WHERE "id" = $1`, p.id, secret, header.toLowerCase(), status, new Date(this.now()).toISOString())
    if (t && status !== 'checking') await this.wishTest(q, who, p.id, t, wait)
  }

  private async wishTest(q: Query, who: Person, id: string, t: PluginTest, thenOn: boolean): Promise<void> {
    await q(`UPDATE "CoworkerPlugin" SET "test" = $2::jsonb, "onWhenGood" = $3::boolean WHERE "id" = $1`, id, JSON.stringify(t), thenOn)
    await askCheck(q, who, 'tool', id, new Date(this.now()))
  }

  /** Ask the worker to look at the server again. */
  again(who: Person, id: string): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const rows = await q(`UPDATE "CoworkerPlugin" SET "status" = 'checking', "statusReason" = NULL WHERE "id" = $1 AND "organizationId" = $2 AND "kind" = 'mcp' AND "status" IN ('review','changed','off') RETURNING "id"`, id, who.orgId)
      return rows.length === 1 ? { ok: true, id } : { ok: false, why: 'not-found' }
    })
  }

  remove(who: Person, id: string): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      if (await lock(q, who.orgId, id)) await endSignIns(q, who.orgId, id, new Date(this.now()))
      const [p] = await q<{ name: string }>(`DELETE FROM "CoworkerPlugin" WHERE "id" = $1 AND "organizationId" = $2 RETURNING "name"`, id, who.orgId)
      if (!p) return { ok: false, why: 'not-found' }
      await this.note(q, who, 'tool-removed', p.name)
      return { ok: true, id }
    })
  }

  private async put(q: Query, p: Plugin, actions: PluginAction[], status: Plugin['status']): Promise<void> {
    const older = p.version > 0 ? [...p.older, { version: p.version, actions: p.actions }].slice(-10) : p.older
    // A test of something that is gone, or no longer only reads, is no test.
    const test = p.test && testFits(p.kind, actions, p.test) ? JSON.stringify(p.test) : null
    await q(`UPDATE "CoworkerPlugin" SET "actions" = $2::jsonb, "older" = $3::jsonb, "version" = "version" + 1, "seen" = NULL, "status" = $4, "statusReason" = NULL, "changedAt" = $5::timestamptz, "test" = $6::jsonb WHERE "id" = $1`, p.id, JSON.stringify(actions), JSON.stringify(older), status, new Date(this.now()).toISOString(), test)
  }

  // The rest is for the worker only.

  /** A sign-in gave this key (locked already). It is used like one an admin typed in. */
  async signedIn(q: Query, s: { organizationId: string; pluginId: string; userId: string }, secret: string): Promise<void> {
    const p = await lock(q, s.organizationId, s.pluginId)
    if (p) await this.useKey(q, { orgId: s.organizationId, userId: s.userId }, p, secret, 'authorization')
  }

  /** What this very call was asked for the last time it was made in this job. */
  async askedBefore(orgId: string, jobId: string, call: { tool: unknown; action: string; details: unknown }): Promise<{ id: string; keep: unknown } | null> {
    const rows = await this.cfg.db.tx((q) => q<{ id: string; args: { tool?: unknown; action?: unknown; details?: unknown }; result: { keep?: unknown } }>(
      `SELECT "id","args","result" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'added' AND "status" = 'failed' AND "reason" = 'tool-asks' ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`, orgId, jobId))
    const want = canonicalJson(call)
    const last = rows.find((r) => canonicalJson({ tool: r.args.tool, action: r.args.action, details: r.args.details }) === want)
    return last ? { id: last.id, keep: last.result.keep } : null
  }

  usable(orgId: string): Promise<Plugin[]> {
    return this.cfg.db.tx((q) => q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "status" = 'on' ORDER BY "createdAt", "id"`, orgId))
  }
  /** For a test only: it may be switched off still. */
  async forCheck(orgId: string, id: string): Promise<Plugin | null> {
    return (await this.cfg.db.tx((q) => q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "id" = $2 AND "status" IN ('on','off')`, orgId, id)))[0] ?? null
  }
  /** How a call went, from a test or from real work. It only counts for the key and the version it was made with. */
  async went(p: Plugin, fault: string | null, tested = false): Promise<void> {
    const now = new Date(this.now())
    // Once a minute is enough to know when it last answered.
    if (!fault && !tested && p.goodAt && !p.fault && now.getTime() - p.goodAt.getTime() < 60_000) return
    await this.cfg.db.tx(async (q) => {
      const same = `"id" = $1 AND "version" = $2::int AND "secret" IS NOT DISTINCT FROM $3`
      if (fault) { await q(`UPDATE "CoworkerPlugin" SET "faultAt" = $4::timestamptz, "fault" = $5 WHERE ${same}`, p.id, p.version, p.secret, now.toISOString(), fault.slice(0, 300)); return }
      await q(`UPDATE "CoworkerPlugin" SET "goodAt" = $4::timestamptz, "faultAt" = NULL, "fault" = NULL WHERE ${same}`, p.id, p.version, p.secret, now.toISOString())
      const on = tested ? await q(`UPDATE "CoworkerPlugin" SET "status" = 'on', "onWhenGood" = false, "changedAt" = $4::timestamptz WHERE ${same} AND "status" = 'off' AND "onWhenGood" RETURNING "id"`, p.id, p.version, p.secret, now.toISOString()) : []
      if (on.length === 1) await appendRecord(q, { orgId: p.organizationId, event: 'tool-on', jobId: null, actorId: 'gate', summary: `${p.name}: its test gave a good answer` }, now)
    })
  }
  waiting(): Promise<Plugin[]> {
    return this.cfg.db.tx((q) => q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "status" = 'checking' ORDER BY "createdAt" LIMIT 5`))
  }
  async looked(p: Plugin, found: PluginAction[] | null, why: string | null, status: 'review' | 'changed', notes: readonly TextNote[] = []): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      const from = status === 'review' ? 'checking' : 'on'
      const rows = await q(`UPDATE "CoworkerPlugin" SET "seen" = $2::jsonb, "status" = $3, "statusReason" = $4, "changedAt" = $5::timestamptz, "notes" = $7::jsonb WHERE "id" = $1 AND "status" = $6 RETURNING "id"`, p.id, found && JSON.stringify(found), status, why, new Date(this.now()).toISOString(), from, JSON.stringify(notes))
      if (rows.length === 1 && status === 'changed') await appendRecord(q, { orgId: p.organizationId, event: 'tool-paused', jobId: null, actorId: 'gate', summary: `${p.name}: ${why}` }, new Date(this.now()))
    })
  }
}

const lock = async (q: Query, orgId: string, id: string): Promise<Plugin | null> => (await q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "id" = $1 AND "organizationId" = $2 FOR UPDATE`, id, orgId))[0] ?? null
/** Opens the locked key, only while a request is being made. */
export const keyOf = (p: Plugin): string | null => (p.secret?.startsWith('v1:') ? decryptSecret(p.secret) : null)
