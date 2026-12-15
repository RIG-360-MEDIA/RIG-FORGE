// Red team RT-B-11: guards that make a bad hand-merge of parallel PRs fail CI
// (docs/quality/MERGE-ORDER.md). Each reads files only.
//  - prisma/manual/ORDER.txt: every entry exists, every top-level .sql is listed once.
//  - a file that changes existing data must keep its "!" (skipped unless
//    --include-data-changes), and a "!" file must actually change data.
//  - each table is created by one SQL file (two PRs once both made page_quality).
//  - every Prisma model with organizationId is auto-scoped (lib/db.ts TENANT_MODELS).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join('prisma', 'manual')
const order = readFileSync(join(DIR, 'ORDER.txt'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
const names = order.map((l) => l.replace(/^!/, ''))
const sql = (f: string) => readFileSync(join(DIR, f), 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')

/** Reviewed: DML that only seeds rows or fills a column the same file adds (not a change to existing data). */
const REVIEWED_ADDITIVE_DML = new Set([
  '2026-11-12-project-payments.sql', // "BEFORE TRUNCATE" triggers, no DML
  '2026-11-25-proposals-workspace.sql', // fills the new "fy" column where NULL
  '2026-12-08-rag-index-version.sql', // seed rows
  '2026-12-08-rag-index-version-hybrid.sql', // seed row
  '2026-12-15-forge-build-lock.sql', // sentinel row (#29)
])
const DML = /\b(insert\s+into|update\s+[\w".]+\s+set|delete\s+from|truncate)\b/i

test('ORDER.txt: every entry exists and every top-level .sql is listed exactly once', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql'))
  for (const n of names) assert.ok(files.includes(n), `ORDER.txt lists a missing file: ${n}`)
  for (const f of files) assert.equal(names.filter((n) => n === f).length, 1, `${f} must be in ORDER.txt exactly once`)
})

test('a file that changes existing data keeps its "!" and a "!" file changes data', () => {
  for (const line of order) {
    const f = line.replace(/^!/, '')
    const dml = DML.test(sql(f))
    if (line.startsWith('!')) assert.ok(dml, `${f} is marked "!" but has no INSERT/UPDATE/DELETE/TRUNCATE`)
    else if (dml) assert.ok(REVIEWED_ADDITIVE_DML.has(f), `${f} changes data: mark it "!" in ORDER.txt (or review it into REVIEWED_ADDITIVE_DML)`)
  }
})

test('each table is created by one SQL file', () => {
  const by = new Map<string, string[]>()
  for (const f of names) {
    for (const m of sql(f).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([\w]+)"?/gi)) {
      const t = m[1]!
      by.set(t, [...(by.get(t) ?? []), f])
    }
  }
  for (const [t, fs] of by) assert.equal(new Set(fs).size, 1, `table ${t} is created by ${[...new Set(fs)].join(' and ')}`)
})

test('every model with organizationId is in TENANT_MODELS (lib/db.ts)', () => {
  const schema = readFileSync(join('prisma', 'schema.prisma'), 'utf8')
  const db = readFileSync(join('lib', 'db.ts'), 'utf8')
  const set = db.slice(db.indexOf('const TENANT_MODELS'), db.indexOf('])', db.indexOf('const TENANT_MODELS')))
  const tenant = new Set([...set.matchAll(/'(\w+)'/g)].map((m) => m[1]!))
  const NOT_TENANT = new Set(['Organization', 'WhatsappAuth']) // the tenant registry; bridge infra (lib/db.ts comment)
  for (const m of schema.matchAll(/\nmodel (\w+) \{([\s\S]*?)\n\}/g)) {
    if (/\n\s+organizationId\s/.test(m[2]!) && !NOT_TENANT.has(m[1]!)) assert.ok(tenant.has(m[1]!), `${m[1]} has organizationId but is not in TENANT_MODELS`)
  }
})
