/**
 * Skills as plain files, one folder each, that a person can keep, send to a colleague or bring to another office; and
 * back in again. What comes in is somebody else's text: each one waits as a proposal, marked as from outside, until the
 * person has read and accepted it.
 */
import JSZip from 'jszip'

import type { CoworkerDb, Query } from './db'
import type { Person } from './passkeys'
import { appendRecord } from './record'
import { MAX_SKILL } from './sizes'
import { bodyOf, readSkillFile, writeSkillFile } from './skill-file'
import { Skills, skillsFor } from './skills'

export const PACK_LIMITS = { skills: 50, bytes: 10 * 1024 * 1024, text: 64 * 1024, entries: 1000 } as const
const ADMIN = `EXISTS (SELECT 1 FROM "User" u WHERE u."id" = $2 AND u."organizationId" = $1 AND u."isActive" AND u."role"::text IN ('ADMIN','SUPER_ADMIN'))`

/** null: none of these is theirs. Their own skills, and for an admin the firm's too, each with its files. */
export async function packSkills(db: CoworkerDb, who: Person, only: readonly string[] | null, now: Date): Promise<Buffer | null> {
  const { skills, files } = await db.tx(async (q) => {
    const skills = await q<{ id: string; name: string; useWhen: string | null; steps: string; says: string[] }>(
      `SELECT s."id", n."topic" AS "name", n."useWhen", n."text" AS "steps", s."says" FROM "CoworkerSkill" s JOIN "CoworkerNote" n ON n."id" = s."noteId" AND n."organizationId" = $1
       WHERE s."organizationId" = $1 AND ((s."scope" = 'me' AND s."userId" = $2) OR (s."scope" = 'firm' AND ${ADMIN})) AND ($3::text[] IS NULL OR s."id" = ANY($3::text[])) ORDER BY n."topic", s."id" LIMIT 500`, who.orgId, who.userId, only && [...only])
    const files = await q<{ skillId: string; name: string; bytes: Buffer }>(`SELECT "skillId","name","bytes" FROM "CoworkerSkillFile" WHERE "organizationId" = $1 AND "skillId" = ANY($2::text[]) ORDER BY "name","id"`, who.orgId, skills.map((s) => s.id))
    if (skills.length > 0) await appendRecord(q, { orgId: who.orgId, event: 'skills-taken-out', jobId: null, actorId: who.userId, summary: `${skills.length} skills` }, now)
    return { skills, files }
  })
  if (skills.length === 0) return null
  const zip = new JSZip()
  const used = new Set<string>()
  for (const s of skills) {
    const folder = folderFor(s.name, used)
    zip.file(`${folder}/SKILL.md`, writeSkillFile({ name: s.name, useWhen: s.useWhen ?? '', steps: s.steps, says: s.says }), { date: now })
    for (const f of files.filter((x) => x.skillId === s.id)) zip.file(`${folder}/files/${f.name.replace(/[\\/]+/g, '-')}`, Buffer.from(f.bytes), { date: now })
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

function folderFor(name: string, used: Set<string>): string {
  const plain = name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'skill'
  let folder = plain
  for (let n = 2; used.has(folder); n++) folder = `${plain}-${n}`
  used.add(folder)
  return folder
}

export type InState = 'waits-for-you' | 'have-it' | 'refused'
export interface BroughtIn { file: string; name: string; state: InState; why: 'empty' | 'no-when' | 'too-long' | 'holds-a-secret' | 'too-many-notes' | 'not-allowed' | null; /** Files next to it. They are added by hand once the skill is accepted. */ files: number }
export type PackFault = 'not-a-pack' | 'too-big' | 'too-many-skills' | 'nothing-in-it'

/** A pack, or single skill files. */
export async function bringIn(db: CoworkerDb, who: Person, given: ReadonlyArray<{ name: string; bytes: Buffer }>, now: Date): Promise<{ ok: true; skills: BroughtIn[] } | { ok: false; why: PackFault }> {
  if (given.reduce((n, g) => n + g.bytes.length, 0) > PACK_LIMITS.bytes) return { ok: false, why: 'too-big' }
  const texts: Array<{ file: string; text: string; files: number }> = []
  for (const g of given) {
    const zipped = g.bytes.length > 3 && g.bytes[0] === 0x50 && g.bytes[1] === 0x4b
    const got = zipped ? await opened(g.bytes) : g.bytes.length > PACK_LIMITS.text ? 'too-big' as const : [{ file: g.name, text: g.bytes.toString('utf8'), files: 0 }]
    if (typeof got === 'string') return { ok: false, why: got }
    texts.push(...got)
  }
  if (texts.length === 0) return { ok: false, why: 'nothing-in-it' }
  if (texts.length > PACK_LIMITS.skills) return { ok: false, why: 'too-many-skills' }
  return db.tx(async (q) => {
    const out: BroughtIn[] = []
    for (const t of texts) out.push({ file: t.file, files: t.files, ...(await propose(q, who, t.text, now)) })
    await appendRecord(q, { orgId: who.orgId, event: 'skills-brought-in', jobId: null, actorId: who.userId, summary: `${out.filter((o) => o.state === 'waits-for-you').length} of ${out.length} skills wait` }, now)
    return { ok: true, skills: out }
  })
}

async function propose(q: Query, who: Person, text: string, now: Date): Promise<Pick<BroughtIn, 'name' | 'state' | 'why'>> {
  const s = readSkillFile(text)
  const no = (why: BroughtIn['why']): Pick<BroughtIn, 'name' | 'state' | 'why'> => ({ name: s.name, state: 'refused', why })
  if (s.name === '' || s.steps === '') return no('empty')
  if (s.useWhen === '') return no('no-when')
  if (bodyOf(text).length > MAX_SKILL) return no('too-long')
  const same = (n: { name: string; steps: string }): boolean => n.name.toLowerCase() === s.name.toLowerCase() && n.steps.trim() === s.steps
  const waits = await q<{ name: string; steps: string }>(`SELECT "topic" AS "name", "text" AS "steps" FROM "CoworkerNote" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'skill' AND "scope" = 'me' AND "status" = 'proposed'`, who.orgId, who.userId)
  if ([...waits, ...(await skillsFor(q, who))].some(same)) return { name: s.name, state: 'have-it', why: null }
  const r = await new Skills({ db: { tx: (fn) => fn(q) }, now: () => now.getTime() }).own.suggest(who, { scope: 'me', projectId: null, topic: s.name, useWhen: s.useWhen, text: s.steps })
  if (!r.ok) return no(r.why === 'holds-a-secret' || r.why === 'too-many-notes' || r.why === 'not-allowed' ? r.why : 'empty')
  await q(`UPDATE "CoworkerNote" SET "fromOutside" = true, "says" = $3::text[], "why" = 'Brought in from a file' WHERE "organizationId" = $1 AND "id" = $2`, who.orgId, r.id, s.says)
  return { name: s.name, state: 'waits-for-you', why: null }
}

/** Only skill files are unpacked, and each only as far as a skill can be long: a small pack may hide a huge file. */
async function opened(bytes: Buffer): Promise<Array<{ file: string; text: string; files: number }> | PackFault> {
  const zip = await JSZip.loadAsync(bytes).catch(() => null)
  if (!zip) return 'not-a-pack'
  const all = Object.values(zip.files).filter((f) => !f.dir)
  if (all.length > PACK_LIMITS.entries) return 'too-big'
  const named = all.filter((f) => /(?:^|\/)skill\.md$/i.test(f.name))
  const skills = named.length > 0 ? named : all.filter((f) => /\.md$/i.test(f.name) && !/(?:^|\/)(?:readme|license|changelog)\.md$/i.test(f.name))
  if (skills.length > PACK_LIMITS.skills) return 'too-many-skills'
  const out: Array<{ file: string; text: string; files: number }> = []
  for (const f of skills) {
    const text = await start(f)
    if (text === null) return 'too-big'
    const folder = f.name.slice(0, f.name.lastIndexOf('/') + 1)
    out.push({ file: f.name.slice(0, 200), text, files: named.length > 0 && folder !== '' ? all.filter((x) => x !== f && x.name.startsWith(folder)).length : 0 })
  }
  return out
}

/** null: longer than a skill can be. It is let go at that point, however long it would have become. */
const start = (f: JSZip.JSZipObject): Promise<string | null> => new Promise((done) => {
  const parts: Buffer[] = []
  let size = 0
  const s = f.nodeStream('nodebuffer')
  s.on('data', (b: Buffer) => {
    size += b.length
    if (size > PACK_LIMITS.text) { s.pause(); done(null) } else parts.push(b)
  })
  // A broken entry reads as empty and is listed as refused.
  s.on('error', () => done(''))
  s.on('end', () => done(Buffer.concat(parts).toString('utf8')))
})
