/**
 * The link to a person's own computer. The computer holds a private key that never leaves it and signs every
 * request with a number that only goes up, so a copied or repeated request is refused. Forge's worker signs every
 * command, so the web app alone cannot make a computer do anything. A command is handed out once: after a lost
 * connection it is "not sure" or "failed", never sent again.
 */
import { createPrivateKey, createPublicKey, randomBytes, randomUUID, sign, verify } from 'node:crypto'

import { canonicalJson, sha256Hex } from './canonical'
import { computerFor, freeName, helloSchema, isOnline, renameComputer, screenState, type ComputerKind, type ScreenState, NEWEST_HELPER, TAKES_PROGRAMS } from './computers'
import type { CoworkerDb, Query } from './db'
import { namesFor } from './mates'
import { jobsToPick, type JobToPick } from './offered-page'
import { programsOf, type FirmProgram } from './programs'
import { appendRecord } from './record'
import { mustBeOpen, onlyOpen } from './key-files'
import { isClosed, switchedOff } from './rights'
import { keepShown, type ShownIn } from './shown'
import { NotDoneError, StillGoing, type ToolContext } from './tools'

export type { ComputerKind } from './computers'
const PAUSED_WAIT_MS = 2000

/** `state` counts only while it is online. `old`: the helper there has to be updated for the newest work. */
export interface Computer { id: string; kind: ComputerKind; name: string; createdAt: Date; seenAt: Date | null; online: boolean; state: ScreenState; old: boolean }
export interface SignedRequest { computerId: string; counter: number; signature: string; path: string; body: string }
export interface Command { body: string; signature: string }
type Owner = { orgId: string; userId: string }

const PAIR_TTL_MS = 5 * 60_000
const MAX_COMPUTERS = 10
/** No letters or digits that look alike. */
const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_LENGTH = 10
const WAIT_STEP_MS = 500
const MAX_COUNTER = Number.MAX_SAFE_INTEGER

interface ComputerRow { id: string; organizationId: string; userId: string; kind: ComputerKind; name: string; publicKey: string; counter: bigint; session: string | null; createdAt: Date; seenAt: Date | null; removedAt: Date | null; version: number; state: ScreenState }

const publicKeyOf = (spki: string) => createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' })
const good = (key: ReturnType<typeof createPublicKey>): boolean => key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
const codeHash = (code: string): string => sha256Hex(`pair.${code.toUpperCase().replace(/[^0-9A-Z]/g, '')}`)
/** What the computer signs. The path is inside, so a request cannot be moved to another address. */
export const requestText = (r: Omit<SignedRequest, 'signature'>): string => `forge-link.v1\n${r.computerId}\n${r.counter}\n${r.path}\n${sha256Hex(r.body)}`

export interface LinkConfig {
  db: CoworkerDb
  /** Public part of the worker's command key, given to a computer once, when it is connected. */
  commandKey: string
  stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>
  now?: () => number
}

/** The web side: connecting computers, handing over commands, taking results. It cannot make commands. */
export class Link {
  private readonly now: () => number
  constructor(private readonly cfg: LinkConfig) {
    this.now = cfg.now ?? Date.now
  }

  /** Called only after a fresh sign-in or a device check (see the route). */
  async beginPairing(who: Owner): Promise<{ code: string; expiresAt: Date }> {
    // 30 letters, 10 places: about 590 million million codes, each good once for five minutes.
    let code = ''
    while (code.length < CODE_LENGTH) for (const b of randomBytes(16)) if (b < 240 && code.length < CODE_LENGTH) code += CODE_LETTERS[b % 30]
    const now = this.now()
    const expiresAt = new Date(now + PAIR_TTL_MS)
    await this.cfg.db.tx(async (q) => {
      await q(`DELETE FROM "CoworkerPairing" WHERE "expiresAt" < $1::timestamptz OR ("organizationId" = $2 AND "userId" = $3 AND "usedAt" IS NULL)`, new Date(now).toISOString(), who.orgId, who.userId)
      await q(`INSERT INTO "CoworkerPairing" ("codeHash","organizationId","userId","expiresAt") VALUES ($1,$2,$3,$4::timestamptz)`, codeHash(code), who.orgId, who.userId, expiresAt.toISOString())
    })
    return { code: `${code.slice(0, 5)}-${code.slice(5)}`, expiresAt }
  }

  async pair(p: { code: string; kind: ComputerKind; name: string; publicKey: string }): Promise<{ ok: true; computerId: string; commandKey: string } | { ok: false }> {
    try {
      if (!good(publicKeyOf(p.publicKey))) return { ok: false }
    } catch {
      return { ok: false } // not a key at all
    }
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [who] = await q<{ organizationId: string; userId: string }>(
        `UPDATE "CoworkerPairing" SET "usedAt" = $2::timestamptz WHERE "codeHash" = $1 AND "usedAt" IS NULL AND "expiresAt" > $2::timestamptz RETURNING "organizationId","userId"`,
        codeHash(p.code), now.toISOString(),
      )
      if (!who || !(await this.cfg.stillHere(q, who.organizationId, who.userId))) return { ok: false }
      const have = await q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL`, who.organizationId, who.userId)
      const taken = await q(`SELECT 1 AS x FROM "CoworkerComputer" WHERE "publicKey" = $1`, p.publicKey)
      if (have.length >= MAX_COMPUTERS || taken.length > 0) return { ok: false }
      const id = randomUUID()
      const name = await freeName(q, { orgId: who.organizationId, userId: who.userId }, p.name)
      await q(
        `INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)`,
        id, who.organizationId, who.userId, p.kind, name, p.publicKey, now.toISOString(),
      )
      await appendRecord(q, { orgId: who.organizationId, event: 'computer-added', actorId: who.userId, summary: `${p.kind}: ${name}` }, now)
      return { ok: true, computerId: id, commandKey: this.cfg.commandKey }
    })
  }

  async computers(who: Owner): Promise<Computer[]> {
    const rows = await this.cfg.db.tx((q) =>
      q<ComputerRow>(`SELECT * FROM "CoworkerComputer" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL ORDER BY "createdAt"`, who.orgId, who.userId),
    )
    return rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, createdAt: r.createdAt, seenAt: r.seenAt, online: isOnline(r, this.now()), state: r.state, old: r.kind === 'windows' && r.version < NEWEST_HELPER }))
  }

  /** The name as it is kept now: another one of theirs may have this name already. Null when it is not theirs, or is no name. */
  rename(who: Owner, computerId: string, name: string): Promise<string | null> {
    return this.cfg.db.tx((q) => renameComputer(q, who, computerId, name))
  }

  /** Takes effect at once: the next request from it is refused and nothing waiting is handed over. */
  async remove(who: Owner, computerId: string): Promise<boolean> {
    return this.cfg.db.tx(async (q) => {
      const now = new Date(this.now())
      const [c] = await q<ComputerRow>(
        `UPDATE "CoworkerComputer" SET "removedAt" = $4::timestamptz, "session" = NULL WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "removedAt" IS NULL RETURNING *`,
        computerId, who.orgId, who.userId, now.toISOString(),
      )
      if (!c) return false
      await dropLink(q, computerId, now)
      await appendRecord(q, { orgId: who.orgId, event: 'computer-removed', actorId: who.userId, summary: `${c.kind}: ${c.name}` }, now)
      return true
    })
  }

  /** Starts the one live link. An older link of the same computer ends, and what it was doing is closed. */
  async hello(r: SignedRequest): Promise<{ session: string; programs?: FirmProgram[] } | null> {
    return this.signed(r, async (q, c, now) => {
      const session = randomUUID()
      await dropLink(q, c.id, now)
      // The older helpers and the browser add-on send nothing here.
      const said = helloSchema.safeParse(bodyOf(r))
      const { version = 1, ...about } = said.success ? said.data : {}
      await q(`UPDATE "CoworkerComputer" SET "session" = $2, "version" = $3::int, "about" = $4::jsonb, "state" = 'open' WHERE "id" = $1`, c.id, session, version, JSON.stringify(about))
      return { session, ...(await offered(q, { ...c, version })) }
    })
  }

  /** The next command, if there is one. Each is handed out once. Waits up to `waitMs` for one to come. */
  async next(r: SignedRequest, session: string, waitMs = 0): Promise<{ command: Command | null; now: number; programs?: FirmProgram[] } | null> {
    let programs: { programs?: FirmProgram[] } = {}
    let paused = false
    const first = await this.signed(r, async (q, c, now) => {
      const state = screenState.safeParse((bodyOf(r) as { state?: unknown } | null)?.state)
      if (state.success && state.data !== c.state && c.session === session) await q(`UPDATE "CoworkerComputer" SET "state" = $2 WHERE "id" = $1`, c.id, state.data)
      paused = state.success && state.data === 'paused'
      programs = await offered(q, c)
      return take(q, c.id, session, now)
    })
    // A paused PC asks again soon, so that "Go on" counts within a moment and not only at the end of a long wait.
    const end = Date.now() + (paused ? Math.min(waitMs, PAUSED_WAIT_MS) : waitMs)
    let got = first
    while (got && !got.command && Date.now() < end) {
      await new Promise((done) => setTimeout(done, WAIT_STEP_MS))
      got = await this.cfg.db.tx((q) => take(q, r.computerId, session, new Date(this.now())))
    }
    return got && { ...got, ...programs }
  }

  /**
   * 'going': the computer has begun and tells how far it is. The end comes later, also over a new link. `stop`: it must not go
   * on, because the job was stopped, an admin closed the tool or the person, or this computer is no longer connected.
   */
  async result(r: SignedRequest, session: string, commandId: string, out: { status: 'done' | 'failed' | 'unsure' | 'going'; result: unknown }): Promise<{ kept: boolean; stop?: true } | null> {
    return this.signed(r, async (q, c, now) => {
      if (c.session === null || c.session !== session) return null
      if (out.status === 'going') {
        const [k] = await q<Going>(
          `UPDATE "CoworkerCommand" SET "status" = 'going', "result" = $3::jsonb, "goingAt" = COALESCE("goingAt", $4::timestamptz), "heardAt" = $4::timestamptz WHERE "id" = $1 AND "computerId" = $2 AND "hasEffect" AND "status" IN ('sent','going') RETURNING "jobId","actionId"`,
          commandId, c.id, canonicalJson(out.result ?? null), now.toISOString(),
        )
        return { kept: k !== undefined, ...(k && (await mustStop(q, c.organizationId, k)) ? { stop: true as const } : {}) }
      }
      const rows = await q(
        `UPDATE "CoworkerCommand" SET "status" = $3, "result" = $4::jsonb, "finishedAt" = $5::timestamptz WHERE "id" = $1 AND "computerId" = $2 AND "status" IN ('sent','going') RETURNING "id"`,
        commandId, c.id, out.status, canonicalJson(out.result ?? null), now.toISOString(),
      )
      // Its step may have been given up as "not sure" meanwhile: Forge looks once more, now that the end is known.
      if (rows.length === 1) await q(`UPDATE "CoworkerAction" a SET "lookAt" = $3::timestamptz FROM "CoworkerCommand" c WHERE c."id" = $1 AND c."goingAt" IS NOT NULL AND a."organizationId" = c."organizationId" AND a."id" = c."actionId" AND a."organizationId" = $2 AND a."status" = 'unsure'`, commandId, c.organizationId, now.toISOString())
      return { kept: rows.length === 1 }
    }, out.status === 'going' ? { kept: false, stop: true } : null)
  }

  /** Is this request really from a connected computer? For sound that is only turned into text. */
  async known(r: SignedRequest): Promise<boolean> {
    return (await this.signed(r, async () => true)) === true
  }

  /** The jobs that may get a page the person offers. Only their own, and only those they sit at. */
  async jobs(r: SignedRequest): Promise<{ jobs: JobToPick[] } | null> {
    return this.signed(r, async (q, c) => ({ jobs: await jobsToPick(q, { orgId: c.organizationId, userId: c.userId }) }))
  }

  /** What the person showed on this computer. They started it there; Forge cannot. */
  async shown(r: SignedRequest, s: ShownIn): Promise<{ kept: boolean } | null> {
    return this.signed(r, async (q, c, now) => ({ kept: (await keepShown(q, { orgId: c.organizationId, userId: c.userId, computerId: c.id }, s, now)) !== null }))
  }

  /**
   * Null = refused, always for the same unexplained reason. `gone`: what a computer hears instead that was removed, or whose
   * person left. Only one that signs with its own key hears it, and nothing is written down.
   */
  private async signed<T>(r: SignedRequest, fn: (q: Query, c: ComputerRow, now: Date) => Promise<T | null>, gone: T | null = null): Promise<T | null> {
    if (!Number.isSafeInteger(r.counter) || r.counter <= 0 || r.counter >= MAX_COUNTER) return null
    return this.cfg.db.tx(async (q) => {
      const [c] = await q<ComputerRow>(`SELECT * FROM "CoworkerComputer" WHERE "id" = $1 FOR UPDATE`, r.computerId)
      if (!c || BigInt(r.counter) <= c.counter) return null
      const { signature, ...rest } = r
      if (!verify('sha256', Buffer.from(requestText(rest)), { key: publicKeyOf(c.publicKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64'))) return null
      if (c.removedAt || !(await this.cfg.stillHere(q, c.organizationId, c.userId))) return gone
      const now = new Date(this.now())
      // The number is used up whatever the answer is, so the same request can never be tried again.
      await q(`UPDATE "CoworkerComputer" SET "counter" = $2::bigint, "seenAt" = $3::timestamptz WHERE "id" = $1`, c.id, String(r.counter), now.toISOString())
      return fn(q, c, now)
    })
  }
}

const bodyOf = (r: SignedRequest): unknown => { try { return JSON.parse(r.body || '{}') } catch { return null } }

type Going = { jobId: string; actionId: string }
/** The same questions the gate asks before a step, asked again while its work goes on. */
async function mustStop(q: Query, orgId: string, k: Going): Promise<boolean> {
  const [j] = await q<{ status: string; organizationId: string; userId: string; coworkerId: string; tool: string }>(
    `SELECT j."status", j."organizationId", j."userId", j."coworkerId", a."tool" FROM "CoworkerJob" j JOIN "CoworkerAction" a ON a."organizationId" = $1 AND a."id" = $3 WHERE j."organizationId" = $1 AND j."id" = $2`,
    orgId, k.jobId, k.actionId)
  return j !== undefined && (j.status === 'stopped' || (await isClosed(q, j, j.tool)) || (await switchedOff(q, j, j.tool)))
}

/** What the person may tick there. It is only shown: what counts is the list the worker signs into each command. */
const offered = async (q: Query, c: { kind: ComputerKind; version: number; organizationId: string }): Promise<{ programs?: FirmProgram[] }> =>
  (c.kind === 'windows' && c.version >= TAKES_PROGRAMS ? { programs: await programsOf(q, c.organizationId) } : {})

/** Null when this link has ended meanwhile. */
async function take(q: Query, computerId: string, session: string, now: Date): Promise<{ command: Command | null; now: number } | null> {
  const [c] = await q<{ session: string | null }>(`SELECT "session" FROM "CoworkerComputer" WHERE "id" = $1 AND "removedAt" IS NULL FOR UPDATE`, computerId)
  if (!c || c.session === null || c.session !== session) return null
  const [cmd] = await q<Command>(
    `UPDATE "CoworkerCommand" SET "status" = 'sent', "sentAt" = $2::timestamptz WHERE "id" = (
       SELECT "id" FROM "CoworkerCommand" WHERE "computerId" = $1 AND "status" = 'ready' AND "expiresAt" > $2::timestamptz ORDER BY "createdAt", "id" LIMIT 1 FOR UPDATE)
     RETURNING "body","signature"`,
    computerId, now.toISOString(),
  )
  return { command: cmd ?? null, now: now.getTime() } // the time, so a wrong clock on the computer does not matter
}

/** What the ended link was doing cannot be known. Commands not handed over yet stay ready for the new link. */
export async function dropLink(q: Query, computerId: string, now: Date): Promise<void> {
  await q(
    `UPDATE "CoworkerCommand" SET "status" = CASE WHEN "hasEffect" THEN 'unsure' ELSE 'failed' END, "result" = '{"why":"link-lost"}'::jsonb, "finishedAt" = $2::timestamptz
     WHERE "computerId" = $1 AND "status" = 'sent'`,
    computerId, now.toISOString(),
  )
}

export interface SenderConfig {
  db: CoworkerDb
  /** The worker's private command key (PKCS8, base64). Never given to the web app. */
  privateKey: string
  now?: () => number
  pollMs?: number
}

/** The worker side: sends one command to the person's computer and waits for its answer. */
export class CommandSender {
  private readonly now: () => number
  private readonly key: ReturnType<typeof createPrivateKey>
  constructor(private readonly cfg: SenderConfig) {
    this.now = cfg.now ?? Date.now
    this.key = createPrivateKey({ key: Buffer.from(cfg.privateKey, 'base64'), format: 'der', type: 'pkcs8' })
  }

  async send(ctx: Pick<ToolContext, 'orgId' | 'userId' | 'jobId' | 'actionId' | 'signal'> & { coworkerId?: string; computerId?: string }, kind: ComputerKind, what: string, args: unknown, hasEffect: boolean, ttlMs = 90_000): Promise<unknown> {
    const id = randomUUID()
    // For every tool alike, whatever helper runs there.
    if (kind === 'windows') mustBeOpen(args)
    await this.cfg.db.tx(async (q) => {
      const now = this.now()
      const c = await computerFor(q, ctx, kind, what, now)
      // The strip on the person's screen says who is working there.
      const by = kind === 'windows' ? { by: ctx.coworkerId ? (await namesFor(q, ctx.orgId))(ctx.coworkerId) : 'Forge' } : {}
      // The programs an admin allowed, signed with the command: one that was taken away is gone from the next command on.
      const programs = kind === 'windows' && what.startsWith('apps.') ? await programsOf(q, ctx.orgId) : []
      const expiresAt = new Date(now + ttlMs)
      const body = canonicalJson({ v: 1, id, computerId: c.id, actionId: ctx.actionId, jobId: ctx.jobId, what, args, hasEffect, expiresAt: expiresAt.getTime(), ...by, ...(programs.length > 0 ? { programs } : {}) })
      const signature = sign('sha256', Buffer.from(body), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64')
      await q(
        `INSERT INTO "CoworkerCommand" ("id","organizationId","userId","computerId","jobId","actionId","hasEffect","body","signature","createdAt","expiresAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7::boolean,$8,$9,$10::timestamptz,$11::timestamptz)`,
        id, ctx.orgId, ctx.userId, c.id, ctx.jobId, ctx.actionId, hasEffect, body, signature, new Date(now).toISOString(), expiresAt.toISOString(),
      )
    })
    for (;;) {
      const [row] = await this.cfg.db.tx((q) => q<{ status: string; result: unknown; expiresAt: Date }>(`SELECT "status","result","expiresAt" FROM "CoworkerCommand" WHERE "id" = $1`, id))
      const why = String((row?.result as { why?: unknown } | null)?.why ?? 'failed-on-computer').slice(0, 100)
      if (row?.status === 'done') return kind === 'windows' ? onlyOpen(what, row.result) : row.result
      if (row?.status === 'going') throw new StillGoing()
      if (row?.status === 'failed' || row?.status === 'cancelled') throw new NotDoneError(why)
      if (!row || row.status === 'unsure') throw new Error(why)
      if (ctx.signal.aborted || this.now() >= row.expiresAt.getTime()) await this.giveUp(id)
      else await new Promise((r) => setTimeout(r, this.cfg.pollMs ?? 250))
    }
  }

  /** Never handed over = surely not done. Handed over = nobody can say, if it had an effect. */
  private async giveUp(id: string): Promise<void> {
    await this.cfg.db.tx((q) =>
      q(
        `UPDATE "CoworkerCommand" SET "status" = CASE WHEN "status" = 'ready' THEN 'cancelled' WHEN "hasEffect" THEN 'unsure' ELSE 'failed' END, "result" = '{"why":"no-answer"}'::jsonb, "finishedAt" = $2::timestamptz
         WHERE "id" = $1 AND "status" IN ('ready','sent')`,
        id, new Date(this.now()).toISOString(),
      ),
    )
  }
}
