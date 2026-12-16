/**
 * Registry de-duplication PLAN (Step 2, read-only). From registry rows and a
 * content hash per document it works out:
 *   1. byte-identical groups, with the canonical file chosen by an explicit rule;
 *   2. copyOf links that are wrong: the target is not byte-identical, or is not
 *      the same work, or is missing; and links to a non-canonical copy.
 * It only describes changes. Applying them writes the production registry and
 * needs the owner's approval (nothing here touches a database).
 *
 * Pure: rows + hashes in, plan out.
 */

export interface PlanRow {
  id: string
  server: string
  path: string
  fileName: string
  status: string
  docType: string | null
  jurisdictionState: string | null
  year: number | null
  familyId: string | null
  title: string | null
  /** Registry review evidence.review.duplicateOf: the path this row is a copy of. */
  duplicateOfPath: string | null
}

export type LinkVerdict = 'correct' | 'identical_but_not_canonical' | 'wrong_not_identical' | 'wrong_target_missing' | 'unverifiable_no_hash'

export interface LinkFinding {
  docId: string
  path: string
  targetId: string | null
  targetPath: string
  verdict: LinkVerdict
  byteIdentical: boolean | null
  /** Heuristic: same family, or same normalised title, or same state + type + year. */
  sameWork: boolean | null
  sameWorkEvidence: string
  suggestion: 'keep' | 'retarget_to_canonical' | 'replace_with_family_link' | 'remove_link' | 'cannot_check'
  evidence: string
}

export interface IdenticalGroup {
  sha256: string
  memberIds: string[]
  canonicalId: string
  canonicalRule: string
  redundantIds: string[]
  /** Group members carrying different registry states or docTypes: review before merging. */
  crossState: boolean
  members: Array<{ id: string; path: string; status: string; jurisdictionState: string | null; linkedTo: string | null }>
}

export interface ProposedChange { op: 'set_copyOf' | 'clear_copyOf'; docId: string; path: string; copyOfId: string | null; reason: string }

export interface DedupePlan {
  applied: false
  generatedFrom: { rows: number; hashed: number }
  canonicalRule: string[]
  summary: { identicalGroups: number; redundantFiles: number; copyOfLinks: number; wrongLinks: number; linksToNonCanonical: number; unverifiable: number; proposedChanges: number }
  groups: IdenticalGroup[]
  links: LinkFinding[]
  proposedChanges: ProposedChange[]
}

export const CANONICAL_RULE = [
  '1. A row whose status is known (not "unknown") beats one whose status is unknown.',
  '2. The row that most group members already name in copyOf (and that is not itself a copy) wins.',
  '3. A row with a state set beats one without.',
  '4. Shortest path, then alphabetical path (deterministic final tie-break).',
]

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function chooseCanonical(members: PlanRow[], pointedAt: Map<string, number>): { row: PlanRow; rule: string } {
  const keys: Array<[string, (r: PlanRow) => number]> = [
    ['status known', (r) => (r.status === 'unknown' ? 1 : 0)],
    ['most copyOf links point at it', (r) => -(r.duplicateOfPath ? 0 : pointedAt.get(r.path) ?? 0)],
    ['state set', (r) => (r.jurisdictionState ? 0 : 1)],
    ['shortest path', (r) => r.path.length],
  ]
  let pool = members
  let rule = 'alphabetical path'
  for (const [name, f] of keys) {
    const best = Math.min(...pool.map(f))
    const next = pool.filter((r) => f(r) === best)
    if (next.length < pool.length && rule === 'alphabetical path') rule = name
    pool = next
    if (pool.length === 1) break
  }
  const row = [...pool].sort((a, b) => a.path.localeCompare(b.path))[0]!
  return { row, rule: members.length === 1 ? 'single' : rule }
}

function sameWork(a: PlanRow, b: PlanRow): { same: boolean; evidence: string } {
  if (a.familyId && a.familyId === b.familyId) return { same: true, evidence: `same familyId ${a.familyId}` }
  if (norm(a.title) && norm(a.title) === norm(b.title)) return { same: true, evidence: `same title "${a.title}"` }
  if (a.jurisdictionState && a.jurisdictionState === b.jurisdictionState && a.docType === b.docType && a.year !== null && a.year === b.year) {
    return { same: true, evidence: `same state, docType and year (${a.jurisdictionState}, ${a.docType}, ${a.year})` }
  }
  return { same: false, evidence: `different work: "${a.title ?? a.fileName}" (${a.docType}, ${a.year}) vs "${b.title ?? b.fileName}" (${b.docType}, ${b.year})` }
}

export function buildDedupePlan(rows: PlanRow[], hashes: Record<string, string>): DedupePlan {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const byPath = new Map(rows.map((r) => [r.path, r]))
  const pointedAt = new Map<string, number>()
  for (const r of rows) if (r.duplicateOfPath) pointedAt.set(r.duplicateOfPath, (pointedAt.get(r.duplicateOfPath) ?? 0) + 1)

  const bySha = new Map<string, PlanRow[]>()
  for (const r of rows) {
    const h = hashes[r.id]
    if (h) bySha.set(h, [...(bySha.get(h) ?? []), r])
  }
  const groups: IdenticalGroup[] = []
  const canonicalOf = new Map<string, string>() // row id -> canonical id, for members of a group
  for (const [sha256, members] of [...bySha].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (members.length < 2) continue
    const { row, rule } = chooseCanonical(members, pointedAt)
    for (const m of members) canonicalOf.set(m.id, row.id)
    groups.push({
      sha256, canonicalId: row.id, canonicalRule: `${rule}`,
      memberIds: members.map((m) => m.id).sort(),
      redundantIds: members.filter((m) => m.id !== row.id).map((m) => m.id).sort(),
      crossState: new Set(members.map((m) => `${m.jurisdictionState ?? ''}|${m.docType ?? ''}`)).size > 1,
      members: members.map((m) => ({ id: m.id, path: m.path, status: m.status, jurisdictionState: m.jurisdictionState, linkedTo: m.duplicateOfPath })),
    })
  }

  const links: LinkFinding[] = []
  for (const r of rows) {
    if (!r.duplicateOfPath) continue
    const t = byPath.get(r.duplicateOfPath)
    const base = { docId: r.id, path: r.path, targetPath: r.duplicateOfPath }
    if (!t) {
      links.push({ ...base, targetId: null, verdict: 'wrong_target_missing', byteIdentical: null, sameWork: null, sameWorkEvidence: '', suggestion: 'remove_link', evidence: 'the target path is not in the registry' })
      continue
    }
    const [h1, h2] = [hashes[r.id], hashes[t.id]]
    if (!h1 || !h2) {
      links.push({ ...base, targetId: t.id, verdict: 'unverifiable_no_hash', byteIdentical: null, sameWork: null, sameWorkEvidence: '', suggestion: 'cannot_check', evidence: `no file hash for ${!h1 ? 'the copy' : 'the target'}` })
      continue
    }
    if (h1 !== h2) {
      const w = sameWork(r, t)
      links.push({
        ...base, targetId: t.id, verdict: 'wrong_not_identical', byteIdentical: false, sameWork: w.same, sameWorkEvidence: w.evidence,
        suggestion: w.same ? 'replace_with_family_link' : 'remove_link',
        evidence: `sha256 differs (${h1.slice(0, 10)} vs ${h2.slice(0, 10)}); ${w.evidence}`,
      })
      continue
    }
    const canon = canonicalOf.get(r.id)
    const toCanonical = canon === t.id
    links.push({
      ...base, targetId: t.id, byteIdentical: true, sameWork: true, sameWorkEvidence: 'byte-identical',
      verdict: toCanonical ? 'correct' : 'identical_but_not_canonical',
      suggestion: toCanonical ? 'keep' : 'retarget_to_canonical',
      evidence: toCanonical ? 'same sha256, target is the canonical file' : `same sha256, but the canonical file of the group is ${canon}`,
    })
  }

  const proposedChanges: ProposedChange[] = []
  for (const l of links) {
    if (l.suggestion === 'remove_link' || l.suggestion === 'replace_with_family_link') {
      proposedChanges.push({ op: 'clear_copyOf', docId: l.docId, path: l.path, copyOfId: null, reason: `${l.verdict}: ${l.evidence}` })
    } else if (l.suggestion === 'retarget_to_canonical') {
      proposedChanges.push({ op: 'set_copyOf', docId: l.docId, path: l.path, copyOfId: canonicalOf.get(l.docId)!, reason: l.evidence })
    }
  }
  const linked = new Set(links.map((l) => l.docId))
  for (const g of groups) {
    for (const id of g.redundantIds) {
      if (linked.has(id)) continue
      const r = byId.get(id)!
      proposedChanges.push({ op: 'set_copyOf', docId: id, path: r.path, copyOfId: g.canonicalId, reason: 'byte-identical to the canonical file but not linked as a copy' })
    }
  }
  proposedChanges.sort((a, b) => a.docId.localeCompare(b.docId))
  links.sort((a, b) => a.docId.localeCompare(b.docId))

  const wrong = links.filter((l) => l.verdict === 'wrong_not_identical' || l.verdict === 'wrong_target_missing')
  return {
    applied: false,
    generatedFrom: { rows: rows.length, hashed: Object.keys(hashes).length },
    canonicalRule: CANONICAL_RULE,
    summary: {
      identicalGroups: groups.length,
      redundantFiles: groups.reduce((n, g) => n + g.redundantIds.length, 0),
      copyOfLinks: links.length,
      wrongLinks: wrong.length,
      linksToNonCanonical: links.filter((l) => l.verdict === 'identical_but_not_canonical').length,
      unverifiable: links.filter((l) => l.verdict === 'unverifiable_no_hash').length,
      proposedChanges: proposedChanges.length,
    },
    groups, links, proposedChanges,
  }
}

const cell = (s: string | null | undefined) => (s ?? '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 90)

export function planToMarkdown(plan: DedupePlan): string {
  const s = plan.summary
  const out: string[] = [
    '# Registry de-duplication plan (DRY RUN, NOT APPLIED)',
    '',
    'Nothing here has been written. Applying it changes the production registry and needs the owner\'s approval.',
    '',
    `Rows ${plan.generatedFrom.rows}, with a file hash ${plan.generatedFrom.hashed}.`,
    '',
    '| Count | What |', '|---|---|',
    `| ${s.identicalGroups} | byte-identical groups |`,
    `| ${s.redundantFiles} | redundant files (copies beyond the canonical one) |`,
    `| ${s.copyOfLinks} | copyOf links in the registry |`,
    `| ${s.wrongLinks} | WRONG links (target is not byte-identical, or missing) |`,
    `| ${s.linksToNonCanonical} | correct bytes but pointing at a non-canonical copy |`,
    `| ${s.unverifiable} | links that cannot be checked (no hash) |`,
    `| ${s.proposedChanges} | proposed registry changes |`,
    '',
    '## Canonical file rule (first rule that separates the group decides)', '',
    ...plan.canonicalRule, '',
    '## Wrong copyOf links', '',
    '"Same work" is a heuristic (same family, same title, or same state + type + year), not a text comparison: a family also holds amendments and later editions, so check those rows by eye before applying.', '',
    '| Document | Points at | Verdict | Same work? | Suggestion | Evidence |', '|---|---|---|---|---|---|',
    ...plan.links.filter((l) => l.verdict === 'wrong_not_identical' || l.verdict === 'wrong_target_missing').map((l) =>
      `| ${cell(l.path)} | ${cell(l.targetPath)} | ${l.verdict} | ${l.sameWork === null ? 'n/a' : l.sameWork ? 'yes' : 'no'} | ${l.suggestion} | ${cell(l.evidence)} |`),
    '',
    '## Byte-identical groups', '',
    '| Files | Canonical | Chosen by | Cross-state | Redundant files |', '|---|---|---|---|---|',
    ...plan.groups.map((g) => {
      const canon = g.members.find((m) => m.id === g.canonicalId)!
      return `| ${g.memberIds.length} | ${cell(canon.path)} | ${g.canonicalRule} | ${g.crossState ? 'YES (review)' : 'no'} | ${g.members.filter((m) => m.id !== g.canonicalId).map((m) => cell(m.path)).join('; ')} |`
    }),
    '',
  ]
  return out.join('\n')
}
