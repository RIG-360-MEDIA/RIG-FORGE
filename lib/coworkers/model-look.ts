/**
 * Asks a service for its list of models, with the key an admin just pasted. Only the worker does this. A key never goes along
 * when the service sends us somewhere else, and nothing the service says is shown except the names and sizes in its list.
 */
import { decryptSecret } from '@/lib/secret-box'

import type { CoworkerDb } from './db'
import type { LookRow } from './model-look-words'
import { OutboundError, outboundFetch, type OutboundDeps } from './outbound'
import { listAddress, readOffers, type Offer } from './service-list'
import { headersFor, serviceOf } from './services'
import { isAdmin } from './staff'

const HOUR = 3_600_000
/** Longer than one question can take: then the worker that had it is gone. */
const LOST_MS = 2 * 60_000
const FAULT: Readonly<Record<string, string>> = { 'inside-address': 'inside-address', 'not-secure': 'not-secure', 'bad-address': 'bad-address', 'too-many-redirects': 'moved', timeout: 'no-time', 'connection-failed': 'not-there', 'not-found': 'not-there' }
const byStatus = (s: number): string => (s === 401 || s === 403 ? 'key-refused' : s === 429 || s === 402 || s >= 500 ? 'busy' : 'no-list')

type Found = { ok: true; models: Offer[] } | { ok: false; why: string }

export class ModelLooks {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; outbound?: OutboundDeps; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** One wish, if there is one. True when there was. */
  async runOne(): Promise<boolean> {
    const now = this.now()
    const [l] = await this.cfg.db.tx((q) => q<LookRow>(
      `UPDATE "CoworkerModelLook" SET "state" = 'looking', "startedAt" = $1::timestamptz WHERE "id" = (
         SELECT "id" FROM "CoworkerModelLook" WHERE "at" > $3::timestamptz AND ("state" = 'waits' OR ("state" = 'looking' AND "startedAt" <= $2::timestamptz)) ORDER BY "at", "id" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      new Date(now).toISOString(), new Date(now - LOST_MS).toISOString(), new Date(now - HOUR).toISOString()))
    if (!l) return false
    const may = await this.cfg.db.tx((q) => isAdmin(q, { orgId: l.organizationId, userId: l.userId }))
    const r = may ? await this.ask(l) : { ok: false as const, why: 'not-allowed' }
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerModelLook" SET "state" = $2, "why" = $3, "models" = $4::jsonb WHERE "id" = $1 AND "state" = 'looking'`, l.id, r.ok ? 'done' : 'failed', r.ok ? null : r.why, JSON.stringify(r.ok ? r.models : [])))
    return true
  }

  private async ask(l: LookRow): Promise<Found> {
    const s = serviceOf(l.service)
    const key = l.secret ? decryptSecret(l.secret) : null
    if (!s || !key) return { ok: false, why: 'key-cannot-be-opened' }
    try {
      const res = await outboundFetch(listAddress(s, l.address), { httpsOnly: true, maxRedirects: 0, timeoutMs: 20_000, maxBytes: 8 * 1024 * 1024, headers: { accept: 'application/json', ...headersFor(s, key) } }, this.cfg.outbound)
      if (res.status !== 200) return { ok: false, why: byStatus(res.status) }
      const text = res.body.toString('utf8')
      // A list that holds our key was made to show it to somebody.
      if (text.includes(key)) return { ok: false, why: 'no-list' }
      const models = readOffers(s, JSON.parse(text))
      return models.length > 0 ? { ok: true, models } : { ok: false, why: 'no-list' }
    } catch (e) {
      return { ok: false, why: e instanceof OutboundError ? FAULT[e.why] ?? 'no-list' : 'no-list' }
    }
  }

  /** Keys of wishes nobody finished do not stay. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerModelLook" WHERE "at" <= $1::timestamptz`, new Date(this.now() - HOUR).toISOString()))
  }
}
