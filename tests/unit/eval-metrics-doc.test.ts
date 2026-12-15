// eval/METRICS.md (plan ST0.03.04): every metric id has an implementation, a
// judge mark or a named pending stage; pointers resolve; the version matches.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { METRICS_VERSION } from '../../lib/eval/metrics-version'

const ROOT = path.join(__dirname, '..', '..')
const DOC = fs.readFileSync(path.join(ROOT, 'eval', 'METRICS.md'), 'utf8')

// The catalogue of plan file 05 section 3 (revision 4): no id may disappear.
const IDS = [
  'M-RET-01', 'M-RET-02', 'M-RET-03', 'M-RET-04', 'M-RET-05', 'M-RET-06', 'M-RET-07',
  'M-CTX-01', 'M-CTX-02', 'M-CTX-03', 'M-CTX-04', 'M-CTX-05',
  'M-GEN-01a', 'M-GEN-01b', 'M-GEN-02', 'M-GEN-03', 'M-GEN-04', 'M-GEN-05', 'M-GEN-06', 'M-GEN-07', 'M-GEN-08', 'M-GEN-09', 'M-GEN-10',
  'M-ABS-01', 'M-ABS-02', 'M-ABS-03', 'M-ABS-04', 'M-ABS-05', 'M-ABS-06', 'M-ABS-07', 'M-ABS-08', 'M-ABS-09', 'M-ECE',
  'M-OPS-01', 'M-OPS-02', 'M-OPS-03', 'M-OPS-04', 'M-OPS-05', 'M-OPS-06', 'M-OPS-07', 'M-OPS-08', 'M-OPS-09', 'M-OPS-10', 'M-OPS-11', 'M-OPS-12',
  'M-NAS-01', 'M-NAS-02',
]
// Implemented by stage code: S0.03 (generation, abstention) and S0.04 (passage-level retrieval).
const MUST_IMPLEMENT = ['M-GEN-01a', 'M-GEN-01b', 'M-GEN-02', 'M-ABS-01', 'M-ABS-02', 'M-ABS-03', 'M-ABS-06',
  'M-RET-01', 'M-RET-02', 'M-RET-03', 'M-RET-04', 'M-RET-05', 'M-RET-07', 'M-CTX-01',
  // CV-06: the statistics stage (context precision, selective accuracy / AURC, ECE).
  'M-CTX-02', 'M-ABS-04', 'M-ECE']

function rows(): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of DOC.split(/\r?\n/)) {
    const cells = line.split('|').map((c) => c.trim())
    if (cells.length < 4 || !/^M-[A-Z]+(?:-\d+[a-z]?)?$/.test(cells[1]!)) continue
    out.set(cells[1]!, cells[cells.length - 2]!)
  }
  return out
}

test('METRICS.md carries the version the harness writes', () => {
  assert.match(DOC, new RegExp(`METRICS_VERSION\\s*=\\s*${METRICS_VERSION}\\b`))
})

test('every catalogue id is in METRICS.md with an implementation, judge or pending mark', () => {
  const r = rows()
  for (const id of IDS) {
    const impl = r.get(id)
    assert.ok(impl, `${id} missing`)
    assert.match(impl!, /^(?:`[^`]+#\w+`(?:,\s*`[^`]+#\w+`)*|judge\b.*|pending (?:S\d\.\d\d|ST\d\.\d\d\.\d\d|P\d)\b.*)$/, `${id}: "${impl}"`)
  }
})

test('every implementation pointer resolves to an exported function', async () => {
  for (const [id, impl] of rows()) {
    for (const m of impl.matchAll(/`([^`#]+)#(\w+)`/g)) {
      const file = path.join(ROOT, m[1]!)
      assert.ok(fs.existsSync(file), `${id}: ${m[1]} not found`)
      if (file.endsWith('.py')) assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`^def ${m[2]}\\(`, 'm'), `${id}: ${m[2]}`)
      else assert.equal(typeof (await import(pathToFileURL(file).href))[m[2]!], 'function', `${id}: ${m[1]}#${m[2]}`)
    }
  }
})

test('this stage implements its metrics (no pending or judge mark)', () => {
  const r = rows()
  for (const id of MUST_IMPLEMENT) assert.match(r.get(id) ?? '', /^`/, id)
})

// Section 7: every statistics method row names the function that implements it (CV-06).
test('every statistics method in section 7 points to exported functions', async () => {
  const sec = DOC.split(/^## 7\. Statistics/m)[1]?.split(/^### 7\.1/m)[0] ?? ''
  const lines = sec.split(/\r?\n/).filter((l) => l.startsWith('|') && !/^\|\s*(Purpose|---)/.test(l))
  assert.ok(lines.length >= 12, `section 7 rows: ${lines.length}`)
  for (const line of lines) {
    const cells = line.split('|').map((c) => c.trim())
    const impl = cells[cells.length - 2]!
    assert.match(impl, /^`[^`]+#\w+`(?:,\s*`[^`]+#\w+`)*$|^pending /, `${cells[1]}: "${impl}"`)
    for (const m of impl.matchAll(/`([^`#]+)#(\w+)`/g)) {
      const file = path.join(ROOT, m[1]!)
      assert.ok(fs.existsSync(file), `${cells[1]}: ${m[1]} not found`)
      assert.equal(typeof (await import(pathToFileURL(file).href))[m[2]!], 'function', `${cells[1]}: ${m[1]}#${m[2]}`)
    }
  }
})
