#!/usr/bin/env node
/**
 * Print a short pass/fail table per area from the Playwright JSON report.
 *   node tests/suite/scripts/summary.mjs [tests/suite/.results/results.json]
 */
import fs from 'node:fs'
import path from 'node:path'

const file = process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../.results/results.json')
const report = JSON.parse(fs.readFileSync(file, 'utf8'))
const strip = (s) => String(s ?? '').replace(/\u001b\[[0-9;]*m/g, '')

const rows = []
const walk = (suite, trail) => {
  const here = suite.title && !suite.title.endsWith('.ts') ? [...trail, suite.title] : trail
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests ?? []) {
      const res = t.results?.[t.results.length - 1]
      const status = t.status === 'skipped' ? 'skipped' : res?.status === 'passed' ? 'passed' : t.status === 'flaky' ? 'flaky' : res?.status ?? t.status
      rows.push({
        project: t.projectName,
        file: spec.file.replace(/\\/g, '/'),
        title: [...here, spec.title].join(' > '),
        status,
        error: strip(res?.error?.message ?? '').split('\n').filter(Boolean).slice(0, 3).join(' | '),
        skipReason: (t.annotations ?? []).find((a) => a.type === 'skip')?.description,
      })
    }
  }
  for (const s of suite.suites ?? []) walk(s, here)
}
for (const s of report.suites ?? []) walk(s, [])

const area = (r) => `${r.project}/${path.basename(r.file, '.spec.ts')}`
const by = new Map()
for (const r of rows) {
  const k = area(r)
  if (!by.has(k)) by.set(k, { passed: 0, failed: 0, skipped: 0, flaky: 0 })
  const b = by.get(k)
  b[r.status === 'passed' ? 'passed' : r.status === 'skipped' ? 'skipped' : r.status === 'flaky' ? 'flaky' : 'failed']++
}
const pad = (s, n) => String(s).padEnd(n)
console.log(`\n${pad('AREA', 34)}${pad('PASS', 7)}${pad('FAIL', 7)}${pad('SKIP', 7)}`)
let tp = 0, tf = 0, ts = 0
for (const [k, b] of [...by.entries()].sort()) {
  console.log(`${pad(k, 34)}${pad(b.passed + b.flaky, 7)}${pad(b.failed, 7)}${pad(b.skipped, 7)}`)
  tp += b.passed + b.flaky; tf += b.failed; ts += b.skipped
}
console.log(`${pad('TOTAL', 34)}${pad(tp, 7)}${pad(tf, 7)}${pad(ts, 7)}\n`)
const failed = rows.filter((r) => !['passed', 'skipped', 'flaky'].includes(r.status))
if (failed.length) {
  console.log('FAILURES')
  for (const r of failed) console.log(`  FAIL [${area(r)}] ${r.title}\n       ${r.error}`)
}
const skipped = rows.filter((r) => r.status === 'skipped' && r.skipReason)
if (skipped.length) {
  console.log('\nSKIPPED (with reason)')
  const seen = new Set()
  for (const r of skipped) {
    const k = `${area(r)}: ${r.skipReason}`
    if (!seen.has(k)) { seen.add(k); console.log(`  SKIP [${area(r)}] ${r.skipReason}`) }
  }
}
process.exitCode = failed.length ? 1 : 0
