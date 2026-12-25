/**
 * The device check behind a serious yes: fingerprint, face or PIN on the person's own device (WebAuthn). A
 * coworker, a web page or a stolen login cannot produce it. Adding a device is as sensitive as a yes: the first
 * needs proof of a fresh sign-in, and each later one needs an existing device.
 */
import { randomUUID } from 'node:crypto'

import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server'

import type { VerifyAssertion } from './approvals'
import type { CoworkerDb, Query } from './db'
import { appendRecord } from './record'

export interface Person { orgId: string; userId: string }

export interface PasskeyConfig {
  db: CoworkerDb
  /** Forge's host name, e.g. "forge.example". */
  siteId: string
  /** The exact addresses Forge's own pages are served from. */
  origins: readonly string[]
  /** True only if this person proved who they are within the last few minutes. Owned by Forge's login. */
  signedInRecently: (who: Person) => Promise<boolean>
  now?: () => number
}

export type PasskeyFailure = 'sign-in-again' | 'existing-device-needed' | 'too-many' | 'check-failed' | 'last-one'
export type PasskeyResult = { ok: true; id: string } | { ok: false; why: PasskeyFailure }
/** Proof with a device the person already has. */
export interface DeviceProof { setupId: string; assertion: unknown }

const SETUP_TTL_MS = 5 * 60_000
const MAX_DEVICES = 10
const MAX_NAME = 60

interface KeyRow { id: string; publicKey: Buffer; counter: bigint; name: string; createdAt: Date; lastUsedAt: Date | null }

export class Passkeys {
  private readonly now: () => number

  constructor(private readonly cfg: PasskeyConfig) {
    this.now = cfg.now ?? Date.now
    for (const o of cfg.origins) {
      const u = new URL(o)
      const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost')
      if (u.origin !== o || (u.protocol !== 'https:' && !local)) throw new Error(`bad Forge address: ${o}`)
      if (u.hostname !== cfg.siteId && !u.hostname.endsWith(`.${cfg.siteId}`)) throw new Error(`address is not on ${cfg.siteId}: ${o}`)
    }
  }

  /** What the browser needs to ask for the device check, for a challenge made by `Approvals.beginStepUp`. */
  async ask(who: Person, challenge: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const keys = await this.cfg.db.tx((q) => live(q, who))
    return generateAuthenticationOptions({ rpID: this.cfg.siteId, challenge: bytes(challenge), allowCredentials: keys.map((k) => ({ id: k.id })), userVerification: 'required', timeout: 60_000 })
  }

  /** Plugs into `Approvals`. Never throws for a wrong answer. */
  readonly verify: VerifyAssertion = async (who, challenge, assertion) => {
    const answer = asAnswer(assertion)
    if (!answer) return false
    return this.cfg.db.tx(async (q) => {
      // Locked, so the same device answer used twice at once is counted in order.
      const [key] = await q<KeyRow>(
        `SELECT * FROM "CoworkerPasskey" WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "removedAt" IS NULL FOR UPDATE`,
        answer.id, who.orgId, who.userId,
      )
      if (!key) return false
      let out: Awaited<ReturnType<typeof verifyAuthenticationResponse>>
      try {
        out = await verifyAuthenticationResponse({
          response: answer, expectedChallenge: bytesToText(challenge), expectedOrigin: [...this.cfg.origins], expectedRPID: this.cfg.siteId,
          credential: { id: key.id, publicKey: new Uint8Array(key.publicKey), counter: Number(key.counter) }, requireUserVerification: true,
        })
      } catch {
        // The library throws for wrong site, wrong challenge, no PIN or a copied device. All mean "no".
        return false
      }
      if (!out.verified) return false
      await q(
        `UPDATE "CoworkerPasskey" SET "counter" = $2::bigint, "lastUsedAt" = $3::timestamptz WHERE "id" = $1`,
        key.id, out.authenticationInfo.newCounter, new Date(this.now()).toISOString(),
      )
      return true
    })
  }

  async beginAdd(who: Person, userName: string): Promise<{ setupId: string; options: PublicKeyCredentialCreationOptionsJSON; existing: PublicKeyCredentialRequestOptionsJSON | null }> {
    const keys = await this.cfg.db.tx((q) => live(q, who))
    const options = await generateRegistrationOptions({
      rpName: 'RIG Forge', rpID: this.cfg.siteId, userName, attestationType: 'none', excludeCredentials: keys.map((k) => ({ id: k.id })),
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' }, timeout: 60_000,
    })
    const setupId = randomUUID()
    await this.cfg.db.tx((q) =>
      q(
        `INSERT INTO "CoworkerPasskeySetup" ("id","organizationId","userId","kind","challenge","expiresAt") VALUES ($1,$2,$3,'add',$4,$5::timestamptz)`,
        setupId, who.orgId, who.userId, options.challenge, new Date(this.now() + SETUP_TTL_MS).toISOString(),
      ),
    )
    return { setupId, options, existing: keys.length > 0 ? await this.ask(who, setupId) : null }
  }

  /** `proof` signs the setup's own number, so it is good for adding this one device and nothing else. */
  async finishAdd(who: Person, setupId: string, name: string, answer: unknown, proof?: unknown): Promise<PasskeyResult> {
    const setup = await this.useSetup(who, setupId, 'add')
    if (!setup) return { ok: false, why: 'check-failed' }
    if (!(await this.cfg.signedInRecently(who))) return { ok: false, why: 'sign-in-again' }
    const had = await this.cfg.db.tx((q) => live(q, who))
    if (had.length > 0 && !(await this.verify(who, setupId, proof))) return { ok: false, why: 'existing-device-needed' }
    let made: Awaited<ReturnType<typeof verifyRegistrationResponse>>
    try {
      made = await verifyRegistrationResponse({
        response: answer as RegistrationResponseJSON, expectedChallenge: setup, expectedOrigin: [...this.cfg.origins], expectedRPID: this.cfg.siteId, requireUserVerification: true,
      })
    } catch {
      return { ok: false, why: 'check-failed' }
    }
    if (!made.verified) return { ok: false, why: 'check-failed' }
    const { credential } = made.registrationInfo
    return this.cfg.db.tx(async (q): Promise<PasskeyResult> => {
      await lockPerson(q, who)
      const now = new Date(this.now())
      const keys = await live(q, who)
      // Another device may have been added since: this one was not proved against it.
      if (keys.length !== had.length) return { ok: false, why: 'existing-device-needed' }
      if (keys.length >= MAX_DEVICES) return { ok: false, why: 'too-many' }
      const added = await q(
        `INSERT INTO "CoworkerPasskey" ("id","organizationId","userId","name","publicKey","counter","createdAt") VALUES ($1,$2,$3,$4,decode($5,'base64'),$6::bigint,$7::timestamptz)
         ON CONFLICT ("id") DO NOTHING RETURNING "id"`,
        credential.id, who.orgId, who.userId, name.trim().slice(0, MAX_NAME) || 'My device', Buffer.from(credential.publicKey).toString('base64'), credential.counter, now.toISOString(),
      )
      if (added.length === 0) return { ok: false, why: 'check-failed' }
      await appendRecord(q, { orgId: who.orgId, event: 'device-added', actorId: who.userId, summary: 'a device for saying yes was added' }, now)
      return { ok: true, id: credential.id }
    })
  }

  async beginRemove(who: Person): Promise<{ setupId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
    const setupId = randomUUID()
    await this.cfg.db.tx((q) =>
      q(
        `INSERT INTO "CoworkerPasskeySetup" ("id","organizationId","userId","kind","challenge","expiresAt") VALUES ($1,$2,$3,'remove',$1,$4::timestamptz)`,
        setupId, who.orgId, who.userId, new Date(this.now() + SETUP_TTL_MS).toISOString(),
      ),
    )
    return { setupId, options: await this.ask(who, setupId) }
  }

  /**
   * Needs a device too, or a stolen login could remove all of them and then add its own. The last one cannot be
   * removed here; a person who lost it is helped by their admin (`removeAll`).
   */
  async remove(who: Person, id: string, proof: DeviceProof): Promise<PasskeyResult> {
    if (!(await this.useSetup(who, proof.setupId, 'remove')) || !(await this.verify(who, proof.setupId, proof.assertion))) return { ok: false, why: 'check-failed' }
    return this.cfg.db.tx(async (q): Promise<PasskeyResult> => {
      await lockPerson(q, who)
      const now = new Date(this.now())
      if ((await live(q, who)).length <= 1) return { ok: false, why: 'last-one' }
      const gone = await q(
        `UPDATE "CoworkerPasskey" SET "removedAt" = $4::timestamptz WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "removedAt" IS NULL RETURNING "id"`,
        id, who.orgId, who.userId, now.toISOString(),
      )
      if (gone.length === 0) return { ok: false, why: 'check-failed' }
      await appendRecord(q, { orgId: who.orgId, event: 'device-removed', actorId: who.userId, summary: 'a device for saying yes was removed' }, now)
      return { ok: true, id }
    })
  }

  /** For a lost or stolen device. The caller must have checked that `adminId` is an admin of this firm. */
  async removeAll(who: Person, adminId: string): Promise<number> {
    if (adminId === who.userId) throw new Error('an admin cannot reset their own devices')
    return this.cfg.db.tx(async (q) => {
      await lockPerson(q, who)
      const now = new Date(this.now())
      const gone = await q(`UPDATE "CoworkerPasskey" SET "removedAt" = $3::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL RETURNING "id"`, who.orgId, who.userId, now.toISOString())
      await appendRecord(q, { orgId: who.orgId, event: 'devices-reset', actorId: adminId, summary: `all devices of ${who.userId} were removed by an admin` }, now)
      return gone.length
    })
  }

  async list(who: Person): Promise<Array<{ id: string; name: string; createdAt: Date; lastUsedAt: Date | null }>> {
    return (await this.cfg.db.tx((q) => live(q, who))).map(({ id, name, createdAt, lastUsedAt }) => ({ id, name, createdAt, lastUsedAt }))
  }

  private async useSetup(who: Person, id: string, kind: 'add' | 'remove'): Promise<string | null> {
    const [row] = await this.cfg.db.tx((q) =>
      q<{ challenge: string }>(
        `UPDATE "CoworkerPasskeySetup" SET "usedAt" = $4::timestamptz WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "usedAt" IS NULL AND "expiresAt" > $4::timestamptz AND "kind" = $5 RETURNING "challenge"`,
        id, who.orgId, who.userId, new Date(this.now()).toISOString(), kind,
      ),
    )
    return row?.challenge ?? null
  }
}

/** Our challenges are plain text; the browser signs their bytes and reports them in base64url. */
const bytes = (challenge: string) => new Uint8Array(new TextEncoder().encode(challenge))
const bytesToText = (challenge: string): string => Buffer.from(challenge, 'utf8').toString('base64url')

function asAnswer(v: unknown): AuthenticationResponseJSON | null {
  if (!v || typeof v !== 'object') return null
  const a = v as Partial<AuthenticationResponseJSON>
  return typeof a.id === 'string' && a.id.length > 0 && a.id.length < 2000 && a.response && typeof a.response === 'object' ? (a as AuthenticationResponseJSON) : null
}

const live = (q: Query, who: Person): Promise<KeyRow[]> =>
  q<KeyRow>(`SELECT * FROM "CoworkerPasskey" WHERE "organizationId" = $1 AND "userId" = $2 AND "removedAt" IS NULL ORDER BY "createdAt"`, who.orgId, who.userId)

async function lockPerson(q: Query, who: Person): Promise<void> {
  await q(`SELECT pg_advisory_xact_lock(7204, hashtext($1))::text`, `${who.orgId}\n${who.userId}`)
}
