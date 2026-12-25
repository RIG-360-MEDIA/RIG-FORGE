/**
 * A firm leaves (S13), the page's side. First everything stops and the firm's things are packed into files. Only when those
 * are ready can the deletion be asked for: by the head of the firm, with a device check, with the firm's name typed, and
 * not while anything is kept on purpose. The packing and the deleting are done by the worker, see firm-files and firm-gone.
 */
import { randomUUID } from 'node:crypto'

import type { Approvals, ShownAction, StepUpAnswer } from './approvals'
import { canonicalJson, sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { holdsFast } from './keep'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { isAdmin } from './staff'
import { turnOff } from './switches'

export type FirmLeaveFailure = 'not-allowed' | 'only-the-head' | 'check-failed' | 'not-found' | 'not-ready' | 'wrong-name' | 'files-not-taken' | 'on-hold' | 'content-changed'
type Out<T = object> = Promise<({ ok: true } & T) | { ok: false; why: FirmLeaveFailure }>
const no = (why: FirmLeaveFailure): { ok: false; why: FirmLeaveFailure } => ({ ok: false, why })

export interface PartView { no: number; what: string; size: number; taken: boolean }
export interface Confirmation { firm: string; by: string; askedAt: Date; confirmedAt: Date; doneAt: Date; rows: number; files: number; counts: Record<string, number>; lastLine: number | null; lastHash: string | null }
export interface FirmLeaveView {
  /** `none`: nobody asked. `gone`: everything was deleted, and here is the confirmation. */
  state: 'none' | 'exporting' | 'ready' | 'deleting' | 'gone'
  firm: string
  /** May this admin do the last step? Where a firm has a head, only they may. */
  mayDelete: boolean
  askedAt: Date | null; parts: PartView[]; holds: number
  /** How many rows are gone so far, and what does not go away by itself. */
  gone: number; stuck: string | null
  /** What a device check for the next step is bound to. */
  begin: ShownAction; delete: ShownAction | null
  confirmations: Confirmation[]
}
interface Row { id: string; status: 'exporting' | 'ready' | 'deleting'; askedAt: Date; counts: Record<string, number>; stuck: string | null }

export const firmName = async (q: Query, orgId: string): Promise<string> => {
  const [t] = await q<{ t: string | null }>(`SELECT to_regclass('"Organization"')::text AS t`)
  const [o] = t?.t ? await q<{ name: string }>(`SELECT "name" FROM "Organization" WHERE "id" = $1`, orgId) : []
  return o?.name.trim() || orgId
}
/** Is this firm being packed or deleted? Then nothing else may be written for it. */
export const firmGoing = async (q: Query, orgId: string): Promise<'exporting' | 'ready' | 'deleting' | null> =>
  (await q<{ status: 'exporting' | 'ready' | 'deleting' }>(`SELECT "status" FROM "CoworkerLeaving" WHERE "organizationId" = $1 AND "kind" = 'firm' AND "status" IN ('exporting','ready','deleting')`, orgId))[0]?.status ?? null

/** Where Forge knows a head of the firm, an ordinary admin is not enough. */
async function isHead(q: Query, who: Person): Promise<boolean> {
  const [r] = await q<{ heads: number; me: boolean }>(`SELECT count(*)::int AS "heads", COALESCE(bool_or("id" = $2), false) AS "me" FROM "User" WHERE "organizationId" = $1 AND "isActive" AND "role"::text = 'SUPER_ADMIN'`, who.orgId, who.userId)
  return r!.heads === 0 ? isAdmin(q, who) : r!.me
}
const beginMark = (orgId: string): ShownAction => ({ id: 'firm-leaves', hash: sha256Hex(canonicalJson({ v: 1, org: orgId, what: 'stop everything and pack it' })) })
const deleteMark = (orgId: string, l: Row, parts: readonly PartView[]): ShownAction => ({ id: `firm-gone:${l.id}`, hash: sha256Hex(canonicalJson({ v: 1, org: orgId, what: 'delete everything for good', parts: parts.map((p) => ({ no: p.no, size: p.size })) })) })

export class FirmLeaves {
  private readonly now: () => Date
  constructor(private readonly cfg: { db: CoworkerDb; approvals: Pick<Approvals, 'confirm'>; now?: () => number }) { this.now = () => new Date((cfg.now ?? Date.now)()) }

  show(who: Person): Promise<FirmLeaveView | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return null
      const l = await this.open(q, who.orgId)
      const parts = l ? await partsOf(q, who.orgId, l.id) : []
      const done = await q<Omit<Confirmation, 'rows' | 'by' | 'lastLine'> & { byName: string; lastLine: bigint | null }>(`SELECT * FROM "CoworkerFirmGone" WHERE "organizationId" = $1 ORDER BY "doneAt" DESC LIMIT 20`, who.orgId)
      const holds = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerHold" WHERE "organizationId" = $1 AND "endedAt" IS NULL`, who.orgId))[0]!.n
      return {
        state: l?.status ?? (done.length > 0 ? 'gone' : 'none'), firm: await firmName(q, who.orgId), mayDelete: await isHead(q, who), askedAt: l?.askedAt ?? null, parts, holds,
        gone: l?.status === 'deleting' ? Object.values(l.counts).reduce((a, b) => a + b, 0) : 0, stuck: l?.stuck ?? null, begin: beginMark(who.orgId), delete: l?.status === 'ready' ? deleteMark(who.orgId, l, parts) : null,
        confirmations: done.map((d) => ({ firm: d.firm, by: d.byName, askedAt: d.askedAt, confirmedAt: d.confirmedAt, doneAt: d.doneAt, counts: d.counts, rows: Object.values(d.counts).reduce((a, b) => a + b, 0), files: d.files, lastLine: d.lastLine === null ? null : Number(d.lastLine), lastHash: d.lastHash })),
      }
    })
  }

  /** Stops every coworker of the firm and starts to pack. Nothing is deleted by this. */
  async begin(who: Person, check?: StepUpAnswer): Out {
    if (!(await this.cfg.db.tx((q) => isHead(q, who)))) return no('only-the-head')
    if (!(await this.cfg.approvals.confirm(who.orgId, who.userId, [beginMark(who.orgId)], check))) return no('check-failed')
    // First stop, so what is packed does not change any more.
    const off = await turnOff(this.cfg.db, who, 'all', 'all', this.now())
    if (!off.ok) return no('not-allowed')
    return this.cfg.db.tx(async (q) => {
      const made = await q(`INSERT INTO "CoworkerLeaving" ("id","organizationId","kind","byUserId","status","askedAt") VALUES ($1,$2,'firm',$3,'exporting',$4::timestamptz) ON CONFLICT DO NOTHING RETURNING "id"`, randomUUID(), who.orgId, who.userId, this.now().toISOString())
      if (made.length > 0) await appendRecord(q, { orgId: who.orgId, event: 'firm-leaving', actorId: who.userId, summary: 'everything was stopped and is being packed into files' }, this.now())
      return { ok: true as const }
    })
  }

  /** One of the files. That it was taken is written down, because the deletion asks for it. */
  part(who: Person, n: number): Promise<{ name: string; bytes: Buffer } | null> {
    return this.cfg.db.tx(async (q) => {
      if (!(await isHead(q, who))) return null
      const l = await this.open(q, who.orgId)
      const [p] = l?.status === 'ready' ? await q<{ bytes: Uint8Array }>(`UPDATE "CoworkerExportPart" SET "loadedAt" = COALESCE("loadedAt", $4::timestamptz) WHERE "organizationId" = $1 AND "leavingId" = $2 AND "no" = $3::int RETURNING "bytes"`, who.orgId, l.id, n, this.now().toISOString()) : []
      if (!p) return null
      await appendRecord(q, { orgId: who.orgId, event: 'export-taken', actorId: who.userId, summary: `file ${n} of the firm's things` }, this.now())
      return { name: `coworkers-${this.now().toISOString().slice(0, 10)}-${String(n).padStart(3, '0')}.zip`, bytes: Buffer.from(p.bytes) }
    })
  }

  /** Up to the last yes everything can stay. The coworkers stay off: an admin turns them on again with the switch. */
  callOff(who: Person): Out {
    return this.cfg.db.tx(async (q) => {
      if (!(await isAdmin(q, who))) return no('not-allowed')
      const [l] = await q<{ id: string }>(`UPDATE "CoworkerLeaving" SET "status" = 'called-off', "doneAt" = $2::timestamptz WHERE "organizationId" = $1 AND "kind" = 'firm' AND "status" IN ('exporting','ready') RETURNING "id"`, who.orgId, this.now().toISOString())
      if (!l) return no('not-found')
      await q(`DELETE FROM "CoworkerExportPart" WHERE "organizationId" = $1`, who.orgId)
      await appendRecord(q, { orgId: who.orgId, event: 'firm-stays', actorId: who.userId, summary: 'the firm does not leave; its packed files were deleted' }, this.now())
      return { ok: true as const }
    })
  }

  /** The second yes. After this nothing can bring it back. `withoutFiles`: they said that they do not want them. */
  async confirm(who: Person, a: { name: string; hash: string; withoutFiles: boolean; check?: StepUpAnswer }): Out {
    const first = await this.cfg.db.tx((q) => this.mayGo(q, who, a))
    if ('why' in first) return no(first.why)
    if (!(await this.cfg.approvals.confirm(who.orgId, who.userId, [first.shown], a.check))) return no('check-failed')
    return this.cfg.db.tx(async (q) => {
      // A hold set in this very moment is either seen here or comes too late to be set.
      await holdsFast(q, who.orgId, true)
      const again = await this.mayGo(q, who, a)
      if ('why' in again) return no(again.why)
      const at = this.now().toISOString()
      await appendRecord(q, { orgId: who.orgId, event: 'firm-goes', actorId: who.userId, summary: `everything is deleted for good; files taken: ${a.withoutFiles ? 'not wanted' : 'all'}` }, this.now())
      await q(`UPDATE "CoworkerLeaving" SET "status" = 'deleting', "confirmedBy" = $3, "confirmedAt" = $4::timestamptz, "counts" = '{}', "place" = jsonb_build_object('files', (SELECT count(*) FROM "CoworkerExportPart" WHERE "organizationId" = $1 AND "loadedAt" IS NOT NULL), 'last', "place"->'head') WHERE "organizationId" = $1 AND "id" = $2 AND "status" = 'ready'`, who.orgId, again.id, who.userId, at)
      return { ok: true as const }
    })
  }

  private async mayGo(q: Query, who: Person, a: { name: string; hash: string; withoutFiles: boolean }): Promise<{ id: string; shown: ShownAction } | { why: FirmLeaveFailure }> {
    if (!(await isHead(q, who))) return { why: 'only-the-head' }
    const l = await this.open(q, who.orgId, true)
    if (!l) return { why: 'not-found' }
    if (l.status !== 'ready') return { why: 'not-ready' }
    const parts = await partsOf(q, who.orgId, l.id)
    const shown = deleteMark(who.orgId, l, parts)
    if (shown.hash !== a.hash) return { why: 'content-changed' }
    if (a.name.trim() !== (await firmName(q, who.orgId))) return { why: 'wrong-name' }
    if (!a.withoutFiles && parts.some((p) => !p.taken)) return { why: 'files-not-taken' }
    if ((await q(`SELECT 1 AS x FROM "CoworkerHold" WHERE "organizationId" = $1 AND "endedAt" IS NULL LIMIT 1`, who.orgId)).length > 0) return { why: 'on-hold' }
    return { id: l.id, shown }
  }

  private async open(q: Query, orgId: string, lock = false): Promise<Row | null> {
    const [l] = await q<Row>(`SELECT "id","status","askedAt","counts","stuck" FROM "CoworkerLeaving" WHERE "organizationId" = $1 AND "kind" = 'firm' AND "status" IN ('exporting','ready','deleting') ${lock ? 'FOR UPDATE' : ''}`, orgId)
    return l ?? null
  }
}

const partsOf = (q: Query, orgId: string, leavingId: string): Promise<PartView[]> =>
  q<PartView>(`SELECT "no","what","size",("loadedAt" IS NOT NULL) AS "taken" FROM "CoworkerExportPart" WHERE "organizationId" = $1 AND "leavingId" = $2 ORDER BY "no"`, orgId, leavingId)

/** The confirmation as a small text to keep. */
export const confirmationText = (c: Confirmation): string => {
  const time = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`
  return ['Confirmation of deletion', '', `Company: ${c.firm}`, `Asked for on: ${time(c.askedAt)}`, `Confirmed by: ${c.by}, on ${time(c.confirmedAt)}, with the name of the company typed and a device check`, `Finished on: ${time(c.doneAt)}`, `Files taken before: ${c.files}`, '',
    'Everything the coworkers in Forge held of this company was deleted for good:', ...Object.entries(c.counts).sort().map(([k, n]) => `  ${k.replace(/^Coworker/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}: ${n}`), '',
    ...(c.lastHash ? [`Last line of the record in your files: number ${c.lastLine}, ${c.lastHash}`, 'The record is whole when its last line has this number and this sum, and every line fits the one before.', ''] : []),
    'Still there: this confirmation, and the switch that keeps coworkers off. Copies in backups go when the backups run out; if one is ever put back, the deletion is done again.', ''].join('\r\n')
}
