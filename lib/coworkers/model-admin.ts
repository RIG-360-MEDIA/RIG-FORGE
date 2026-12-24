/**
 * The admin's side of the model list (M02, M06, M13): find what a service offers, add a model, change it, stop it, take it
 * away. The key is locked at once and never given back. This file only writes wishes and settings: the worker talks to the
 * services, and a new model stays off until "Check this model" went well there.
 */
import { randomUUID } from 'node:crypto'

import { encryptSecret } from '@/lib/secret-box'

import { askCheck, lastChecks } from './checks'
import type { CoworkerDb, Query } from './db'
import { noHidden } from './letters'
import type { ModelChecked } from './model-checks'
import { overall } from './model-checks'
import { listModels, type ListedModel } from './model-list'
import { modelSettings, type ModelSettings } from './model-settings'
import { LOOK_FAULTS, lookFault, type LookRow } from './model-look-words'
import type { Person } from './passkeys'
import { appendRecord, cutText } from './record'
import type { Offer } from './service-list'
import { serviceOf, SERVICES, type Service } from './services'
import { isAdmin } from './staff'
import { NEEDS_MODEL, wakeStanding } from './stand-still'

export type AdminFailure =
  | 'not-allowed' | 'not-found' | 'bad-service' | 'bad-address' | 'bad-key' | 'no-lock' | 'key-gone' | 'bad-name' | 'name-taken' | 'bad-size' | 'bad-price' | 'bad-people'
  | 'too-many-models' | 'must-not-train' | 'bad-spare' | 'stopped-by-rig' | 'not-yours'
export type Done<T = object> = ({ ok: true } & T) | { ok: false; why: AdminFailure }

export interface ModelDetails {
  name: string
  /** Words it reads at once and writes at most, both counted as the service counts them. */
  reads: number
  writes: number
  /** Rupees for a million of those. `free`: it really costs nothing. */
  rupeesIn: number
  rupeesOut: number
  free: boolean
  /** Work content may go to it. Only with `paid`: a paid account that does not train on what is sent. */
  work: boolean
  paid: boolean
  /** Empty both: for everybody. */
  roles: string[]
  people: string[]
  /** Answers when this one does not. Never set by Forge itself. */
  spareId: string | null
}
export interface LookView { id: string; service: string; state: 'waits' | 'looking' | 'done' | 'failed'; words: string | null; /** Its list could not be read, but the name can be typed. */ canType: boolean; offers: Offer[] }
export interface AdminModel {
  id: string; name: string; remote: string; service: string | null; address: string | null; inside: boolean; byFirm: boolean
  state: 'on' | 'stopped' | 'checking' | 'not-checked' | 'failed' | 'off'; words: string
  reads: number; writes: number; rupeesIn: number; rupeesOut: number; work: boolean; paid: boolean; roles: string[]; people: string[]; spareId: string | null
  keySetAt: Date | null; marks: string[]; exams: ListedModel['exams']; checkedAt: Date | null
}

export interface AdminPage { models: AdminModel[]; services: readonly Service[]; people: Array<{ id: string; name: string; role: string }>; roles: string[] }

const MOST_MODELS = 50
const [LEAST_READS, MOST_READS, LEAST_WRITES, MOST_WRITES] = [16_000, 4_000_000, 1000, 200_000]
const MOST_RUPEES = 100_000
/** A key has no spaces and no letters that cannot be seen: those come along when it is copied from a page. */
const KEY = /^[\x21-\x7e]{8,500}$/
const ROLE = /^[A-Z_]{2,40}$/
/** Rupees for a million, as whole millionths of a rupee for a thousand. */
export const toMicros = (rupees: number): number => Math.round(rupees * 1000)
export const toRupees = (micros: bigint | number): number => Number(micros) / 1000

/** What people paste often ends in the last part of a full address. */
export function serviceAddress(s: Service, typed: string | null): string | null {
  const text = s.address ?? (typed ?? '').trim()
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || text.length > 300) return null
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '').replace(/\/(chat\/completions|responses|messages|models)$/, '')
}
/** Room for thinking stands apart: most outside models think first, and it counts as writing. */
export const settingsFor = (s: Service, levels: readonly string[]): ModelSettings =>
  modelSettings.parse({ thinking: { told: 'none', levels: s.thinks ? levels.slice(0, 6) : [], room: s.thinks ? 8000 : 4000, keep: s.thinks } })

const cleanName = (name: string): string => noHidden(name.normalize('NFC')).replace(/\s+/g, ' ').trim()
function wrong(d: ModelDetails): AdminFailure | null {
  if (cleanName(d.name) === '' || cleanName(d.name).length > 60) return 'bad-name'
  if (!Number.isInteger(d.reads) || !Number.isInteger(d.writes) || d.reads < LEAST_READS || d.reads > MOST_READS || d.writes < LEAST_WRITES || d.writes > MOST_WRITES || d.writes > d.reads) return 'bad-size'
  const prices = [d.rupeesIn, d.rupeesOut]
  if (prices.some((p) => !Number.isFinite(p) || p < 0 || p > MOST_RUPEES) || (d.free ? prices.some((p) => p !== 0) : prices.some((p) => toMicros(p) < 1))) return 'bad-price'
  if (d.work && !d.paid) return 'must-not-train'
  return d.roles.length > 30 || d.people.length > 500 || d.roles.some((r) => !ROLE.test(r)) ? 'bad-people' : null
}

export class ModelAdmin {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  private asAdmin<T = object>(who: Person, fn: (q: Query, at: Date) => Promise<Done<T>>): Promise<Done<T>> {
    return this.cfg.db.tx(async (q): Promise<Done<T>> => {
      if (!(await isAdmin(q, who))) return { ok: false, why: 'not-allowed' }
      // One change of the list at a time for each firm: names stay different and nothing is counted twice.
      await q(`SELECT pg_advisory_xact_lock(7265, hashtext($1))::text`, who.orgId)
      return fn(q, new Date(this.now()))
    })
  }
  private note(q: Query, who: Person, event: string, summary: string, at: Date): Promise<unknown> {
    return appendRecord(q, { orgId: who.orgId, event, jobId: null, actorId: who.userId, summary }, at)
  }

  /** Asks the worker what this service offers. The key waits locked, for an hour at most. */
  look(who: Person, a: { service: string; address: string | null; key: string }): Promise<Done<{ id: string }>> {
    return this.asAdmin(who, async (q, at): Promise<Done<{ id: string }>> => {
      const s = serviceOf(a.service)
      if (!s) return { ok: false, why: 'bad-service' }
      const address = serviceAddress(s, a.address)
      if (!address) return { ok: false, why: 'bad-address' }
      const key = a.key.trim()
      if (!KEY.test(key)) return { ok: false, why: 'bad-key' }
      const secret = encryptSecret(key)
      if (!secret) return { ok: false, why: 'no-lock' }
      const id = randomUUID()
      // Only the newest wish of a person counts, so no old key lies around.
      await q(`DELETE FROM "CoworkerModelLook" WHERE "organizationId" = $1 AND "userId" = $2`, who.orgId, who.userId)
      await q(`INSERT INTO "CoworkerModelLook" ("id","organizationId","userId","service","address","secret","at") VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)`, id, who.orgId, who.userId, s.id, address, secret, at.toISOString())
      return { ok: true, id }
    })
  }

  lookAt(who: Person, id: string): Promise<LookView | null> {
    return this.cfg.db.tx(async (q) => {
      const l = (await isAdmin(q, who)) ? await this.mine(q, who, id) : null
      return l && { id: l.id, service: l.service, state: l.state, words: l.state === 'failed' ? lookFault(l.why) : null, canType: l.state === 'done' || (l.state === 'failed' && (LOOK_FAULTS[l.why ?? '']?.canType ?? false)), offers: l.models }
    })
  }
  private async mine(q: Query, who: Person, id: string): Promise<LookRow | null> {
    return (await q<LookRow>(`SELECT * FROM "CoworkerModelLook" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3`, id, who.orgId, who.userId))[0] ?? null
  }

  /** From a look: its service, address and key. The model starts switched off, and its check is asked for at once. */
  add(who: Person, a: { lookId: string; remote: string; details: ModelDetails }): Promise<Done<{ id: string }>> {
    return this.asAdmin(who, async (q, at): Promise<Done<{ id: string }>> => {
      const l = await this.mine(q, who, a.lookId)
      const s = serviceOf(l?.service)
      if (!l || !s) return { ok: false, why: 'not-found' }
      if (!l.secret) return { ok: false, why: 'key-gone' }
      const remote = a.remote.trim()
      if (!/^[\w.:/@+-]{1,200}$/.test(remote)) return { ok: false, why: 'bad-name' }
      const no = wrong(a.details) ?? (await this.wrongPeople(q, who, a.details)) ?? (await this.wrongSpare(q, who, null, a.details.spareId))
      if (no) return { ok: false, why: no }
      const have = await listModels(q, who)
      const name = cleanName(a.details.name)
      if (have.filter((m) => m.addedBy).length >= MOST_MODELS) return { ok: false, why: 'too-many-models' }
      if (have.some((m) => m.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: 'name-taken' }
      const id = `m-${randomUUID().slice(0, 13)}`
      const d = a.details
      await q(
        `INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","keyRef","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","backupId","enabled","settings","service","addedBy","addedAt","changedAt")
         VALUES ($1,$2,$3,$4,$5,'locked',false,$6::boolean,$7::boolean,$8::int,$9::int,$10::bigint,$11::bigint,'{}',$12,false,$13::jsonb,$14,$15,$16::timestamptz,$16::timestamptz)`,
        who.orgId, id, name, remote, l.address, d.work, d.paid, d.reads, d.writes, toMicros(d.rupeesIn), toMicros(d.rupeesOut), d.spareId, JSON.stringify(settingsFor(s, l.models.find((o) => o.id === remote)?.levels ?? [])), s.id, who.userId, at.toISOString())
      await q(`INSERT INTO "CoworkerModelKey" ("organizationId","modelId","secret","setBy","setAt") VALUES ($1,$2,$3,$4,$5::timestamptz)`, who.orgId, id, l.secret, who.userId, at.toISOString())
      await this.use(q, who, id, d, at)
      await q(`DELETE FROM "CoworkerModelLook" WHERE "id" = $1`, l.id)
      await askCheck(q, who, 'model', id, at)
      await this.note(q, who, 'model-added', `${name}: ${s.name}, ${remote}, ${d.work ? 'also for work content' : 'only for public content'}`, at)
      return { ok: true, id }
    })
  }

  /** Name, price, size, for which content and for whom. Of a model on RIG's list, a firm only says for whom and for what. */
  change(who: Person, id: string, d: ModelDetails): Promise<Done> {
    return this.asAdmin(who, async (q, at): Promise<Done> => {
      const m = (await listModels(q, who, id))[0]
      if (!m) return { ok: false, why: 'not-found' }
      const people = await this.wrongPeople(q, who, d)
      if (people) return { ok: false, why: people }
      if (m.addedBy) {
        const no = wrong(d) ?? (await this.wrongSpare(q, who, id, d.spareId))
        if (no) return { ok: false, why: no }
        const name = cleanName(d.name)
        if ((await listModels(q, who)).some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) return { ok: false, why: 'name-taken' }
        await q(`UPDATE "CoworkerModel" SET "name" = $3, "workAllowed" = $4::boolean, "paidNoTraining" = $5::boolean, "contextTokens" = $6::int, "maxOutput" = $7::int, "inMicros" = $8::bigint, "outMicros" = $9::bigint, "backupId" = $10 WHERE "organizationId" = $1 AND "id" = $2`,
          who.orgId, id, name, d.work, d.paid, d.reads, d.writes, toMicros(d.rupeesIn), toMicros(d.rupeesOut), d.spareId)
      }
      await this.use(q, who, id, d, at)
      await wakeStanding(q, { orgId: who.orgId, reason: NEEDS_MODEL }, at)
      await this.note(q, who, 'model-changed', `${m.name}: ${d.work ? 'also for work content' : 'only for public content'}, for ${d.roles.length + d.people.length === 0 ? 'everybody' : `${d.roles.length} roles and ${d.people.length} people`}`, at)
      return { ok: true }
    })
  }

  newKey(who: Person, id: string, typed: string): Promise<Done> {
    return this.asAdmin(who, async (q, at): Promise<Done> => {
      const m = await this.firms(q, who, id)
      if (!m) return { ok: false, why: 'not-found' }
      if (!KEY.test(typed.trim())) return { ok: false, why: 'bad-key' }
      const secret = encryptSecret(typed.trim())
      if (!secret) return { ok: false, why: 'no-lock' }
      await q(`INSERT INTO "CoworkerModelKey" ("organizationId","modelId","secret","setBy","setAt") VALUES ($1,$2,$3,$4,$5::timestamptz) ON CONFLICT ("organizationId","modelId") DO UPDATE SET "secret" = EXCLUDED."secret", "setBy" = EXCLUDED."setBy", "setAt" = EXCLUDED."setAt"`, who.orgId, id, secret, who.userId, at.toISOString())
      await q(`UPDATE "CoworkerModel" SET "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, at.toISOString())
      await askCheck(q, who, 'model', id, at)
      await this.note(q, who, 'model-key-changed', m.name, at)
      return { ok: true }
    })
  }

  /** The same switch that stops a tool. It holds for running jobs too, from their next step. */
  turn(who: Person, id: string, on: boolean): Promise<Done> {
    return this.asAdmin(who, async (q, at): Promise<Done> => {
      const m = (await listModels(q, who, id))[0]
      if (!m) return { ok: false, why: 'not-found' }
      if (on) await q(`DELETE FROM "CoworkerSwitch" WHERE "organizationId" = $1 AND "scope" = 'tool' AND "target" = $2`, who.orgId, `model:${id}`)
      else if (!m.off) await q(`INSERT INTO "CoworkerSwitch" ("organizationId","scope","target","offBy","offAt") VALUES ($1,'tool',$2,$3,$4::timestamptz) ON CONFLICT DO NOTHING`, who.orgId, `model:${id}`, who.userId, at.toISOString())
      if (on && (await listModels(q, who, id))[0]?.off) return { ok: false, why: 'stopped-by-rig' }
      if (on) await wakeStanding(q, { orgId: who.orgId, reason: NEEDS_MODEL }, at)
      await this.note(q, who, on ? 'model-started' : 'model-stopped', m.name, at)
      return { ok: true }
    })
  }

  /** The row stays without its key, so old jobs still show what did the work. */
  remove(who: Person, id: string): Promise<Done> {
    return this.asAdmin(who, async (q, at): Promise<Done> => {
      const m = await this.firms(q, who, id)
      if (!m) return { ok: false, why: (await listModels(q, who, id)).length > 0 ? 'not-yours' : 'not-found' }
      await q(`UPDATE "CoworkerModel" SET "enabled" = false, "removedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, id, at.toISOString())
      await q(`UPDATE "CoworkerModel" SET "backupId" = NULL WHERE "organizationId" = $1 AND "backupId" = $2`, who.orgId, id)
      for (const table of ['CoworkerModelKey', 'CoworkerModelUse']) await q(`DELETE FROM "${table}" WHERE "organizationId" = $1 AND "modelId" = $2`, who.orgId, id)
      await this.note(q, who, 'model-removed', m.name, at)
      return { ok: true }
    })
  }

  /** Null when the person is no admin. The key is never in it. */
  list(who: Person): Promise<AdminPage | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const rows = await listModels(q, who)
      const [uses, keys, checks] = [
        new Map((await q<{ modelId: string; roles: string[]; people: string[] }>(`SELECT "modelId","roles","people" FROM "CoworkerModelUse" WHERE "organizationId" = $1`, who.orgId)).map((u) => [u.modelId, u])),
        new Map((await q<{ modelId: string; setAt: Date }>(`SELECT "modelId","setAt" FROM "CoworkerModelKey" WHERE "organizationId" = $1`, who.orgId)).map((k) => [k.modelId, k.setAt])),
        await lastChecks(q, who.orgId, 'model'),
      ]
      const models = rows.map((m): AdminModel => {
        const last = checks.done.get(m.id) ?? null
        const [state, words] = stateOf(m, checks.open.has(m.id), last?.result as ModelChecked | undefined)
        const use = uses.get(m.id)
        return {
          // The address of a machine of ours is nobody's business outside RIG.
          id: m.id, name: m.name, remote: m.addedBy ? m.remoteModel : '', service: m.service ?? null, address: m.addedBy ? m.address : null, inside: m.isPrivate, byFirm: m.addedBy !== null, state, words,
          reads: m.contextTokens, writes: m.maxOutput, rupeesIn: toRupees(m.inMicros), rupeesOut: toRupees(m.outMicros), work: m.workAllowed, paid: m.paidNoTraining, roles: use?.roles ?? [], people: use?.people ?? [], spareId: m.backupId,
          keySetAt: keys.get(m.id) ?? null, marks: m.marks, exams: m.exams, checkedAt: last?.at ?? null,
        }
      })
      const people = await q<{ id: string; name: string; role: string }>(`SELECT "id","name","role"::text AS "role" FROM "User" WHERE "organizationId" = $1 AND "isActive" ORDER BY "name","id" LIMIT 1000`, who.orgId)
      return { models, services: SERVICES, people, roles: [...new Set(people.map((p) => p.role))].sort() }
    })
  }

  private async firms(q: Query, who: Person, id: string): Promise<ListedModel | null> {
    const m = (await listModels(q, who, id))[0]
    return m?.addedBy && m.organizationId === who.orgId ? m : null
  }
  private async use(q: Query, who: Person, id: string, d: ModelDetails, at: Date): Promise<void> {
    await q(`INSERT INTO "CoworkerModelUse" ("organizationId","modelId","workAllowed","roles","people","setBy","setAt") VALUES ($1,$2,$3::boolean,$4::text[],$5::text[],$6,$7::timestamptz)
             ON CONFLICT ("organizationId","modelId") DO UPDATE SET "workAllowed" = EXCLUDED."workAllowed", "roles" = EXCLUDED."roles", "people" = EXCLUDED."people", "setBy" = EXCLUDED."setBy", "setAt" = EXCLUDED."setAt"`,
    who.orgId, id, d.work, [...new Set(d.roles)], [...new Set(d.people)], who.userId, at.toISOString())
  }
  private async wrongPeople(q: Query, who: Person, d: ModelDetails): Promise<AdminFailure | null> {
    if (d.roles.length > 30 || d.people.length > 500 || d.roles.some((r) => !ROLE.test(r))) return 'bad-people'
    const people = [...new Set(d.people)]
    return people.length === 0 || (await q(`SELECT 1 AS x FROM "User" WHERE "organizationId" = $1 AND "id" = ANY($2::text[])`, who.orgId, people)).length === people.length ? null : 'bad-people'
  }
  private async wrongSpare(q: Query, who: Person, id: string | null, spareId: string | null): Promise<AdminFailure | null> {
    return spareId === null || (spareId !== id && (await listModels(q, who, spareId)).length === 1) ? null : 'bad-spare'
  }
}

function stateOf(m: ListedModel, checking: boolean, last: ModelChecked | undefined): [AdminModel['state'], string] {
  if (m.off) return ['stopped', 'Stopped. No job uses it.']
  if (m.enabled) return ['on', 'On.']
  if (checking) return ['checking', 'It is being checked now. It goes on by itself when that went well.']
  if (!m.addedBy) return ['off', 'RIG has switched it off.']
  return last && !last.ok ? ['failed', cutText(`Not on yet. ${overall(last)}`, 300)] : ['not-checked', 'Not on yet: it was not checked.']
}
