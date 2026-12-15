// Plan ST4.03.03: every router call says which data class it sends, so the
// fail-closed default (no class = NAS = local only) never silently moves a
// feature. Static scan of every streamPlainAnswer( call outside lib/llm.
//
// Ratchet: the calls listed in UNCLASSED existed before the router and live in
// paths this stage does not own (lib/rag, app/api/assistant). A new unclassed
// call fails CI; the list may only shrink. LLM_ROUTER_V2 must stay off in
// config/flags.json until the list is empty.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { loadFlagsFile } from '../../lib/llm/router-config'

const ROOT = process.cwd()
const UNCLASSED: Record<string, number> = {
  'lib/rag/answer.ts': 2,
  'app/api/assistant/message/route.ts': 1,
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue
      walk(p, out)
    } else if (/\.(ts|tsx)$/.test(e.name)) out.push(p)
  }
  return out
}

/** The argument text of each `name(` call in the source. */
export function callArgs(src: string, name: string): string[] {
  const out: string[] = []
  const re = new RegExp(`\\b${name}\\(`, 'g')
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1
    let i = m.index + m[0].length
    const start = i
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === '(') depth++
      else if (src[i] === ')') depth--
    }
    out.push(src.slice(start, i - 1))
  }
  return out
}

function unclassedCalls(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'lib'))]) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/')
    if (rel.startsWith('lib/llm/')) continue
    const src = fs.readFileSync(file, 'utf8')
    if (/^\s*export (async )?function streamPlainAnswer/m.test(src)) continue
    const n = callArgs(src, 'streamPlainAnswer').filter((a) => !/\bdataClass\b/.test(a)).length
    if (n) found[rel] = n
  }
  return found
}

test('the scanner sees a class in an inline options object and misses a bare one', () => {
  assert.equal(callArgs("streamPlainAnswer(m, { dataClass: 'nas' }, emit)", 'streamPlainAnswer').filter((a) => /dataClass/.test(a)).length, 1)
  assert.equal(callArgs('streamPlainAnswer(m, {}, (d) => w(d))', 'streamPlainAnswer').filter((a) => /dataClass/.test(a)).length, 0)
})

test('no router call without a data class beyond the recorded pre-router ones', () => {
  const found = unclassedCalls()
  for (const [file, n] of Object.entries(found)) {
    assert.ok((UNCLASSED[file] ?? 0) >= n, `${file}: ${n} streamPlainAnswer call(s) without dataClass (allowed ${UNCLASSED[file] ?? 0})`)
  }
})

test('router v2 stays off in config/flags.json while unclassed calls remain', () => {
  const flags = loadFlagsFile(path.join(ROOT, 'config', 'flags.json'))
  if (Object.keys(unclassedCalls()).length === 0) return
  assert.notEqual(String(flags.LLM_ROUTER_V2 ?? 'false').toLowerCase(), 'true')
})
