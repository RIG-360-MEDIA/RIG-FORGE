/**
 * End-to-end check of the watcher review queue on ONE real watched file,
 * against the SANDBOX database (schema dev_perm only), in an isolated test
 * organisation so the real registry (org trijya) is never written.
 *
 *   npx tsx scripts/registry-watch-e2e.ts --env .env.local --item item.json --target <registry id> [--org watch-e2e] [--out DIR] [--reset] [--cleanup]
 *
 *   item.json   one item as the box watcher sends it (watcher.py outbox row: url, sha256, text, ...)
 *   --target    the approved trijya row the file should amend / supersede; copied (read-only) into the test org
 *
 * Steps, each printed:
 *   1. copy the target row into the test org (approved, same facts)
 *   2. queueItems: the proposal (state, date, type, link and its evidence)
 *   3. accept it through changeDocument (the registry review screen's code path)
 *   4. the older version is now superseded / amended, with a history row
 *   5. approvedToPromote: the NAS folder it would be copied to (nothing is uploaded)
 *   6. gold items for the new-vs-old pair (written to --out, not the real test set)
 * --cleanup deletes the test org's registry rows afterwards (history rows are append-only and stay).
 */
import fs from 'node:fs'
import path from 'node:path'

import { loadEnvFile, requireSandboxUrl } from './lib/sandbox-guard'

const argv = process.argv.slice(2)
const opt = (name: string, dflt: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1]! : dflt)
const org = opt('org', 'watch-e2e')
const out = opt('out', '')

async function main() {
  loadEnvFile(opt('env', '.env.local'))
  requireSandboxUrl(process.env.DATABASE_URL)
  if (org === 'trijya') throw new Error('use a test org, never trijya')
  const { prisma } = await import('../lib/db')
  const { runWithOrg } = await import('../lib/tenant-context')
  const store = await import('../lib/registry/watch-store')
  const { changeDocument } = await import('../lib/registry/admin-store')
  const { goldItemsFor } = await import('../lib/registry/watch-gold')

  const item = store.parseItem(JSON.parse(fs.readFileSync(opt('item', ''), 'utf8')))
  if (!item) throw new Error('item.json is not a valid watcher item')
  const targetId = opt('target', '')
  const src = await runWithOrg('trijya', () => prisma.ragDocument.findFirst({ where: { id: targetId } }))
  if (!src) throw new Error('target not found in org trijya')

  const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
  await runWithOrg(org, async () => {
    if (argv.includes('--reset')) {
      // A re-run: the test org's registry rows from a previous run go first (explicit org filter).
      const n = await prisma.ragDocument.deleteMany({ where: { organizationId: org } })
      console.log(`0. reset: ${n.count} registry rows of test org ${org} removed (history rows are append-only and stay)`)
    }
    // 1. The older version, as an approved row of the test org.
    const copyId = `e2e-${targetId}`
    await prisma.ragDocument.deleteMany({ where: { id: copyId, organizationId: org } })
    const { id: _id, organizationId: _org, evidence, ...rest } = src
    await prisma.ragDocument.create({ data: { ...rest, id: copyId, evidence: (evidence ?? undefined) as never, reviewStatus: 'approved', reviewedBy: 'e2e-copy', reviewedAt: new Date(), version: 1 } })
    console.log(`1. older version in test org: ${copyId} (${src.fileName}, ${src.status}, ${iso(src.effectiveFrom)}, ${src.notificationNo ?? 'no number'})`)

    // 2. The proposal.
    const [q] = await store.queueItems([item])
    if (!q?.queued) throw new Error(`not queued: ${JSON.stringify(q)}`)
    const row = await prisma.ragDocument.findFirst({ where: { id: q.id } })
    const w = (row!.evidence as { watch: { link: unknown; noLinkReason: string | null; cited: unknown[] } }).watch
    console.log(`2. proposed ${row!.id}: state=${row!.jurisdictionState} type=${row!.docType} status=${row!.status} effectiveFrom=${iso(row!.effectiveFrom)} no=${row!.notificationNo ?? '-'}`)
    console.log(`   link: ${JSON.stringify(w.link)}${w.link ? '' : ` (no link: ${w.noLinkReason})`}; cited numbers: ${w.cited.length}`)

    // 3. Accept, as the registry review screen does.
    const fields: Record<string, unknown> = {}
    if (row!.status === 'unknown') fields.reviewNote = 'E2E: accepted by the watcher end-to-end check'
    const res = await changeDocument({ id: row!.id, version: row!.version, action: 'accept', fields, reason: 'watcher E2E accept', userId: 'e2e-reviewer' })
    if (!res.ok) throw new Error(`accept refused: ${res.error}`)
    console.log(`3. accepted: reviewStatus=${res.doc.reviewStatus}`)

    // 4. The older version changed only now.
    const linked = (row!.supersedesId ?? row!.amendsId) as string | null
    if (linked) {
      const after = await prisma.ragDocument.findFirst({ where: { id: linked } })
      const hist = await prisma.ragDocumentHistory.findMany({ where: { documentId: linked }, orderBy: { createdAt: 'desc' }, take: 1 })
      console.log(`4. older version ${linked}: status ${src.status} -> ${after!.status}${after!.effectiveTo ? `, effectiveTo ${iso(after!.effectiveTo)}` : ''}; history: "${hist[0]?.reason}"`)
    } else console.log('4. no link proposed: the older version is unchanged (a person sets Supersedes / Amends)')

    // 5. Where promotion would copy it, then the registry side of a promotion
    // (nothing is uploaded: the NAS is not touched in this check).
    const promote = await store.approvedToPromote()
    console.log(`5. to promote: ${promote.map((p) => `${p.id} -> ${p.target ? `${p.target.server}:${p.target.folder}` : 'no NAS folder known'}`).join('; ')}`)
    const t = promote.find((x) => x.id === row!.id)?.target
    if (t) {
      const nasPath = `${t.folder}/${item.sha256.slice(0, 8)}-${item.fileName}`
      const outside = await store.markPromoted(row!.id, t.server, `/elsewhere/${item.fileName}`)
      const done = await store.markPromoted(row!.id, t.server, nasPath)
      const again = await store.markPromoted(row!.id, t.server, nasPath)
      const { whereFor } = await import('../lib/registry/admin-store')
      const watched = await prisma.ragDocument.findMany({ where: whereFor({ watched: true }), select: { id: true, server: true } })
      console.log(`   promotion: outside folder -> ${outside.ok ? 'ACCEPTED (bug)' : outside.status}; into folder -> ${done.ok ? 'ok' : done.status}; again -> ${again.ok ? 'ok' : again.status}`)
      console.log(`   "Found by watcher" filter after promotion: ${watched.map((w) => `${w.id} on ${w.server}`).join(', ') || 'nothing (bug)'}`)
      if (outside.ok || !done.ok || watched.length !== 1 || watched[0]!.id !== row!.id) throw new Error('promotion or filter check failed')
    }

    // 6. Gold items.
    if (linked) {
      const g = (d: NonNullable<typeof row>) => ({ ...d, effectiveFrom: iso(d.effectiveFrom) })
      const old = await prisma.ragDocument.findFirst({ where: { id: linked } })
      const items = goldItemsFor(g((await prisma.ragDocument.findFirst({ where: { id: row!.id } }))!), g(old!), row!.supersedesId ? 'supersedes' : 'amends', new Date().toISOString().slice(0, 10))
      console.log(`6. gold items: ${items.map((i) => i.id).join(', ')}`)
      if (out) {
        fs.mkdirSync(out, { recursive: true })
        fs.writeFileSync(path.join(out, 'gold-items.jsonl'), items.map((i) => JSON.stringify(i)).join('\n') + '\n')
      }
    }
    if (argv.includes('--cleanup')) {
      // Explicit org filter on every delete (never rely on the auto-scope for a delete).
      // RagDocumentHistory is append-only (a database guard): history rows stay, as the audit of this run.
      const n = await prisma.ragDocument.deleteMany({ where: { organizationId: org } })
      console.log(`cleanup: ${n.count} test-org registry rows deleted; their history rows stay (append-only)`)
    }
  })
  await prisma.$disconnect()
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1) })
