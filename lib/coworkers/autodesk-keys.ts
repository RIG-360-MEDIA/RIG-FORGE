/**
 * The keys of a person's Autodesk sign-in (worker side): fetched once after the person came back, renewed by one at a time,
 * and given back at the end. A key leaves this file only for the door (autodesk.ts), which sends it to Autodesk's one host.
 * What the service says: https://aps.autodesk.com/en/docs/oauth/v2/reference/http/gettoken-POST/ and …/revoke-POST/
 */
import { AUTODESK, autodeskOn, endAutodeskRow, lockAutodesk, plainAccount, plainSaid, seal, unseal, type AutodeskApp, type AutodeskRow, type AutodeskWhy } from './autodesk-sign-in'
import type { CoworkerDb, Query } from './db'
import { errorShape, tokenShape, type Tokens } from './oauth'
import type { OutboundResponse } from './outbound'
import type { PluginFetcher } from './plugin-client'
import { appendRecord } from './record'
import { OPEN_MS } from './sign-in'
import { NotDoneError } from './tools'

const BUSY_MS = 60_000
const MOST_TRIES = 4
/** Renewed this long before it ends, so it does not end in the middle of a call. */
const EARLY_MS = 2 * 60_000
const LIMITS = { httpsOnly: true, maxRedirects: 0, timeoutMs: 15_000, maxBytes: 256 * 1024 } as const

export interface AutodeskOwner { orgId: string; userId: string }
/** One key as it is now. `turn` counts the renewals, so that two who both hold an old key do not both renew it. */
export interface HeldKey { id: string; turn: number; key: string; comments: boolean; /** The address of the Autodesk account it belongs to, when Autodesk said it. */ account: string | null }

class KeyFault extends Error { constructor(readonly why: AutodeskWhy, readonly said: string | null = null) { super(why) } }
const json = (res: OutboundResponse): unknown => { try { return JSON.parse(res.body.toString('utf8')) } catch { return null } }

export class AutodeskKeys {
  private readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; fetcher: PluginFetcher; app: AutodeskApp | null; now?: () => number; pauseMs?: number }) { this.now = cfg.now ?? Date.now }
  private at(plus = 0): string { return new Date(this.now() + plus).toISOString() }

  // What the page wrote down.

  /** One step of one sign-in, if there is one to do. */
  async runOne(): Promise<boolean> {
    const [s] = await this.cfg.db.tx((q) => q<AutodeskRow>(
      `UPDATE "CoworkerAutodeskSignIn" SET "tries" = "tries" + 1, "busyUntil" = $2::timestamptz WHERE "id" = (
         SELECT "id" FROM "CoworkerAutodeskSignIn" WHERE "status" IN ('back','ending') AND ("busyUntil" IS NULL OR "busyUntil" <= $1::timestamptz) ORDER BY "changedAt", "no" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, this.at(), this.at(BUSY_MS)))
    if (!s) return false
    try {
      if (s.tries > MOST_TRIES) throw new KeyFault(s.status === 'ending' ? 'signed-out' : 'cut-off')
      if (s.status === 'back') await this.fetchKey(s)
      else await this.giveBack(s)
    } catch (e) {
      if (!(e instanceof KeyFault)) throw e
      await this.cfg.db.tx((q) => endAutodeskRow(q, s, e.why, e.said, new Date(this.now())))
    }
    return true
  }

  /** Sign-ins nobody came back from. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerAutodeskSignIn" WHERE "id" IN (SELECT "id" FROM "CoworkerAutodeskSignIn" WHERE "status" = 'open' AND "changedAt" < $1::timestamptz ORDER BY "no" FOR UPDATE SKIP LOCKED)`, this.at(-4 * OPEN_MS)))
  }

  private async post(path: 'token' | 'revoke', fields: Record<string, string>): Promise<OutboundResponse> {
    const app = this.cfg.app
    if (!app) throw new KeyFault('app-refused')
    try {
      // With the secret in the header the number must not stand in the body too: Autodesk answers 400 to that.
      return await this.cfg.fetcher(`${AUTODESK}/authentication/v2/${path}`, {
        ...LIMITS, method: 'POST', body: new URLSearchParams(fields).toString(),
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')}` },
      })
    } catch {
      throw new KeyFault('not-answering')
    }
  }

  private async tokens(fields: Record<string, string>): Promise<Tokens> {
    const res = await this.post('token', fields)
    if (res.status >= 500 || res.status === 429) throw new KeyFault('not-answering')
    const said = errorShape.safeParse(json(res))
    const words = said.success ? plainSaid(said.data.error, said.data.error_description) : null
    if (res.status === 401 || (said.success && said.data.error === 'invalid_client')) throw new KeyFault('app-refused', words)
    const t = tokenShape.safeParse(json(res))
    if (res.status !== 200 || !t.success || t.data.token_type.toLowerCase() !== 'bearer') throw new KeyFault('refused', words)
    return t.data
  }
  private endsAt(t: Tokens): string { return this.at((t.expires_in ?? 3599) * 1000) }

  /**
   * Whose account it is, so the person sees when it is not the one they meant. On Autodesk's one host, where this call is
   * still answered: https://aps.autodesk.com/en/docs/profile/v2/tutorials/tutorial_01/task2 . Not knowing it ends no sign-in.
   */
  private async accountOf(key: string): Promise<string | null> {
    try {
      const res = await this.cfg.fetcher(`${AUTODESK}/userinfo`, { ...LIMITS, method: 'GET', headers: { accept: 'application/json', authorization: `Bearer ${key}` } })
      return res.status === 200 ? plainAccount((json(res) as { email?: unknown } | null)?.email) : null
    } catch { return null }
  }

  private async fetchKey(s: AutodeskRow): Promise<void> {
    const [code, verifier] = [unseal(s, s.code), unseal(s, s.verifier)]
    if (!code || !verifier) throw new KeyFault('cut-off')
    const t = await this.tokens({ grant_type: 'authorization_code', code, redirect_uri: s.redirectUri, code_verifier: verifier })
    const [access, refresh] = [seal(s, t.access_token), t.refresh_token ? seal(s, t.refresh_token) : null]
    const account = await this.accountOf(t.access_token)
    const kept = access !== null && await this.cfg.db.tx(async (q) => {
      await lockAutodesk(q, s.organizationId, s.userId)
      const [still] = await q(`SELECT 1 AS x FROM "CoworkerAutodeskSignIn" WHERE "id" = $1 AND "status" = 'back'`, s.id)
      if (!still || !(await autodeskOn(q, s.organizationId))) return false
      await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'ending', "why" = 'begun-again', "account" = NULL, "tries" = 0, "busyUntil" = NULL, "changedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'in'`, s.organizationId, s.userId, this.at())
      await q(`UPDATE "CoworkerAutodeskSignIn" SET "status" = 'in', "why" = NULL, "code" = NULL, "verifier" = NULL, "access" = $2, "refresh" = $3, "keyEndsAt" = $4::timestamptz, "tries" = 0, "busyUntil" = NULL, "changedAt" = $5::timestamptz, "account" = $6 WHERE "id" = $1`, s.id, access, refresh, this.endsAt(t), this.at(), account)
      await appendRecord(q, { orgId: s.organizationId, event: 'signed-in', actorId: s.userId, summary: s.comments ? 'Autodesk (reading, and comments on issues)' : 'Autodesk (reading)' }, new Date(this.now()))
      return true
    })
    if (kept) return
    // Called off while the key was on its way: it is given back, not kept.
    await this.forget(t.refresh_token ?? null, t.access_token)
    throw new KeyFault('signed-out')
  }

  /** True when Autodesk took it, or will never. */
  private async forget(refresh: string | null, access: string | null): Promise<boolean> {
    for (const [token, kind] of [[refresh, 'refresh_token'], [access, 'access_token']] as const) {
      if (!token) continue
      const status = await this.post('revoke', { token, token_type_hint: kind }).then((r) => r.status, () => 0)
      if (status === 0 || status === 429 || status >= 500) return false
    }
    return true
  }
  private async giveBack(s: AutodeskRow): Promise<void> {
    if ((await this.forget(unseal(s, s.refresh), unseal(s, s.access))) || s.tries >= MOST_TRIES) throw new KeyFault('signed-out')
  }

  // While people work.

  /** The key of this person in this firm. `old`: one that Autodesk has just turned away, so another is needed. */
  async keyFor(w: AutodeskOwner, old?: HeldKey): Promise<HeldKey> {
    if (!this.cfg.app) throw new NotDoneError('autodesk-not-set-up')
    for (const end = Date.now() + 25_000; Date.now() < end;) {
      const got = await this.cfg.db.tx((q) => this.held(q, w, old))
      if ('key' in got) return got
      if ('renew' in got) return this.renew(got.renew)
      await new Promise((r) => setTimeout(r, this.cfg.pauseMs ?? 250))
    }
    throw new NotDoneError('autodesk-not-answering')
  }

  /** The row is held while it is read: whoever waits here for another one's renewal then reads the new key. */
  private async held(q: Query, w: AutodeskOwner, old?: HeldKey): Promise<HeldKey | { renew: AutodeskRow } | { wait: true }> {
    if (!(await autodeskOn(q, w.orgId))) throw new NotDoneError('autodesk-off')
    const [s] = await q<AutodeskRow>(`SELECT * FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'in' FOR UPDATE`, w.orgId, w.userId)
    if (!s) throw new NotDoneError((await q(`SELECT 1 AS x FROM "CoworkerAutodeskSignIn" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'over' AND "why" = 'connect-again'`, w.orgId, w.userId)).length > 0 ? 'autodesk-connect-again' : 'autodesk-not-connected')
    const key = unseal(s, s.access)
    if (!key) throw new NotDoneError('autodesk-connect-again')
    const good = s.keyEndsAt !== null && s.keyEndsAt.getTime() - EARLY_MS > this.now() && !(old && old.id === s.id && old.turn === s.turn)
    if (good) return { id: s.id, turn: s.turn, key, comments: s.comments, account: s.account }
    if (s.busyUntil && s.busyUntil.getTime() > this.now()) return { wait: true }
    await q(`UPDATE "CoworkerAutodeskSignIn" SET "busyUntil" = $2::timestamptz WHERE "id" = $1`, s.id, this.at(BUSY_MS))
    return { renew: s }
  }

  /** A renewal key works once (https://aps.autodesk.com/blog/about-refresh-token), so only the one who marked the row comes here. */
  private async renew(s: AutodeskRow): Promise<HeldKey> {
    const refresh = unseal(s, s.refresh)
    if (!refresh) return this.ended(s)
    let t: Tokens
    try {
      t = await this.tokens({ grant_type: 'refresh_token', refresh_token: refresh })
    } catch (e) {
      if (!(e instanceof KeyFault)) throw e
      if (e.why === 'refused') return this.ended(s)
      // Autodesk is away, or Forge's own secret there is wrong: that is no reason to sign people out.
      await this.cfg.db.tx((q) => q(`UPDATE "CoworkerAutodeskSignIn" SET "busyUntil" = NULL WHERE "id" = $1 AND "status" = 'in' AND "turn" = $2`, s.id, s.turn))
      throw new NotDoneError(e.why === 'app-refused' ? 'autodesk-app-refused' : 'autodesk-not-answering')
    }
    const [access, next] = [seal(s, t.access_token), t.refresh_token ? seal(s, t.refresh_token) : null]
    const kept = await this.cfg.db.tx((q) => q(`UPDATE "CoworkerAutodeskSignIn" SET "access" = $2, "refresh" = $3, "keyEndsAt" = $4::timestamptz, "turn" = "turn" + 1, "busyUntil" = NULL WHERE "id" = $1 AND "status" = 'in' AND "turn" = $5 RETURNING "id"`, s.id, access, next, this.endsAt(t), s.turn))
    if (kept.length === 1) return { id: s.id, turn: s.turn + 1, key: t.access_token, comments: s.comments, account: s.account }
    // Signed out in the meantime: the new pair is not kept, and Autodesk hears that too.
    await this.forget(t.refresh_token ?? null, t.access_token)
    throw new NotDoneError('autodesk-not-connected')
  }

  private async ended(s: AutodeskRow): Promise<never> {
    await this.cfg.db.tx((q) => endAutodeskRow(q, s, 'connect-again', null, new Date(this.now())))
    throw new NotDoneError('autodesk-connect-again')
  }
}
