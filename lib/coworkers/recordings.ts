/**
 * A long recording, such as a meeting (OB36), becomes a text file of the person: part by part on our own machine, so a
 * crash costs one part and not the whole. The sound is deleted as soon as it is written down, and after some hours in any
 * case. The text waits like an uploaded file until the person sends it with a message: nothing starts by itself.
 */
import { randomUUID } from 'node:crypto'

import type { CoworkerDb, Query } from './db'
import { cleanName, keepLoose } from './files'
import type { Person } from './passkeys'
import { hearPart, type SpeechPlace } from './speech'
import { spokenNames } from './voice-store'

export const MAX_RECORDING = 60 * 1024 * 1024
const PIECE = 8 * 1024 * 1024
const MOST_OPEN = 3
const SOUND_HOURS = 12
const ROW_HOURS = 24
const LEASE_MS = 12 * 60_000
const BUSY_MS = 20_000
/** The program may be restarted meanwhile: the waits get longer, up to ten minutes, and together make about half an hour. */
const MOST_TRIES = 8
const waitAfter = (tries: number): number => Math.min(BUSY_MS * 2 ** tries, 600_000)
/** A time in front of about every minute, so a sentence is not cut in two by one. */
const STAMP_EVERY = 60

export interface Recording { id: string; name: string; status: 'open' | 'done' | 'failed'; why: string | null; /** Seconds written down, of how many. `of` is 0 until it is known. */ doneTo: number; of: number; /** The text, ready to be sent with a message. */ fileId: string | null; at: Date }
export type RecordingResult = { ok: true; id: string } | { ok: false; why: 'empty' | 'too-big' | 'not-a-recording' | 'too-many-recordings' }

const isSound = (b: Buffer): boolean => {
  const at = (i: number, s: string): boolean => b.subarray(i, i + s.length).toString('latin1') === s
  return at(0, '\x1aE\xdf\xa3') || at(0, 'OggS') || at(0, 'fLaC') || at(0, 'ID3') || at(4, 'ftyp') || (at(0, 'RIFF') && at(8, 'WAVE')) || (b.length > 2 && b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && b[1] !== 0xff && b[1] !== 0xfe)
}
const ago = (now: Date, hours: number): string => new Date(now.getTime() - hours * 3_600_000).toISOString()

export async function addRecording(db: CoworkerDb, who: Person, name: string, bytes: Buffer, now = new Date()): Promise<RecordingResult> {
  if (bytes.length === 0) return { ok: false, why: 'empty' }
  if (bytes.length > MAX_RECORDING) return { ok: false, why: 'too-big' }
  if (!isSound(bytes)) return { ok: false, why: 'not-a-recording' }
  return db.tx(async (q): Promise<RecordingResult> => {
    await q(`SELECT pg_advisory_xact_lock(7206, hashtext($1))::text`, `${who.orgId}\nsound\n${who.userId}`)
    const [{ n = 0 } = {}] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM "CoworkerSound" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'open'`, who.orgId, who.userId)
    if (n >= MOST_OPEN) return { ok: false, why: 'too-many-recordings' }
    const id = randomUUID()
    const plain = cleanName(name.replace(/\.[a-z0-9]{2,4}$/i, ''), 'txt').replace(/\.txt$/, '')
    await q(`INSERT INTO "CoworkerSound" ("id","organizationId","userId","name","createdAt") VALUES ($1,$2,$3,$4,$5::timestamptz)`, id, who.orgId, who.userId, plain, now.toISOString())
    for (let i = 0; i * PIECE < bytes.length; i++) await q(`INSERT INTO "CoworkerSoundPiece" ("soundId","no","bytes") VALUES ($1,$2::int,$3)`, id, i, bytes.subarray(i * PIECE, (i + 1) * PIECE))
    return { ok: true, id }
  })
}

export function recordings(db: CoworkerDb, who: Person): Promise<Recording[]> {
  return db.tx((q) => q<Recording>(`SELECT "id","name","status","why","doneTo","of","fileId","createdAt" AS "at" FROM "CoworkerSound" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "createdAt" DESC, "id"`, who.orgId, who.userId))
}
/** Sound and all. A text that is ready already stays: it is a file of the person now. */
export const dropRecording = (db: CoworkerDb, who: Person, id: string): Promise<boolean> =>
  db.tx(async (q) => (await q(`DELETE FROM "CoworkerSound" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 RETURNING "id"`, who.orgId, who.userId, id)).length === 1)

export async function wipeRecordings(db: CoworkerDb, now = new Date()): Promise<void> {
  await db.tx(async (q) => {
    await q(`DELETE FROM "CoworkerSound" WHERE "createdAt" < $1::timestamptz`, ago(now, ROW_HOURS))
    const late = await q<{ id: string }>(`UPDATE "CoworkerSound" SET "status" = 'failed', "why" = 'took-too-long', "text" = '', "lease" = NULL WHERE "status" = 'open' AND "createdAt" < $1::timestamptz RETURNING "id"`, ago(now, SOUND_HOURS))
    await q(`DELETE FROM "CoworkerSoundPiece" WHERE "soundId" = ANY($1::text[])`, late.map((l) => l.id))
  })
}

interface Claimed { id: string; organizationId: string; userId: string; name: string; doneTo: number; text: string; tries: number }
const claim = (q: Query, lease: string, now: Date): Promise<Claimed[]> => q<Claimed>(
  `UPDATE "CoworkerSound" SET "lease" = $1, "leaseUntil" = $2::timestamptz WHERE "id" = (
     SELECT "id" FROM "CoworkerSound" WHERE "status" = 'open' AND ("leaseUntil" IS NULL OR "leaseUntil" <= $3::timestamptz) ORDER BY "leaseUntil" NULLS FIRST, "createdAt", "id" LIMIT 1 FOR UPDATE SKIP LOCKED)
   RETURNING "id","organizationId","userId","name","doneTo","text","tries"`, lease, new Date(now.getTime() + LEASE_MS).toISOString(), now.toISOString())

const clock = (s: number): string => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}`
/** Adds what was heard. A new line with its time about every minute. */
export function written(text: string, lines: ReadonlyArray<{ at: number; text: string }>): string {
  let out = text
  for (const l of lines) {
    const last = /\[(\d+):(\d\d):(\d\d)\][^\n]*$/.exec(out)
    const since = last ? l.at - (Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])) : Infinity
    out += since >= STAMP_EVERY ? `${out === '' ? '' : '\n'}[${clock(l.at)}] ${l.text}` : ` ${l.text}`
  }
  return out
}
const HEAD = (name: string): string => `What a program heard in the recording "${name.replace(/"/g, "'")}". It does not know who speaks. Names and figures can be wrong. The times are hours:minutes:seconds.\n\n`

/** Writes down the next part of one recording. True when there was something to do. */
export async function hearNext(db: CoworkerDb, place: SpeechPlace, clock_: () => number = Date.now, signal?: AbortSignal): Promise<boolean> {
  const lease = randomUUID()
  const [s] = await db.tx((q) => claim(q, lease, new Date(clock_())))
  if (!s) return false
  const pieces = await db.tx((q) => q<{ bytes: Buffer }>(`SELECT "bytes" FROM "CoworkerSoundPiece" WHERE "soundId" = $1 ORDER BY "no"`, s.id))
  const who = { orgId: s.organizationId, userId: s.userId }
  const r = await hearPart(place, Buffer.concat(pieces.map((p) => Buffer.from(p.bytes))), s.doneTo, await spokenNames(db, who), signal)
  const now = new Date(clock_())
  await db.tx(async (q) => {
    // Somebody else may have taken it over meanwhile, or the person deleted it: then this part does not count.
    const [mine] = await q(`SELECT 1 AS x FROM "CoworkerSound" WHERE "id" = $1 AND "lease" = $2 AND "status" = 'open' FOR UPDATE`, s.id, lease)
    if (!mine) return
    if (!r.ok) {
      const busy = r.why === 'speech-busy' || signal?.aborted === true
      const over = !busy && (s.tries + 1 >= MOST_TRIES || r.why === 'not-readable')
      await q(`UPDATE "CoworkerSound" SET "tries" = $2::int, "lease" = NULL, "leaseUntil" = $3::timestamptz, "status" = $4, "why" = $5, "text" = CASE WHEN $4 = 'failed' THEN '' ELSE "text" END WHERE "id" = $1`, s.id, s.tries + (busy ? 0 : 1), new Date(now.getTime() + (busy ? BUSY_MS : waitAfter(s.tries))).toISOString(), over ? 'failed' : 'open', over ? r.why : null)
      if (over) await q(`DELETE FROM "CoworkerSoundPiece" WHERE "soundId" = $1`, s.id)
      return
    }
    const text = written(s.text, r.lines)
    if (r.to < r.of - 0.5) return void (await q(`UPDATE "CoworkerSound" SET "text" = $2, "doneTo" = $3::float8, "of" = $4::float8, "tries" = 0, "lease" = NULL, "leaseUntil" = NULL WHERE "id" = $1`, s.id, text, r.to, r.of))
    const file = text === '' ? null : await keepLoose(q, who, `${s.name}.txt`, Buffer.from(HEAD(s.name) + text + '\n'), now)
    await q(`UPDATE "CoworkerSound" SET "text" = '', "doneTo" = $2::float8, "of" = $2::float8, "status" = $3, "why" = $4, "fileId" = $5, "lease" = NULL WHERE "id" = $1`, s.id, r.of, file ? 'done' : 'failed', file ? null : 'no-words', file?.id ?? null)
    await q(`DELETE FROM "CoworkerSoundPiece" WHERE "soundId" = $1`, s.id)
  })
  return true
}

/** The part of the worker that listens. It never holds up the jobs. */
export class Ear {
  private stopping = new AbortController()
  constructor(private readonly db: CoworkerDb, private readonly place: SpeechPlace | null, private readonly onError: (part: string, e: unknown) => void, /** False: nothing may run now. */ private readonly mayWork: () => Promise<boolean> = async () => true) {}
  stop(): void { this.stopping.abort() }
  async keepGoing(idleMs = 3000): Promise<void> {
    while (this.place && !this.stopping.signal.aborted) {
      const did = (await this.mayWork().catch(() => false)) && await hearNext(this.db, this.place, Date.now, this.stopping.signal).catch((e: unknown) => { this.onError('recordings', e); return false })
      if (!did) await new Promise((r) => setTimeout(r, idleMs))
    }
  }
}
