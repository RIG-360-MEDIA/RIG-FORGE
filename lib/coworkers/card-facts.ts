/**
 * What a person should know before a yes, worked out by the program and never by a model: is this someone new, where did
 * the address come from, does it look like another one, and did they ask for this at all. It only adds lines to the card.
 */
import type { Query } from './db'
import { hostOf } from './desk-view'
import type { FileView } from './files'
import { holdsSecret } from './notes'
import type { Person } from './passkeys'
import type { Fit } from './second-look'
import { isRecord, shortName } from './words'

export type CameFrom = 'person' | 'colleague' | 'contacts' | 'memory' | 'mail' | 'page' | 'file' | 'other' | 'nobody'
export interface Recipient {
  address: string
  /** Nothing went there for this person before. */
  isNew: boolean
  from: CameFrom
  /** The page or file it stood in. */
  fromWhat: string | null
  /** A known address or mail service it looks like, with one letter off. */
  like: string | null
}
export interface CardFacts {
  to: Recipient[]
  /** `no`: the person's own words hold nothing of this. */
  asked: Fit | null
  /** What was read just before it came up, when that came from outside. */
  after: string | null
  /** The text looks like it holds a password, code, card or id number. */
  secret: boolean
  files: FileView[]
}
interface CardRow { id: string; jobId: string; rootId: string; risk: string; tool: string; args: unknown; fit?: Fit | null; createdAt: Date; jobUserId: string }

const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[^\s@<>"]{2,}$/
/** Big mail services: the ones whose names are most often faked by one letter. */
const SERVICES = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.in', 'rediffmail.com', 'icloud.com', 'protonmail.com', 'zoho.com']

/** Every text in the details that is an address from its first to its last letter. */
export function addressesIn(args: unknown): string[] {
  const out = new Set<string>()
  const look = (v: unknown): void => {
    if (typeof v === 'string') { const t = v.trim(); if (EMAIL.test(t)) out.add(t.toLowerCase()) }
    else if (Array.isArray(v)) v.forEach(look)
    else if (isRecord(v)) Object.values(v).forEach(look)
  }
  look(args)
  return [...out].slice(0, 50)
}

/** True when one letter was added, left out, changed, or swapped with the next. */
export function oneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const rest = (s: string, from: number): string => s.slice(from)
  return rest(a, i + 1) === rest(b, i + 1) || rest(a, i + 1) === rest(b, i) || rest(a, i) === rest(b, i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, i + 2) === rest(b, i + 2))
}

const siteOf = (address: string): string => address.split('@')[1] ?? ''
export const OTHER_LETTERS = 'letters from another alphabet'

/**
 * The address or mail service it could be mistaken for. `sure`: written to before, or a colleague. `typed`: what the person
 * wrote in this job; people mistype too, so that alone does not make a site right. Very short names do not count.
 */
export function looksLike(address: string, sure: readonly string[], typed: readonly string[] = []): string | null {
  if (/[^\x20-\x7E]|[@.]xn--/i.test(address)) return OTHER_LETTERS
  if (sure.includes(address)) return null
  const [name = '', site = ''] = address.split('@')
  const right = [...new Set([...SERVICES, ...sure.map(siteOf)])]
  const near = right.includes(site) ? undefined : [...right, ...typed.filter((t) => t !== address).map(siteOf)].find((s) => s.length >= 7 && oneOff(site, s))
  if (near) return near
  return [...sure, ...(typed.includes(address) ? [] : typed)].find((k) => siteOf(k) === site && name.length >= 5 && oneOff(name, k.split('@')[0]!)) ?? null
}

/** Where an address stood never changes, and looking through long results is slow: once is enough. */
const seen = new Map<string, { from: CameFrom; what: string | null } | null>()
const REMEMBER = 1000

const TEAM = `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`
const FROM_TOOL: Record<string, CameFrom> = { contacts: 'contacts', people: 'colleague', mail: 'mail', web: 'page', page: 'page', forms: 'page', files: 'file', docs: 'file', pdf: 'file', drive: 'file', onedrive: 'file', autodesk: 'file', pc: 'file', pictures: 'file', memory: 'memory', knowledge: 'memory' }

/** What a step read, in a few words: the site, the file, or an email. */
function nameOfStep(s: { tool: string; args: unknown; cover: unknown }): string | null {
  const args = isRecord(s.args) ? s.args : {}
  const opened = isRecord(s.cover) && Array.isArray(s.cover.opened) ? (s.cover.opened as unknown[]).filter(isRecord)[0] : undefined
  return hostOf(args.address ?? args.url) || (typeof opened?.name === 'string' ? hostOf(opened.name) || opened.name : null) || (s.tool === 'mail' ? 'an email' : null)
}

async function stoodIn(q: Query, orgId: string, card: CardRow, address: string): Promise<{ from: CameFrom; what: string | null } | null> {
  const key = `${orgId}\n${card.id}\n${address}`
  if (seen.has(key)) return seen.get(key)!
  const [s] = await q<{ tool: string; args: unknown; cover: unknown }>(
    `${TEAM} SELECT "tool","args","cover" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) AND "status" = 'done' AND "createdAt" <= $4::timestamptz AND NOT "tool" IN ('plan','team','person','results')
       AND strpos(lower("result"::text), $3) > 0 ORDER BY ("tool" = 'contacts') DESC, "createdAt", "id" LIMIT 1`, orgId, card.rootId, address, card.createdAt.toISOString())
  const found = s ? { from: FROM_TOOL[s.tool] ?? 'other', what: nameOfStep(s) } : null
  if (seen.size >= REMEMBER) seen.clear()
  seen.set(key, found)
  return found
}

/** Everything the person typed themselves in this job, and everyone they or their firm already know. */
async function knownTo(q: Query, orgId: string, card: CardRow): Promise<{ typed: string; colleagues: string[]; before: string[]; memory: string }> {
  const [job] = await q<{ goal: string; remembered: string | null }>(`SELECT "goal","remembered" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2`, orgId, card.rootId)
  const said = await q<{ t: string }>(
    `${TEAM} SELECT "text" AS t FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "role" = 'person'
     UNION ALL SELECT COALESCE("words",'') || ' ' || CASE WHEN "tool" = 'person' THEN COALESCE("result"->>'words','') || ' ' || COALESCE((SELECT string_agg(x->>'answer', ' ') FROM jsonb_array_elements(CASE WHEN jsonb_typeof("result"->'answers') = 'array' THEN "result"->'answers' ELSE '[]'::jsonb END) x), '') ELSE '' END
     FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) AND ("words" IS NOT NULL OR ("tool" = 'person' AND "status" = 'done'))`, orgId, card.rootId)
  const colleagues = await q<{ e: string | null }>(`SELECT lower(to_jsonb(u)->>'email') AS e FROM "User" u WHERE u."organizationId" = $1 AND u."isActive" LIMIT 2000`, orgId)
  const before = await q<{ e: string }>(
    `SELECT DISTINCT lower(m[1]) AS e FROM (SELECT a."args"::text AS t FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       WHERE a."organizationId" = $1 AND j."userId" = $2 AND a."risk" = 'S' AND a."status" = 'done' ORDER BY a."finishedAt" DESC LIMIT 1000) s, regexp_matches(s.t, '"([^"@[:space:]]+@[^"[:space:]]+)"', 'g') m LIMIT 5000`, orgId, card.jobUserId)
  return { typed: [job?.goal ?? '', ...said.map((s) => s.t)].join('\n').toLowerCase(), colleagues: colleagues.flatMap((c) => (c.e ? [c.e] : [])), before: before.map((b) => b.e), memory: (job?.remembered ?? '').toLowerCase() }
}

/** The address as a whole word: `a@x.in` does not stand in `laa@x.in`. */
const standsIn = (text: string, address: string): boolean => {
  for (let at = text.indexOf(address); at >= 0; at = text.indexOf(address, at + 1)) if (!/[\w.+-]/.test(text[at - 1] ?? ' ') && !/[\w-]/.test(text[at + address.length] ?? ' ')) return true
  return false
}

async function recipients(q: Query, orgId: string, card: CardRow): Promise<Recipient[]> {
  const addresses = card.risk === 'S' ? addressesIn(card.args) : []
  if (addresses.length === 0) return []
  const k = await knownTo(q, orgId, card)
  const typed = (k.typed.match(/[^\s@<>"',;:()]{1,64}@[^\s@<>"',;:()]+\.[a-z]{2,}/g) ?? []).slice(0, 200)
  const sure = [...new Set([...k.colleagues, ...k.before])]
  const out: Recipient[] = []
  for (const address of addresses) {
    const own = standsIn(k.typed, address) ? 'person' : k.colleagues.includes(address) ? 'colleague' : null
    const found = own ? null : await stoodIn(q, orgId, card, address)
    const from = own ?? found?.from ?? (standsIn(k.memory, address) ? 'memory' : 'nobody')
    out.push({ address, isNew: !sure.includes(address), from, fromWhat: found?.what ?? null, like: looksLike(address, sure, typed) })
  }
  return out
}

/** The last thing from outside that was read before this came up. */
async function readBefore(q: Query, orgId: string, card: CardRow): Promise<string | null> {
  const [s] = await q<{ tool: string; args: unknown; cover: unknown }>(
    `${TEAM} SELECT "tool","args","cover" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" IN (SELECT "id" FROM team) AND "status" = 'done' AND "outside" AND "createdAt" <= $3::timestamptz AND NOT "tool" IN ('plan','team','person','results') ORDER BY "createdAt" DESC, "id" DESC LIMIT 1`,
    orgId, card.rootId, card.createdAt.toISOString())
  return s ? nameOfStep(s) ?? 'text from outside' : null
}

const named = (v: unknown, name: string): boolean => (typeof v === 'string' ? v === name : Array.isArray(v) ? v.some((x) => named(x, name)) : isRecord(v) && Object.values(v).some((x) => named(x, name)))

export async function factsFor(q: Query, who: Person, card: CardRow, files: readonly FileView[]): Promise<CardFacts> {
  return {
    to: await recipients(q, who.orgId, card), asked: card.fit ?? null, after: card.fit === 'no' ? await readBefore(q, who.orgId, card) : null,
    secret: ['S', 'C'].includes(card.risk) && holdsSecret(JSON.stringify(card.args)),
    files: files.filter((f) => named(card.args, f.id) || (f.no !== null && named(card.args, shortName(f)))),
  }
}
