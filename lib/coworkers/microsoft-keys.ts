/**
 * The keys of Microsoft 365 (worker side): fetched once the person came back, renewed one at a time, and read afresh from
 * the database at every use, so signing out ends everything at once. No key ever leaves this file but in the header of a
 * request to Microsoft Graph. Fixed addresses only.
 */
import { z } from 'zod'

import type { CoworkerDb, Query } from './db'
import { grantedParts, inOrder, inWords, LOGIN, PARTS, scopeOf, type MicrosoftPart } from './microsoft-parts'
import { endMicrosoft, NO_ASK, type MicrosoftRow } from './microsoft-signin'
import { canLock, lockFor, openFor, type Owner } from './owner-lock'
import type { OutboundResponse } from './outbound'
import type { PluginFetcher } from './plugin-client'
import { appendRecord } from './record'
import { NotDoneError } from './tools'

const TOKEN = `${LOGIN}/token`
const ME = 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName'
const LIMITS = { httpsOnly: true, maxRedirects: 0, timeoutMs: 15_000, maxBytes: 256 * 1024 } as const
const BUSY_MS = 60_000
const MOST_TRIES = 4
/** Renewed this long before it ends, so it does not end in the middle of a call. */
const EARLY_MS = 120_000

// learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow, "Successful response" and "Error response"
/** Goes into a header, so no spaces and no new lines. */
const key = z.string().max(20_000).regex(/^[\x21-\x7e]+$/)
const tokens = z.object({ access_token: key, token_type: z.string(), expires_in: z.coerce.number().positive().max(7 * 86_400), refresh_token: key.optional(), scope: z.string().max(4000).optional() })
const fault = z.object({ error: z.string().max(200) })
const person = z.object({ mail: z.string().max(320).nullish(), userPrincipalName: z.string().max(320).nullish() })
type Tokens = z.infer<typeof tokens>
/** `ended`: only the person can help. `ours`: Forge's own secret is not accepted. `later`: try again. */
type Got = { ok: true; t: Tokens } | { ok: false; how: 'ended' | 'ours' | 'later' }

const json = (res: OutboundResponse): unknown => { try { return JSON.parse(res.body.toString('utf8')) } catch { return null } }

export interface MicrosoftKeysConfig { db: CoworkerDb; fetcher: PluginFetcher; clientId: string; clientSecret: string; lockSecret: string; now?: () => number; pauseMs?: number }
export interface MicrosoftKey { token: string; account: string | null }
/** What a person has turned on. `since`: from when on this is so; `known`: they had something to do with Microsoft before. */
export interface MicrosoftUse { parts: readonly MicrosoftPart[]; since: Date | null; /** Which account it is, for the person to see. */ account: string | null }
/** An address as people write it: no spaces, no hidden letters, and not longer than an address can be. */
const ADDRESS = /^[^\s@<>"\p{C}]{1,64}@[^\s@<>"\p{C}]{1,190}$/u

export class MicrosoftKeys {
  private readonly now: () => number
  constructor(private readonly cfg: MicrosoftKeysConfig) { this.now = cfg.now ?? Date.now }
  get setUp(): boolean { return this.cfg.clientId !== '' && this.cfg.clientSecret !== '' && canLock(this.cfg.lockSecret) }
  private at(ms = 0): string { return new Date(this.now() + ms).toISOString() }

  private async post(o: Record<string, string>): Promise<Got> {
    let res: OutboundResponse
    try {
      res = await this.cfg.fetcher(TOKEN, { ...LIMITS, method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, ...o }).toString() })
    } catch {
      return { ok: false, how: 'later' }
    }
    const [t, no] = [tokens.safeParse(json(res)), fault.safeParse(json(res))]
    if (res.status === 200 && t.success && t.data.token_type.toLowerCase() === 'bearer') return { ok: true, t: t.data }
    if (res.status === 429 || res.status >= 500 || !no.success || no.data.error === 'temporarily_unavailable') return { ok: false, how: 'later' }
    return { ok: false, how: ['invalid_client', 'unauthorized_client'].includes(no.data.error) ? 'ours' : 'ended' }
  }

  // After the person came back.

  /** One sign-in further, if there is one to finish. */
  async runOne(): Promise<boolean> {
    if (!this.setUp) return false
    const [r] = await this.cfg.db.tx((q) => q<MicrosoftRow>(
      `UPDATE "CoworkerMicrosoft" SET "askTries" = "askTries" + 1, "askBusyUntil" = $2::timestamptz WHERE ("organizationId","userId") = (
         SELECT "organizationId","userId" FROM "CoworkerMicrosoft" WHERE "ask" = 'back' AND ("askBusyUntil" IS NULL OR "askBusyUntil" <= $1::timestamptz) ORDER BY "askedAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`, this.at(), this.at(BUSY_MS)))
    if (!r) return false
    const w = { orgId: r.organizationId, userId: r.userId }
    const [code, verifier] = [openFor(this.cfg.lockSecret, w, 'microsoft:code', r.askCode), openFor(this.cfg.lockSecret, w, 'microsoft:verifier', r.askVerifier)]
    if (!code || !verifier || !r.askReturn || !r.askParts || r.askTries > MOST_TRIES) { await this.noSignIn(r, 'sign-in-broken-off'); return true }
    const got = await this.post({ grant_type: 'authorization_code', code, redirect_uri: r.askReturn, code_verifier: verifier, scope: scopeOf(r.askParts) })
    if (!got.ok) {
      if (got.how === 'later') await this.cfg.db.tx((q) => q(`UPDATE "CoworkerMicrosoft" SET "askBusyUntil" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "askCode" = $4`, w.orgId, w.userId, this.at(5000), r.askCode))
      else await this.noSignIn(r, got.how === 'ours' ? 'microsoft-app-refused' : 'sign-in-refused')
      return true
    }
    const granted = grantedParts(got.t.scope ?? '')
    const parts = r.askParts.filter((p) => granted.includes(p))
    if (!got.t.refresh_token || parts.length === 0) await this.noSignIn(r, 'microsoft-no-rights')
    else await this.signedIn(r, got.t, got.t.refresh_token, granted, parts, await this.whose(got.t.access_token))
    return true
  }

  private noSignIn(r: MicrosoftRow, why: string): Promise<unknown> {
    return this.cfg.db.tx((q) => q(`UPDATE "CoworkerMicrosoft" SET ${NO_ASK}, "why" = $3, "changedAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "ask" = 'back' AND "askCode" = $5`, r.organizationId, r.userId, why, this.at(), r.askCode))
  }

  /** Signed out, turned off or begun again in the meantime: then the new keys are not kept. */
  private signedIn(r: MicrosoftRow, t: Tokens, refresh: string, granted: MicrosoftPart[], parts: MicrosoftPart[], account: string | null): Promise<void> {
    const w = { orgId: r.organizationId, userId: r.userId }
    return this.cfg.db.tx(async (q) => {
      const kept = await q(
        `UPDATE "CoworkerMicrosoft" SET ${NO_ASK}, "account" = $3, "parts" = $4::text[], "granted" = $5::text[], "refresh" = $6, "access" = $7, "accessEndsAt" = $8::timestamptz, "busyUntil" = NULL, "why" = $9, "since" = $10::timestamptz, "changedAt" = $10::timestamptz
         WHERE "organizationId" = $1 AND "userId" = $2 AND "ask" = 'back' AND "askCode" = $11 AND EXISTS (SELECT 1 FROM "CoworkerMicrosoftFirm" f WHERE f."organizationId" = $1 AND f."on") RETURNING 1 AS x`,
        w.orgId, w.userId, account, inOrder(parts), granted, this.lock(w, 'refresh', refresh), this.lock(w, 'access', t.access_token), this.at(t.expires_in * 1000), parts.length < (r.askParts?.length ?? 0) ? 'microsoft-not-all-rights' : null, this.at(), r.askCode)
      if (kept.length > 0) await appendRecord(q, { orgId: w.orgId, event: 'microsoft-signed-in', actorId: w.userId, summary: `Signed in to Microsoft for: ${inWords(parts)}` }, new Date(this.now()))
    })
  }

  /** Only shown to the person themselves, so they see which account it is. Without it the sign-in is good all the same. */
  private async whose(token: string): Promise<string | null> {
    try {
      const res = await this.cfg.fetcher(ME, { ...LIMITS, headers: { accept: 'application/json', authorization: `Bearer ${token}` } })
      const p = res.status === 200 ? person.safeParse(json(res)) : null
      // The name they sign in with. "mail" is only a field that an admin over there can fill with any address.
      const a = p?.success ? p.data.userPrincipalName || p.data.mail || '' : ''
      return ADDRESS.test(a) ? a : null
    } catch {
      return null
    }
  }

  private lock(w: Owner, what: 'refresh' | 'access', text: string): string { return lockFor(this.cfg.lockSecret, w, `microsoft:${what}`, text) }
  private open(r: MicrosoftRow, what: 'refresh' | 'access'): string | null { return openFor(this.cfg.lockSecret, { orgId: r.organizationId, userId: r.userId }, `microsoft:${what}`, r[what]) }

  // While people work.

  /** What this person has chosen. Also when an admin has turned Microsoft off since: then it is refused, and nothing goes out through Google instead. */
  use(w: Owner): Promise<MicrosoftUse> {
    return this.cfg.db.tx(async (q) => {
      const [r] = await q<{ parts: MicrosoftPart[]; since: Date; account: string | null }>(`SELECT m."parts", m."since", m."account" FROM "CoworkerMicrosoft" m WHERE m."organizationId" = $1 AND m."userId" = $2`, w.orgId, w.userId)
      return { parts: this.setUp && r ? r.parts : [], since: r?.since ?? null, account: r?.account ?? null }
    })
  }

  /**
   * A key for this part, renewed when it is about to end. `refused`: Microsoft did not take this one, so another is needed.
   * One renewal at a time: the others wait and then read the new key.
   */
  async key(w: Owner, part: MicrosoftPart, refused: string | null = null): Promise<MicrosoftKey> {
    if (!this.setUp) throw new NotDoneError('microsoft-not-set-up')
    for (const end = Date.now() + 25_000; Date.now() < end;) {
      const got = await this.cfg.db.tx(async (q): Promise<MicrosoftKey | { mine: MicrosoftRow } | null> => {
        const r = await this.allowed(q, w, part)
        const access = this.open(r, 'access')
        if (access && access !== refused && r.accessEndsAt && r.accessEndsAt.getTime() - EARLY_MS > this.now()) return { token: access, account: r.account }
        if (r.busyUntil && r.busyUntil.getTime() > this.now()) return null
        await q(`UPDATE "CoworkerMicrosoft" SET "busyUntil" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2`, w.orgId, w.userId, this.at(BUSY_MS))
        return { mine: r }
      })
      if (got && 'token' in got) return got
      if (got) return this.renew(w, got.mine)
      await new Promise((r) => setTimeout(r, this.cfg.pauseMs ?? 250))
    }
    throw new NotDoneError('microsoft-not-answering')
  }

  private async allowed(q: Query, w: Owner, part: MicrosoftPart): Promise<MicrosoftRow> {
    const [on] = await q(`SELECT 1 AS x FROM "CoworkerMicrosoftFirm" WHERE "organizationId" = $1 AND "on"`, w.orgId)
    if (!on) throw new NotDoneError('microsoft-off')
    const [r] = await q<MicrosoftRow>(`SELECT * FROM "CoworkerMicrosoft" WHERE "organizationId" = $1 AND "userId" = $2 FOR UPDATE`, w.orgId, w.userId)
    if (!r?.refresh) throw new NotDoneError((r?.parts ?? []).length > 0 ? 'microsoft-connect-again' : 'microsoft-not-connected')
    if (!(PARTS as readonly string[]).includes(part) || !r.parts.includes(part)) throw new NotDoneError(`microsoft-part-not-connected: ${part}`)
    return r
  }

  private async renew(w: Owner, r: MicrosoftRow): Promise<MicrosoftKey> {
    const refresh = this.open(r, 'refresh')
    const got: Got = refresh ? await this.post({ grant_type: 'refresh_token', refresh_token: refresh, scope: scopeOf(r.granted) }) : { ok: false, how: 'ended' }
    // The locked text is new each time it is written, so it says whether this is still the same sign-in.
    const same = `"organizationId" = $1 AND "userId" = $2 AND "refresh" = $3`
    if (!got.ok) {
      // The parts stay: mail that belongs to Outlook must not go out through Google only because the sign-in ended.
      await this.cfg.db.tx((q) => got.how === 'ended'
        ? q(`UPDATE "CoworkerMicrosoft" SET "refresh" = NULL, "access" = NULL, "accessEndsAt" = NULL, "granted" = '{}', "busyUntil" = NULL, "why" = 'microsoft-connect-again', "changedAt" = $4::timestamptz WHERE ${same}`, w.orgId, w.userId, r.refresh, this.at())
        : q(`UPDATE "CoworkerMicrosoft" SET "busyUntil" = NULL WHERE ${same}`, w.orgId, w.userId, r.refresh))
      throw new NotDoneError(got.how === 'ended' ? 'microsoft-connect-again' : got.how === 'ours' ? 'microsoft-app-refused' : 'microsoft-not-answering')
    }
    const { t } = got
    // A new renewal key comes with it; the old one is thrown away: learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow, "Refresh the access token"
    const kept = await this.cfg.db.tx((q) => q(`UPDATE "CoworkerMicrosoft" SET "refresh" = $4, "access" = $5, "accessEndsAt" = $6::timestamptz, "busyUntil" = NULL, "why" = NULL WHERE ${same} RETURNING 1 AS x`, w.orgId, w.userId, r.refresh, this.lock(w, 'refresh', t.refresh_token ?? refresh!), this.lock(w, 'access', t.access_token), this.at(t.expires_in * 1000)))
    // Signed out in the meantime: the new key is not kept and not used.
    if (kept.length === 0) throw new NotDoneError('microsoft-not-connected')
    return { token: t.access_token, account: r.account }
  }

  /** People who no longer work here, and sign-ins nobody finished. */
  async tidy(stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>): Promise<number> {
    const all = await this.cfg.db.tx((q) => q<Owner>(`SELECT "organizationId" AS "orgId", "userId" FROM "CoworkerMicrosoft" WHERE "refresh" IS NOT NULL OR "ask" IS NOT NULL`))
    let n = 0
    for (const w of all) n += await this.cfg.db.tx(async (q) => ((await stillHere(q, w.orgId, w.userId)) ? 0 : endMicrosoft(q, w.orgId, w.userId, new Date(this.now()))))
    await this.cfg.db.tx((q) => q(`UPDATE "CoworkerMicrosoft" SET ${NO_ASK} WHERE "ask" = 'open' AND "askedAt" < $1::timestamptz`, this.at(-86_400_000)))
    return n
  }
}
