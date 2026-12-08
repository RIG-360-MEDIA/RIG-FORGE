/**
 * Sandbox smoke test for the registry and rules review stores (plan S1.4.3,
 * S1.5.2) and the RAG retention/erasure dry runs, against the real database
 * triggers. Refuses anything but schema=dev_perm.
 *
 *   npx tsx scripts/ops/smoke-admin-review.ts [--env .env.local]
 *
 * Creates one throwaway RagDocument (path /__smoke__/...), exercises edit,
 * stale version, accept, rule create/approve/overlap/edit-approved/supersede,
 * then deletes the document and its rules. History rows are append-only and
 * stay (sandbox only), labelled with the smoke document's id.
 */
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'

const envFile = process.argv.includes('--env') ? process.argv[process.argv.indexOf('--env') + 1]! : '.env.local'
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/.exec(line)
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!
}
for (const k of ['DATABASE_URL', 'DIRECT_URL']) {
  const u = process.env[k]
  if (u && new URL(u).searchParams.get('schema') !== 'dev_perm') {
    console.error(`refusing: ${k} is not schema=dev_perm`)
    process.exit(2)
  }
}

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

async function main() {
  const { prisma } = await import('../../lib/db')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const reg = await import('../../lib/registry/admin-store')
  const rules = await import('../../lib/rules/admin-store')
  const { databaseRefusal } = await import('../../lib/rules/review')
  const { eraseUserData, runRagRetention } = await import('../../lib/privacy/retention')

  await runWithOrg('trijya', async () => {
    const docId = `smoke-${randomUUID()}`
    const admin = await prisma.user.findFirst({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] } }, select: { id: true } })
    const userId = admin?.id ?? 'smoke-admin'
    await prisma.ragDocument.create({
      data: { id: docId, collection: 'bylaws', server: 'SMOKE', path: `/__smoke__/${docId}.pdf`, fileName: `${docId}.pdf`, docType: 'bylaw', status: 'unknown', jurisdictionState: 'Uttarakhand' },
    })
    try {
      console.log('optional columns:', (await reg.optionalColumns()).join(', ') || 'none')
      let r = await reg.changeDocument({ id: docId, version: 1, action: 'edit', fields: { status: 'notified', year: 2016, effectiveFrom: '2016-04-01' }, reason: 'smoke', userId })
      check('registry edit', r.ok && r.change.status?.[1] === 'notified')
      r = await reg.changeDocument({ id: docId, version: 1, action: 'edit', fields: { year: 2017 }, reason: 'smoke', userId })
      check('registry stale version refused', !r.ok && r.status === 409)
      r = await reg.changeDocument({ id: docId, version: 2, action: 'accept', fields: {}, reason: 'smoke', userId })
      check('registry accept', r.ok && r.doc.reviewStatus === 'approved')
      const hist = await prisma.ragDocumentHistory.count({ where: { documentId: docId } })
      check('registry history written', hist === 2, `${hist} rows`)

      check('rules review ready', await rules.rulesReviewReady())
      const base = { parameter: 'far', useType: 'residential', unitSi: 'ratio', page: 5, originalText: 'smoke row' }
      const a = await rules.createRule(docId, { ...base, plotAreaRange: { lo: 0, hi: 150 }, value: 1.5 }, userId)
      const b = await rules.createRule(docId, { ...base, plotAreaRange: { lo: 100, hi: 250 }, value: 1.75 }, userId)
      check('rules created', a.ok && b.ok)
      if (!a.ok || !b.ok || !a.rule || !b.rule) return
      const ap = await rules.reviewRule(a.rule.id, a.rule.version, 'approve', userId, null)
      check('rule approved', ap.ok && ap.rule?.reviewStatus === 'approved')
      try {
        await rules.reviewRule(b.rule.id, b.rule.version, 'approve', userId, null)
        check('overlap refused by trigger', false, 'was approved')
      } catch (e) {
        check('overlap refused by trigger', /Overlaps an approved rule/.test(databaseRefusal(e) ?? ''), databaseRefusal(e) ?? String(e).slice(0, 120))
      }
      const ed = await rules.editRule(a.rule.id, ap.ok && ap.rule ? ap.rule.version : 0, { value: 2 }, userId)
      check('approved rule edit refused', !ed.ok && ed.status === 409)
      try {
        await prisma.$executeRawUnsafe(`UPDATE "Rule" SET "value" = 9 WHERE "id" = $1`, a.rule.id)
        check('trigger blocks direct edit of approved rule', false)
      } catch (e) {
        check('trigger blocks direct edit of approved rule', /cannot be edited/.test(databaseRefusal(e) ?? ''), databaseRefusal(e) ?? '')
      }
      const sup = await rules.supersedeRule(a.rule.id, { value: 1.6 }, userId)
      check('supersede creates proposed copy', sup.ok && sup.rule?.supersedesRuleId === a.rule.id && sup.rule.reviewStatus === 'proposed')
      if (sup.ok && sup.rule) {
        const sa = await rules.reviewRule(sup.rule.id, sup.rule.version, 'approve', userId, null)
        const { rules: rows } = await rules.listRules(docId)
        const old = rows.find((x) => x.id === a.rule!.id)
        check('approving the copy supersedes the old row', sa.ok && old?.reviewStatus === 'superseded')
      }
      const h = (await rules.ruleHistory(docId)).length
      check('rule history written', h >= 6, `${h} rows`)

      const ret = await runRagRetention({ dryRun: true })
      check('retention dry run', typeof ret.queryLogs === 'number', JSON.stringify(ret))
      const er = await eraseUserData('smoke-nobody', { dryRun: true })
      check('erasure dry run (unknown user = zeros)', er.queryLogs === 0 && er.conversations === 0)
    } finally {
      await prisma.$executeRawUnsafe(`DELETE FROM "Rule" WHERE "documentId" = $1`, docId)
      await prisma.ragDocument.deleteMany({ where: { id: docId } })
    }
  })
  await prisma.$disconnect()
  console.log(failures ? `${failures} FAILED` : 'all passed')
  process.exit(failures ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
