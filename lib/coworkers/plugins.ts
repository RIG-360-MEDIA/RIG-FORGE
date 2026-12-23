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
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { RISKS, type Risk } from './tools'

export type PluginKind = 'mcp' | 'service' | 'social'
export interface PluginAction { name: string; describe: string; schema: Record<string, unknown>; /** What comes back, in short. */ gives?: string; risk: Risk; on: boolean; method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path?: string }
export interface Plugin {
  id: string; organizationId: string; kind: PluginKind; name: string; address: string; secret: string | null; secretHeader: string; settings: Record<string, string>
  actions: PluginAction[]; seen: PluginAction[] | null; /** What was taken out of its texts, or left out. */ notes: TextNote[]; status: 'checking' | 'review' | 'on' | 'off' | 'changed'; statusReason: string | null; version: number; older: Array<{ version: number; actions: PluginAction[] }>
}
export type PluginView = Omit<Plugin, 'secret' | 'organizationId' | 'older'> & { hasSecret: boolean; canGoBack: boolean; fingerprint: string | null }
export type PluginFailure = 'not-allowed' | 'not-found' | 'bad-tool' | 'name-taken' | 'no-lock' | 'too-many-tools' | 'content-changed'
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

const same = (a: PluginAction): unknown => ({ name: a.name, describe: a.describe, schema: a.schema, gives: a.gives ?? null, method: a.method ?? null, path: a.path ?? null })
export const fingerprint = (actions: readonly PluginAction[]): string => createHash('sha256').update(canonicalJson(actions.map(same))).digest('hex')
/** The accepted actions that are gone or read differently now. New ones do not matter: nobody accepted them. */
export function changedActions(accepted: readonly PluginAction[], now: readonly PluginAction[]): string[] {
  return accepted.filter((a) => a.on).filter((a) => { const n = now.find((x) => x.name === a.name); return !n || fingerprint([n]) !== fingerprint([a]) }).map((a) => a.name)
}

const actionShape = z.object({
  name: z.string().regex(ACTION_NAME), describe: z.string().min(1).max(1000), schema: z.record(z.string(), z.unknown()), gives: z.string().max(300).optional(), risk: z.enum(RISKS), on: z.boolean(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(), path: z.string().regex(/^\/[^\s?#\\]{0,300}$/).refine((p) => !p.split('/').includes('..')).optional(),
}).strict()
/** Null when anything in the list cannot be used safely. */
export function checkActions(kind: PluginKind, raw: unknown): PluginAction[] | null {
  const r = z.array(actionShape).max(MAX_ACTIONS).safeParse(raw)
  if (!r.success || new Set(r.data.map((a) => a.name)).size !== r.data.length) return null
  if (r.data.some((a) => argsOf(a.schema) === null || (kind === 'service') !== (a.method !== undefined && a.path !== undefined))) return null
  // A request that only fetches can still be called a change; one that writes can never be called a look.
  if (r.data.some((a) => a.risk === 'R' && a.method !== undefined && a.method !== 'GET')) return null
  return r.data
}

/** The admin may have copied a text from somewhere: hidden letters go out of it too. Null when anything cannot be used as it is. */
function cleanOwn(read: PluginAction[] | null): { actions: PluginAction[]; notes: TextNote[] } | null {
  const own = read && cleanActions(read)
  return own && own.actions.length === read.length ? own : null
}

const admin = async (q: Query, who: Person): Promise<boolean> => (await q(`SELECT 1 AS x FROM "User" WHERE "id" = $1 AND "organizationId" = $2 AND "isActive" AND "role"::text IN ('ADMIN','SUPER_ADMIN')`, who.userId, who.orgId)).length === 1

export interface PluginInput { kind: PluginKind; name: string; address: string; secret: string | null; secretHeader: string; settings: Record<string, string>; actions: unknown }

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
      return rows.map(({ secret, organizationId: _o, older, ...p }) => ({ ...p, hasSecret: secret !== null, canGoBack: older.length > 0, fingerprint: p.seen && fingerprint(p.seen) }))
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
      const secret = a.secret ? encryptSecret(a.secret) : null
      if (a.secret && !secret) return { ok: false, why: 'no-lock' }
      await q(`SELECT pg_advisory_xact_lock(7210, hashtext($1))::text`, who.orgId)
      const have = await q<{ name: string }>(`SELECT "name" FROM "CoworkerPlugin" WHERE "organizationId" = $1`, who.orgId)
      if (have.length >= MAX_PLUGINS) return { ok: false, why: 'too-many-tools' }
      if (have.some((h) => h.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: 'name-taken' }
      const id = randomUUID()
      const now = new Date(this.now()).toISOString()
      await q(
        `INSERT INTO "CoworkerPlugin" ("id","organizationId","kind","name","address","secret","secretHeader","settings","actions","status","version","createdBy","createdAt","changedAt","notes")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11::int,$12,$13::timestamptz,$13::timestamptz,$14::jsonb)`,
        id, who.orgId, a.kind, name, url.href, secret, a.secretHeader.toLowerCase(), JSON.stringify(a.settings), JSON.stringify(own.actions), a.kind === 'mcp' ? 'checking' : 'on', a.kind === 'mcp' ? 0 : 1, who.userId, now, JSON.stringify(own.notes),
      )
      await this.note(q, who, 'tool-added', `${name} (${url.host})`)
      return { ok: true, id }
    })
  }

  /** The admin accepts exactly the list they saw, with a risk for each action. */
  review(who: Person, id: string, a: { fingerprint: string; choices: Array<{ name: string; risk: Risk; on: boolean }> }): Promise<PluginResult> {
    return this.asAdmin(who, async (q): Promise<PluginResult> => {
      const p = await lock(q, who.orgId, id)
      if (!p?.seen) return { ok: false, why: 'not-found' }
      if (fingerprint(p.seen) !== a.fingerprint) return { ok: false, why: 'content-changed' }
      const actions = checkActions(p.kind, p.seen.map((s) => { const c = a.choices.find((x) => x.name === s.name); return { ...s, risk: c?.risk ?? 'S', on: c?.on ?? false } }))
      if (!actions) return { ok: false, why: 'bad-tool' }
      await this.put(q, p, actions, 'on')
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
      await q(`UPDATE "CoworkerPlugin" SET "status" = $2, "changedAt" = $3::timestamptz WHERE "id" = $1`, id, on ? 'on' : 'off', new Date(this.now()).toISOString())
      await this.note(q, who, on ? 'tool-on' : 'tool-off', p.name)
      return { ok: true, id }
    })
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
      const [p] = await q<{ name: string }>(`DELETE FROM "CoworkerPlugin" WHERE "id" = $1 AND "organizationId" = $2 RETURNING "name"`, id, who.orgId)
      if (!p) return { ok: false, why: 'not-found' }
      await this.note(q, who, 'tool-removed', p.name)
      return { ok: true, id }
    })
  }

  private async put(q: Query, p: Plugin, actions: PluginAction[], status: Plugin['status']): Promise<void> {
    const older = p.version > 0 ? [...p.older, { version: p.version, actions: p.actions }].slice(-10) : p.older
    await q(`UPDATE "CoworkerPlugin" SET "actions" = $2::jsonb, "older" = $3::jsonb, "version" = "version" + 1, "seen" = NULL, "status" = $4, "statusReason" = NULL, "changedAt" = $5::timestamptz WHERE "id" = $1`, p.id, JSON.stringify(actions), JSON.stringify(older), status, new Date(this.now()).toISOString())
  }

  // The rest is for the worker only.

  /** What this very call was asked for the last time it was made in this job. */
  async askedBefore(orgId: string, jobId: string, call: { tool: unknown; action: string; details: unknown }): Promise<unknown> {
    const rows = await this.cfg.db.tx((q) => q<{ args: { tool?: unknown; action?: unknown; details?: unknown }; result: { keep?: unknown } }>(
      `SELECT "args","result" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'added' AND "status" = 'failed' AND "reason" = 'tool-asks' ORDER BY "createdAt" DESC, "id" DESC LIMIT 20`, orgId, jobId))
    const want = canonicalJson(call)
    return rows.find((r) => canonicalJson({ tool: r.args.tool, action: r.args.action, details: r.args.details }) === want)?.result.keep ?? null
  }

  usable(orgId: string): Promise<Plugin[]> {
    return this.cfg.db.tx((q) => q<Plugin>(`SELECT * FROM "CoworkerPlugin" WHERE "organizationId" = $1 AND "status" = 'on' ORDER BY "createdAt", "id"`, orgId))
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
