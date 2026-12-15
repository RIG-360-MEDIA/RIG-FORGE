/**
 * Edition lineage tooling for S2.02 (plan P2 ST2.02.00-03; RC-D2, MC-08,
 * gaps B6, B7). Pure; the commands in scripts/registry-review/ read the
 * registry read-only and write files. Nothing here writes the database: the
 * correction SQL is generated for the owner's apply (OWN-08), with its revert.
 *
 *   lineageLinks / drawLineageRand   the untouched random sample (LINEAGE-RAND,
 *                                    and the sealed LINEAGE-RAND-R reserve)
 *   supersessionPhrases               "in supersession of", "अधिक्रमण", "संशोधन" ...
 *   mergePack                         one review row per document, conflicts flagged
 *   checkLineage                      no cycle, no overlap, no superseded orphan
 *   emitCorrectionsSql                explicit-id, version-guarded SQL + revert
 */
import { createHash } from 'node:crypto'

export interface LineageRow {
  id: string
  fileName: string
  familyId: string | null
  workId: string | null
  status: string
  supersedesId: string | null
  amendsId: string | null
  effectiveFrom: string | null
  validFrom: string | null
  validTo: string | null
  reviewStatus: string
  reviewNote: string | null
  instrumentKind: string | null
  version: number
  reviewedBy?: string | null
  reviewedAt?: string | null
}

export interface LineageLink { id: string; type: 'status' | 'supersedes' | 'amends'; docId: string; target: string | null; familyId: string }

/** Every lineage link of families with two or more editions: each document's in-force status and its supersedes / amends links. */
export function lineageLinks(rows: LineageRow[]): LineageLink[] {
  const byFamily = new Map<string, LineageRow[]>()
  for (const r of rows) if (r.familyId) byFamily.set(r.familyId, [...(byFamily.get(r.familyId) ?? []), r])
  const out: LineageLink[] = []
  for (const [familyId, members] of [...byFamily].sort(([a], [b]) => a.localeCompare(b))) {
    if (new Set(members.map((m) => m.id)).size < 2) continue
    for (const m of [...members].sort((a, b) => a.id.localeCompare(b.id))) {
      out.push({ id: `status:${m.id}`, type: 'status', docId: m.id, target: null, familyId })
      if (m.supersedesId) out.push({ id: `supersedes:${m.id}:${m.supersedesId}`, type: 'supersedes', docId: m.id, target: m.supersedesId, familyId })
      if (m.amendsId) out.push({ id: `amends:${m.id}:${m.amendsId}`, type: 'amends', docId: m.id, target: m.amendsId, familyId })
    }
  }
  return out
}

/** mulberry32 seeded from sha256(seed): the same seed gives the same draw on any machine. */
function rng(seed: string): () => number {
  let a = createHash('sha256').update(seed).digest().readUInt32BE(0)
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface LineageDraw { main: LineageLink[]; reserve: LineageLink[]; eligible: number; excludedFamilies: string[] }

/**
 * LINEAGE-RAND (ST2.02.00): up to `n` links drawn at random from families no
 * gold item touches, and a disjoint reserve of up to `n` (LINEAGE-RAND-R),
 * drawn at the same time. `goldDocIds`: every registry id any gold or tranche
 * item touches; their families are excluded whole.
 */
export function drawLineageRand(rows: LineageRow[], goldDocIds: Set<string>, seed: string, n = 150): LineageDraw {
  const touched = new Set(rows.filter((r) => goldDocIds.has(r.id) && r.familyId).map((r) => r.familyId!))
  const eligible = lineageLinks(rows).filter((l) => !touched.has(l.familyId))
  const shuffled = [...eligible]
  const next = rng(seed)
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!]
  }
  return { main: shuffled.slice(0, n), reserve: shuffled.slice(n, 2 * n), eligible: eligible.length, excludedFamilies: [...touched].sort() }
}

const PHRASES: Array<[RegExp, 'supersedes' | 'amends' | 'draft']> = [
  [/in\s+supersession\s+of[^.;\n]{0,80}/gi, 'supersedes'],
  [/supersed(?:es|ing|ed\s+by)[^.;\n]{0,80}/gi, 'supersedes'],
  [/[^।;\n.]{0,40}अधिक्रमण[^।;\n]{0,40}/gu, 'supersedes'],
  [/amend(?:ed|ment)\s+(?:by|of|to)[^.;\n]{0,80}/gi, 'amends'],
  [/संशोधन[^।;\n]{0,40}/gu, 'amends'],
  [/प्रारूप[^।;\n]{0,40}/gu, 'draft'],
]

/** Supersession, amendment and draft phrases in a page, with their quote, in text order. */
export function supersessionPhrases(text: string): Array<{ kind: string; quote: string; at: number }> {
  const hits: Array<{ kind: string; quote: string; at: number; end: number }> = []
  for (const [rx, kind] of PHRASES) {
    for (const m of text.matchAll(rx)) {
      const quote = m[0].trim()
      const at = m.index! + m[0].indexOf(quote)
      if (!hits.some((h) => at < h.end && h.at < at + quote.length)) hits.push({ kind, quote, at, end: at + quote.length })
    }
  }
  return hits.sort((a, b) => a.at - b.at).map(({ kind, quote, at }) => ({ kind, quote, at }))
}

export interface PackProposal { docId: string; source: string; proposedStatus: string | null; proposedSuccessor: string | null; evidence: string }

export interface PackRow {
  docId: string; fileName: string; familyId: string | null; workId: string | null; currentStatus: string
  proposedStatus: string | null; proposedSuccessor: string | null; sources: string; evidence: string; conflict: string; needsReading: boolean
  /** Filled by the reviewer: accept | edit | reject | unknown, the edited values, name and date. */
  decision: string; status: string; successor: string; validFrom: string; validTo: string; reviewer: string; reviewedAt: string; note: string
}

const rank = (source: string) => (source.startsWith('sandbox') ? 0 : source.startsWith('older') ? 1 : source === 'text' ? 2 : 3)

/** One row per document from every proposal source; the first source by rank decides the proposal, disagreements are listed. */
export function mergePack(proposals: PackProposal[], current: Map<string, LineageRow>): PackRow[] {
  const byDoc = new Map<string, PackProposal[]>()
  for (const p of proposals) byDoc.set(p.docId, [...(byDoc.get(p.docId) ?? []), p])
  const out: PackRow[] = []
  for (const docId of [...byDoc.keys()].sort()) {
    const ps = [...byDoc.get(docId)!].sort((a, b) => rank(a.source) - rank(b.source))
    const row = current.get(docId)
    const conflicts: string[] = []
    const statuses = [...new Set(ps.map((p) => p.proposedStatus).filter((s): s is string => !!s))]
    if (statuses.length > 1) conflicts.push(`status: ${statuses.map((s) => `${s} (${ps.find((p) => p.proposedStatus === s)!.source})`).join(' vs ')}`)
    const successors = [...new Set(ps.map((p) => p.proposedSuccessor).filter((s): s is string => !!s))]
    if (successors.length > 1) conflicts.push(`successor: ${successors.join(' vs ')}`)
    const evidence = ps.map((p) => p.evidence.trim()).filter(Boolean).map((e, i) => `${ps.filter((p) => p.evidence.trim())[i]!.source}: ${e}`).join(' | ')
    out.push({
      docId, fileName: row?.fileName ?? '', familyId: row?.familyId ?? null, workId: row?.workId ?? null, currentStatus: row?.status ?? '(not in registry)',
      proposedStatus: ps.find((p) => p.proposedStatus)?.proposedStatus ?? null, proposedSuccessor: ps.find((p) => p.proposedSuccessor)?.proposedSuccessor ?? null,
      sources: [...new Set(ps.map((p) => p.source))].join(', '), evidence, conflict: conflicts.join('; '), needsReading: !evidence,
      decision: '', status: '', successor: '', validFrom: '', validTo: '', reviewer: '', reviewedAt: '', note: '',
    })
  }
  return out
}

/** Consistency errors (ST2.02.02 TEST): supersession cycles, overlapping in-force ranges in a work, a superseded edition with no successor and no note. */
export function checkLineage(rows: LineageRow[]): string[] {
  const errors: string[] = []
  const byId = new Map(rows.map((r) => [r.id, r]))
  const reported = new Set<string>()
  for (const start of rows) {
    const seen: string[] = []
    let cur: LineageRow | undefined = start
    while (cur?.supersedesId) {
      if (seen.includes(cur.id)) {
        const loop = [...seen.slice(seen.indexOf(cur.id))].sort().join(' -> ')
        if (!reported.has(loop)) { reported.add(loop); errors.push(`supersession cycle: ${loop}`) }
        break
      }
      seen.push(cur.id)
      cur = byId.get(cur.supersedesId)
    }
  }
  const editions = rows.filter((r) => r.validFrom && r.instrumentKind !== 'amendment' && r.status !== 'draft' && r.reviewStatus === 'approved')
  const byWork = new Map<string, LineageRow[]>()
  for (const r of editions) { const w = r.workId ?? r.familyId ?? r.id; byWork.set(w, [...(byWork.get(w) ?? []), r]) }
  for (const [w, es] of byWork) {
    for (let i = 0; i < es.length; i++) {
      for (let j = i + 1; j < es.length; j++) {
        const a = es[i]!, b = es[j]!
        const aEnd = a.validTo ?? '9999-12-31', bEnd = b.validTo ?? '9999-12-31'
        if (a.validFrom! < bEnd && b.validFrom! < aEnd) errors.push(`overlap: ${a.id} and ${b.id} are both in force in work ${w}`)
      }
    }
  }
  const hasSuccessor = new Set(rows.map((r) => r.supersedesId).filter((x): x is string => !!x))
  for (const r of rows) {
    if (r.status === 'superseded' && !hasSuccessor.has(r.id) && !/successor not in (?:the )?library/i.test(r.reviewNote ?? '')) {
      errors.push(`superseded with no successor and no "successor not in library" note: ${r.id}`)
    }
  }
  return errors
}

export interface ReviewedRow {
  docId: string
  /** accept | edit | reject | unknown */
  decision: string
  status: string
  successor: string | null
  familyId: string | null
  workId: string | null
  validFrom: string | null
  validTo: string | null
  reviewer: string
  reviewedAt: string
  note: string
}

const q = (v: string | null | undefined) => (v === null || v === undefined || v === '' ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const range = (from: string | null | undefined, to: string | null | undefined) => (from ? `daterange(${q(from)}, ${q(to ?? null)}, '[)')` : 'NULL')
const DAY = /^\d{4}-\d{2}-\d{2}$/
const STATUSES = new Set(['draft', 'notified', 'amended', 'superseded', 'withdrawn', 'unknown', 'model'])

/**
 * The lineage correction SQL (ST2.02.03, AR2-02) and its revert (AR2-14) from
 * the architect-reviewed pack. Only rows with a decision of accept, edit or
 * unknown AND a reviewer and a date are applied; they become 'approved' with
 * that reviewer. Explicit ids only. Each row is refused (the whole file rolls
 * back) if it changed since the pack was made (version guard); a row absent
 * (a fresh test database) is skipped, so CI can apply the file twice.
 */
export function emitCorrectionsSql(reviewed: ReviewedRow[], before: Map<string, LineageRow>, opts: { organizationId: string; file: string }) {
  const org = q(opts.organizationId)
  const applied: string[] = []
  const skipped: Array<{ docId: string; why: string }> = []
  const fwd: string[] = [
    `-- Lineage corrections (plan P2 ST2.02.03, AR2-02), generated by scripts/registry-review/lineage-sql.ts from the reviewed pack.`,
    `-- DATA CHANGE: "!${opts.file}" in ORDER.txt; owner's OK (OWN-08), G-S7.05 PASS and a fresh pg_dump first.`,
    `-- Revert: prisma/manual/revert/${opts.file.replace(/\.sql$/, '.revert.sql')}.`,
  ]
  const rev: string[] = [`-- Revert of ${opts.file} (generated with it). Not in ORDER.txt; applied only with the owner's OK.`]
  for (const r of reviewed) {
    const b = before.get(r.docId)
    if (!['accept', 'edit', 'unknown'].includes(r.decision)) { skipped.push({ docId: r.docId, why: r.decision === 'reject' ? 'rejected' : 'no decision' }); continue }
    if (!r.reviewer.trim() || !DAY.test(r.reviewedAt)) { skipped.push({ docId: r.docId, why: 'no reviewer or date: not reviewed' }); continue }
    if (!b) { skipped.push({ docId: r.docId, why: 'not in the registry snapshot' }); continue }
    const status = r.decision === 'unknown' ? 'unknown' : r.status
    if (!STATUSES.has(status)) { skipped.push({ docId: r.docId, why: `bad status ${status}` }); continue }
    if (status === 'unknown' && !r.note.trim()) { skipped.push({ docId: r.docId, why: 'unknown needs a note' }); continue }
    const id = q(r.docId)
    fwd.push(
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM public."RagDocument" WHERE "id" = ${id} AND "organizationId" = ${org} AND "version" <> ${b.version}) THEN ` +
      `RAISE EXCEPTION 'lineage correction: % changed since the review pack (version is not ${b.version})', ${id}; END IF; END $$;`,
    )
    const sets = [`"status" = ${q(status)}`]
    if (r.familyId) sets.push(`"familyId" = ${q(r.familyId)}`)
    if (r.workId) sets.push(`"workId" = ${q(r.workId)}`)
    if (r.validFrom) sets.push(`"validDuring" = ${range(r.validFrom, r.validTo)}`)
    sets.push(`"reviewStatus" = 'approved', "reviewedBy" = ${q(r.reviewer)}, "reviewedAt" = ${q(r.reviewedAt)}`)
    if (r.note.trim()) sets.push(`"reviewNote" = ${q(r.note.trim().slice(0, 2000))}`)
    sets.push(`"version" = "version" + 1`)
    fwd.push(`UPDATE public."RagDocument" SET ${sets.join(', ')} WHERE "id" = ${id} AND "organizationId" = ${org} AND "version" = ${b.version};`)
    const change: Record<string, [unknown, unknown]> = { status: [b.status, status], reviewStatus: [b.reviewStatus, 'approved'] }
    if (r.familyId) change.familyId = [b.familyId, r.familyId]
    if (r.workId) change.workId = [b.workId, r.workId]
    if (r.validFrom) change.validDuring = [b.validFrom ? `[${b.validFrom},${b.validTo ?? ''})` : null, `[${r.validFrom},${r.validTo ?? ''})`]
    const succ = r.successor && before.get(r.successor)
    if (r.successor && succ) {
      fwd.push(`UPDATE public."RagDocument" SET "supersedesId" = ${id}, "version" = "version" + 1 WHERE "id" = ${q(r.successor)} AND "organizationId" = ${org};`)
      change.successor = [null, r.successor]
      rev.push(`UPDATE public."RagDocument" SET "supersedesId" = ${q(succ.supersedesId)}, "version" = "version" + 1 WHERE "id" = ${q(r.successor)} AND "organizationId" = ${org};`)
    }
    const hid = `'lc-' || md5(${q(opts.file)} || ':' || ${id})`
    fwd.push(
      `INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason") SELECT ${hid}, ${org}, ${id}, ${q(r.reviewer)}, ` +
      `${q(JSON.stringify(change))}::jsonb, ${q(`lineage correction (S2.02): ${r.note}`.slice(0, 2000))} ` +
      `WHERE EXISTS (SELECT 1 FROM public."RagDocument" WHERE "id" = ${id} AND "organizationId" = ${org}) ON CONFLICT DO NOTHING;`,
    )
    rev.push(
      `UPDATE public."RagDocument" SET "status" = ${q(b.status)}, "familyId" = ${q(b.familyId)}, "workId" = ${q(b.workId)}, "validDuring" = ${range(b.validFrom, b.validTo)}, ` +
      `"reviewStatus" = ${q(b.reviewStatus)}, "reviewedBy" = ${q(b.reviewedBy ?? null)}, "reviewedAt" = ${q(b.reviewedAt ?? null)}, "reviewNote" = ${q(b.reviewNote)}, ` +
      `"version" = "version" + 1 WHERE "id" = ${id} AND "organizationId" = ${org} AND "version" = ${b.version + 1};`,
      `INSERT INTO public."RagDocumentHistory" ("id", "organizationId", "documentId", "changedBy", "change", "reason") SELECT 'lr-' || md5(${q(opts.file)} || ':' || ${id}), ${org}, ${id}, 'lineage-revert', ` +
      `${q(JSON.stringify(Object.fromEntries(Object.entries(change).map(([k, [x, y]]) => [k, [y, x]]))))}::jsonb, 'revert of ${opts.file}' ` +
      `WHERE EXISTS (SELECT 1 FROM public."RagDocument" WHERE "id" = ${id} AND "organizationId" = ${org}) ON CONFLICT DO NOTHING;`,
    )
    applied.push(r.docId)
  }
  return { forward: fwd.join('\n') + '\n', revert: rev.join('\n') + '\n', applied, skipped, orderLine: `!${opts.file}` }
}
