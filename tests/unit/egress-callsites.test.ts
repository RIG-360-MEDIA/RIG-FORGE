// Plan ST4.03.03 (red team RT-B-08): every path that sends a prompt to a model
// says which data class it carries, so the fail-closed default (no class =
// NAS = local only) never silently moves a feature and NAS text never reaches
// a cloud provider unlabelled.
//
// Static scan of app/ and lib/ (outside lib/llm, which implements the gate):
//   - lib/llm entry points: streamPlainAnswer(, startStream(, generate( (from
//     lib/llm/generate), selectNextModel( : unclassed unless the call names
//     dataClass;
//   - direct AI SDK calls: streamText(, generateText(, generateObject(,
//     streamObject( : always listed (they bypass the gate in lib/llm).
// The result must EQUAL lib/llm/unclassed-call-sites.json, the generated list
// that lib/llm/router-config.ts uses at start-up to REFUSE LLM_ROUTER_V2 while
// any call site is unclassed (whether v2 is switched on in flags.json, env or
// an override). The list may only shrink against the recorded baseline.
// Regenerate: UPDATE_UNCLASSED=1 node --import tsx --test tests/unit/egress-callsites.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const LIST_FILE = path.join(ROOT, 'lib', 'llm', 'unclassed-call-sites.json')

/** Pre-router baseline (15 Dec 2026). Entries may only go down or disappear. */
const BASELINE: Record<string, number> = {
  'app/api/github/assist/route.ts': 1,
  'app/api/google/gmail/assist/route.ts': 1,
  'app/api/google/meet/schedule/route.ts': 1,
  'lib/assistant/daily-log-draft.ts': 1,
  'lib/assistant/standup-digest.ts': 1,
  'lib/assistant/whatsapp-handler.ts': 1,
  'lib/chat/forgie.ts': 1,
  'lib/proposals.ts': 2,
  'lib/rag/answer.ts': 2,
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

/** The source without comments (a call named in a comment is not a call). */
export function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')
}

/** The argument text of each `name(` call in the source (not a definition, not in a comment). */
export function callArgs(raw: string, name: string): string[] {
  const src = stripComments(raw)
  const out: string[] = []
  const re = new RegExp(`(?<![\\w.])${name}\\(`, 'g')
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const before = src.slice(Math.max(0, m.index - 20), m.index)
    if (/function\s*\*?\s*$/.test(before)) continue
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

const imports = (src: string, from: RegExp) => new RegExp(`from\\s+['"]${from.source}['"]`).test(src)

/** Unclassed router calls in one source file. */
export function unclassedInSource(src: string): number {
  let n = 0
  const gated: Array<[string, RegExp]> = [
    ['streamPlainAnswer', /(@\/lib|\.{1,2}(\/\.\.)*)\/llm\/stream/],
    ['startStream', /(@\/lib|\.{1,2}(\/\.\.)*)\/llm\/stream/],
    ['generate', /(@\/lib|\.{1,2}(\/\.\.)*)\/llm\/generate/],
    ['selectNextModel', /(@\/lib|\.{1,2}(\/\.\.)*)\/llm\/provider/],
  ]
  for (const [name, from] of gated) {
    if (!imports(src, from)) continue
    n += callArgs(src, name).filter((a) => !/\bdataClass\b/.test(a)).length
  }
  if (imports(src, /ai/)) {
    for (const name of ['streamText', 'generateText', 'generateObject', 'streamObject']) n += callArgs(src, name).length
  }
  return n
}

export function scanUnclassed(): Record<string, number> {
  const found: Record<string, number> = {}
  for (const file of [...walk(path.join(ROOT, 'app')), ...walk(path.join(ROOT, 'lib'))]) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/')
    if (rel.startsWith('lib/llm/')) continue
    const n = unclassedInSource(fs.readFileSync(file, 'utf8'))
    if (n) found[rel] = n
  }
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)))
}

test('the scanner: a class in the call counts, a bare call does not; direct SDK calls always count', () => {
  const stream = "import { startStream, streamPlainAnswer } from '@/lib/llm/stream'\n"
  assert.equal(unclassedInSource(stream + "streamPlainAnswer(m, { dataClass: 'nas' }, emit)"), 0)
  assert.equal(unclassedInSource(stream + 'streamPlainAnswer(m, {}, (d) => w(d))'), 1)
  assert.equal(unclassedInSource(stream + 'startStream(messages, { tools, deprioritize })'), 1, 'the main chat tool loop is scanned')
  assert.equal(unclassedInSource(stream + "startStream(messages, { tools, deprioritize, dataClass: chatClass })"), 0)
  assert.equal(unclassedInSource("import { generate } from '@/lib/llm/generate'\nconst r = await generate(messages)"), 1)
  assert.equal(unclassedInSource("import { selectNextModel } from './llm/provider'\nselectNextModel({ exclude: [] })"), 1)
  assert.equal(unclassedInSource("import { generateText } from 'ai'\nawait generateText({ model })"), 1)
  assert.equal(unclassedInSource('function generate(x) {}\nconst y = generate(1)'), 0, 'a local function of the same name is not a router call')
  assert.equal(unclassedInSource("import { generate } from '@/lib/llm/generate'\n// generate() is called below\n/* generate(x) */"), 0, 'comments are not calls')
})

test('RT-B-08: lib/llm/unclassed-call-sites.json equals the scan (generated, never hand-tuned)', () => {
  const found = scanUnclassed()
  if (process.env.UPDATE_UNCLASSED === '1') fs.writeFileSync(LIST_FILE, JSON.stringify(found, null, 2) + '\n')
  const listed = JSON.parse(fs.readFileSync(LIST_FILE, 'utf8')) as Record<string, number>
  assert.deepEqual(listed, found, `regenerate with UPDATE_UNCLASSED=1; scan found ${JSON.stringify(found)}`)
})

test('RT-B-08: the list only shrinks against the baseline (a new unclassed call fails CI)', () => {
  for (const [file, n] of Object.entries(scanUnclassed())) {
    assert.ok((BASELINE[file] ?? 0) >= n, `${file}: ${n} router call(s) without dataClass (baseline ${BASELINE[file] ?? 0})`)
  }
})

test('RT-B-08: the main chat tool loop and the NAS read path are classed', () => {
  const src = fs.readFileSync(path.join(ROOT, 'app', 'api', 'assistant', 'message', 'route.ts'), 'utf8')
  assert.equal(unclassedInSource(src), 0)
  const loop = callArgs(src, 'startStream')
  assert.ok(loop.length >= 1 && loop.every((a) => /\bdataClass\b/.test(a)))
})

test('RT-B-08: inside lib/llm every model selection carries the data class', () => {
  for (const f of ['stream.ts', 'generate.ts', 'router.ts']) {
    const src = fs.readFileSync(path.join(ROOT, 'lib', 'llm', f), 'utf8')
    const selects = [...callArgs(src, 'selectNextModel'), ...callArgs(src, 'deps.select')]
    assert.ok(selects.length >= 1, `${f} selects a model`)
    for (const a of selects) assert.match(a, /\bdataClass\b/, `${f}: selectNextModel without dataClass`)
  }
})
