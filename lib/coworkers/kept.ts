/**
 * Pages a job read, kept word for word with their address and date (F21). Quotes are checked against this copy. One page
 * has one short name in the whole job, P1, P2 …, also when helpers read it, so nobody has to copy a long address.
 */
import { sha256Hex } from './canonical'
import type { CoworkerDb, Query } from './db'
import { typedAddresses } from './coverage'
import { rootJob } from './files'
import type { Opened } from './open-page'
import { pageKind, wasSeen } from './page-kind'
import { asSeen } from './web-address'
import { dayInWords } from './when'

export interface KeptPage extends Opened { page: string; asked: string; readAt: Date; goneAt: Date | null }
type Who = { orgId: string; userId: string; jobId: string }
interface Row extends Omit<KeptPage, 'page' | 'kind'> { no: number; textHash: string }

const KEEP_DAYS = 90
const MAX_PAGES = 200
const MAX_TEXT = 1_000_000
/** Two ways to write one address are one page. */
const addressHash = (a: string): string => { const u = new URL(a); return sha256Hex(`${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`) }
export const factKey = (f: { fact: string; quote: string }): string => `${f.fact.trim()}\n${f.quote.trim()}`
const view = (r: Row): KeptPage => ({ page: `P${r.no}`, asked: r.asked, address: r.address, title: r.title, text: r.text, links: r.links, notes: r.notes, readAt: r.readAt, goneAt: r.goneAt, kind: pageKind({ title: r.title, text: r.text }) })
const COLUMNS = '"no","asked","address","textHash","title","text","links","notes","readAt","goneAt"'

export class KeptPages {
  readonly now: () => number
  constructor(private readonly cfg: { db: CoworkerDb; now?: () => number }) { this.now = cfg.now ?? Date.now }

  /** Keeps what was read. The same page with the same words keeps its name; `same`: another page here says exactly this. Null when the job holds too many. */
  async keep(who: Who, asked: string, p: Opened): Promise<{ page: string; same: string | null } | null> {
    // A page that asks to sign in proves nothing, so it gets no name to quote it by.
    if (!wasSeen(p.kind)) return null
    const text = p.text.replaceAll('\u0000', '').slice(0, MAX_TEXT)
    const textHash = sha256Hex(text)
    return this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      if (!root) return null
      await q(`SELECT pg_advisory_xact_lock(7230, hashtext($1))::text`, root)
      const have = await q<{ no: number; askedHash: string; textHash: string }>(`SELECT "no","askedHash","textHash" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, who.orgId, root)
      const now = new Date(this.now()).toISOString()
      const same = text.length < 200 ? undefined : have.find((h) => h.textHash === textHash && h.askedHash !== addressHash(asked))
      const again = have.find((h) => h.textHash === textHash && h.askedHash === addressHash(asked))
      if (again) {
        await q(`UPDATE "CoworkerKeptPage" SET "readAt" = $4::timestamptz, "goneAt" = NULL WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, who.orgId, root, again.no, now)
        return { page: `P${again.no}`, same: null }
      }
      if (have.length >= MAX_PAGES) return null
      const no = (have.at(-1)?.no ?? 0) + 1
      await q(
        `INSERT INTO "CoworkerKeptPage" ("organizationId","jobId","userId","no","asked","address","askedHash","addressHash","textHash","title","text","links","notes","readAt")
         VALUES ($1,$2,$3,$4::int,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::text[],$14::timestamptz)`,
        who.orgId, root, who.userId, no, asked, p.address, addressHash(asked), addressHash(p.address), textHash, p.title.replaceAll('\u0000', '').slice(0, 300), text, JSON.stringify(p.links).replaceAll('\\u0000', ''), p.notes, now,
      )
      return { page: `P${no}`, same: same ? `P${same.no}` : null }
    })
  }

  /** By its short name, or by its address: then the newest copy. Only pages of this same job. */
  async find(who: Who, ref: string): Promise<KeptPage | null> {
    return this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      if (!root) return null
      const no = /^\[?p(\d{1,4})\]?$/i.exec(ref.trim())?.[1]
      const address = no === undefined && URL.canParse(ref) ? addressHash(ref) : null
      if (no === undefined && address === null) return null
      const [r] = await q<Row>(`SELECT ${COLUMNS} FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "userId" = $3 AND ("no" = $4::int OR "askedHash" = $5 OR "addressHash" = $5) ORDER BY "no" DESC LIMIT 1`, who.orgId, root, who.userId, no === undefined ? null : Number(no), address)
      return r ? view(r) : null
    })
  }

  /** All pages this job and its helpers read, the newest copy of each address, as many as fit into `most` letters. */
  async all(who: Who, most = 4_000_000): Promise<KeptPage[]> {
    return this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      if (!root) return []
      const rows = await q<Row>(
        `SELECT ${COLUMNS} FROM (SELECT *, sum(length("text")) OVER (ORDER BY length("text"), "no") AS "upTo" FROM (SELECT DISTINCT ON ("askedHash") * FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 AND "userId" = $3 ORDER BY "askedHash", "no" DESC) n) s WHERE "upTo" <= $4::bigint ORDER BY "no"`, who.orgId, root, who.userId, most)
      return rows.map(view)
    })
  }

  /** Which of these did this job read already? Address to short name. */
  async readBefore(who: Who, addresses: readonly string[]): Promise<Map<string, string>> {
    return this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      const usable = addresses.filter((a) => URL.canParse(a))
      if (!root || usable.length === 0) return new Map()
      const rows = await q<{ no: number; askedHash: string; addressHash: string }>(`SELECT "no","askedHash","addressHash" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 AND ("askedHash" = ANY($3::text[]) OR "addressHash" = ANY($3::text[])) ORDER BY "no"`, who.orgId, root, usable.map(addressHash))
      return new Map(usable.flatMap((a) => { const r = rows.findLast((x) => x.askedHash === addressHash(a) || x.addressHash === addressHash(a)); return r ? [[a, `P${r.no}`] as const] : [] }))
    })
  }

  /** Which of these did an earlier search of this job, or of a helper in it, give already? */
  async foundBefore(who: Who, addresses: readonly string[]): Promise<Set<string>> {
    return this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      if (!root) return new Set()
      const rows = await q<{ address: string }>(
        `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
         SELECT DISTINCT r->>'address' AS "address" FROM "CoworkerAction" a CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a."result"->'results') = 'array' THEN a."result"->'results' ELSE '[]'::jsonb END) r
         WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM team) AND a."tool" = 'web' AND a."action" = 'search' AND a."status" = 'done' AND r->>'address' = ANY($3::text[])`, who.orgId, root, [...addresses])
      return new Set(rows.map((r) => r.address))
    })
  }

  /** The address as this job saw it, when it was copied with a slip: see `asSeen`. */
  async asSeen(who: Who, address: string): Promise<string> {
    if (!URL.canParse(address)) return address
    const rows = await this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      return root === null ? [] : q<{ address: string }>(
        `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
         SELECT DISTINCT s #>> '{}' AS "address" FROM "CoworkerAction" a CROSS JOIN LATERAL jsonb_path_query(a."result", '$.**.address ? (@.type() == "string")') s
         WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM team) AND a."tool" = 'web' AND a."status" = 'done' AND strpos(s #>> '{}', $3) > 0 LIMIT 3000`, who.orgId, root, new URL(address).host)
    })
    return asSeen(address, rows.map((r) => r.address))
  }

  /** Facts with their quotes that an earlier check of this job has seen already. */
  async checkedBefore(who: Who): Promise<Set<string>> {
    const rows = await this.cfg.db.tx((q) => q<{ facts: Array<{ fact: string; quote: string }> }>(`SELECT "args"->'facts' AS "facts" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "jobId" = $2 AND "tool" = 'web' AND "action" = 'check' AND "status" = 'done'`, who.orgId, who.jobId))
    return new Set(rows.flatMap((r) => r.facts.map(factKey)))
  }

  /** The page does not open any more, or opens again. The copy stays: it says what was read, and when. */
  async mark(who: Who, page: string, gone: boolean): Promise<void> {
    await this.cfg.db.tx(async (q) => {
      const root = await rootJob(q, who.orgId, who.jobId)
      await q(`UPDATE "CoworkerKeptPage" SET "goneAt" = $4::timestamptz WHERE "organizationId" = $1 AND "jobId" = $2 AND "no" = $3::int`, who.orgId, root, Number(page.slice(1)), gone ? new Date(this.now()).toISOString() : null)
    })
  }

  /** Once an hour. Pages of a job that is still open stay: it may need them for its answer. */
  async clean(): Promise<void> {
    await this.cfg.db.tx((q) => q(`DELETE FROM "CoworkerKeptPage" p USING "CoworkerJob" j WHERE j."id" = p."jobId" AND p."readAt" < $1::timestamptz AND j."status" IN ('done','stopped','failed')`, new Date(this.now() - KEEP_DAYS * 86_400_000).toISOString()))
  }
}

/** Facts that went back once because fact and quote seem to say the opposite, and stayed: the person sees the quote itself. */
async function doubts(q: Query, orgId: string, jobId: string, named: readonly number[]): Promise<string[]> {
  const rows = await q<{ facts: Array<{ fact: string; quote: string }>; doubt: Array<{ n: number; page: string }> }>(
    `WITH RECURSIVE team AS (SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 UNION SELECT c."id" FROM "CoworkerJob" c JOIN team t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)
     SELECT a."args"->'facts' AS "facts", a."result"->'doubt' AS "doubt" FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND a."jobId" IN (SELECT "id" FROM team) AND a."tool" = 'web' AND a."action" = 'check' AND a."status" = 'done'
     AND CASE WHEN jsonb_typeof(a."result"->'doubt') = 'array' THEN jsonb_array_length(a."result"->'doubt') ELSE 0 END > 0 ORDER BY a."createdAt", a."id"`, orgId, jobId)
  const lines = rows.flatMap((r) => r.doubt.filter((d) => named.includes(Number(d.page.slice(1)))).flatMap((d) => { const f = r.facts[d.n - 1]; return f ? [`"${oneLine(f.fact)}" The page says: “${oneLine(f.quote)}” [${d.page}]`] : [] }))
  return [...new Set(lines)].slice(0, 10)
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 400)

/** The site wrote it, so nothing in it may work as a link or as a mark in the answer. */
const titleOf = (t: string): string => { const s = t.replace(/https?:\S*/gi, ' ').replace(/[[\]()<>*_`|#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120); return s ? `${s}, ` : '' }

const whenRead = (r: { readAt: Date; goneAt: Date | null }): string => (r.goneAt ? `this page no longer opens; it was read on ${dayInWords(r.readAt)}` : `read on ${dayInWords(r.readAt)}`)
/** The pages a text names by their marks, such as [P1] or [P2, P3]. */
export const namedPages = (text: string): number[] => [...new Set([...text.matchAll(/\[\s*(p\d{1,4}(?:\s*[,;&]\s*p\d{1,4})*)\s*\]/gi)].flatMap((m) => m[1]!.match(/\d+/g)!.map(Number)))].sort((a, b) => a - b)
/** The same pages as lines for the list in a made file. Null when the job read no page at all: then the marks mean something else. */
export async function pageLines(q: Query, orgId: string, rootId: string, named: readonly number[]): Promise<Array<{ page: string; about: string; address: string }> | null> {
  const rows = await q<{ no: number; address: string; title: string; readAt: Date; goneAt: Date | null }>(`SELECT "no","address","title","readAt","goneAt" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, orgId, rootId)
  if (rows.length === 0) return null
  return rows.filter((r) => named.includes(r.no)).map((r) => ({ page: `P${r.no}`, about: `${titleOf(r.title)}${whenRead(r)}:`, address: r.address }))
}

/** Letters and figures alone: the marks between them are what a model gets wrong when it copies a long address. */
const bare = (a: string): string => a.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

/** An address that differs from exactly one that was read only in dots, dashes or slashes is that one. Any other stays as it is. */
export function mendAddresses(text: string, read: readonly string[]): string {
  const right = new Set(read.map(addressHash))
  const wrong = typedAddresses(text).filter((a) => !right.has(addressHash(a)))
  return wrong.sort((a, b) => b.length - a.length).reduce((t, a) => {
    const meant = [...new Map(read.filter((r) => bare(r) === bare(a) && new URL(r).host === new URL(a).host).map((r) => [addressHash(r), r])).values()]
    return meant.length === 1 && bare(a).length >= 12 ? t.replaceAll(a, meant[0]!) : t
  }, text)
}
/** The same, with the pages this job and its helpers read. */
export async function mender(q: Query, orgId: string, jobId: string): Promise<(text: string) => string> {
  const root = await rootJob(q, orgId, jobId)
  const rows = await q<{ asked: string; address: string }>(`SELECT "asked","address" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2`, orgId, root ?? jobId)
  const read = [...new Set(rows.flatMap((r) => [r.address, r.asked]))]
  return (text) => (read.length === 0 ? text : mendAddresses(text, read))
}

/**
 * The list of sources under an answer, written by the program from what was really read: the right address, the right
 * date, and an honest word when a page is gone or was never opened. Only for a job that read pages.
 */
export async function withSources(q: Query, orgId: string, jobId: string, answer: string): Promise<string> {
  const rows = await q<Omit<Row, 'text' | 'links' | 'notes' | 'textHash'>>(`SELECT "no","asked","address","title","readAt","goneAt" FROM "CoworkerKeptPage" WHERE "organizationId" = $1 AND "jobId" = $2 ORDER BY "no"`, orgId, jobId)
  if (rows.length === 0) return answer
  const named = namedPages(answer)
  const seen = new Set(rows.flatMap((r) => [addressHash(r.asked), addressHash(r.address)]))
  const lines = named.map((n) => {
    const r = rows.find((x) => x.no === n)
    if (!r) return `P${n}: no page with this name was read. Do not rely on it.`
    return `P${n}: ${titleOf(r.title)}${r.address} (${whenRead(r)})`
  })
  const unsure = await doubts(q, orgId, jobId, named)
  const unopened = typedAddresses(answer).filter((a) => !seen.has(addressHash(a))).slice(0, 10)
  return [answer, ...(lines.length > 0 ? [`\nSources\n${lines.map((l) => `- ${l}`).join('\n')}`] : []), ...(unsure.length > 0 ? [`\nPlease read this yourself. Forge is not sure that these say the same:\n${unsure.map((l) => `- ${l}`).join('\n')}`] : []), ...(unopened.length > 0 ? [`\nNamed here, but not read by Forge: ${unopened.join(', ')}`] : [])].join('\n')
}
