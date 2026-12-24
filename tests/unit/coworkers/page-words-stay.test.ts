// The rule: what a press was answered stays until the next press, whatever the page's own look at the server brings.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

import { makeLastWords } from '../../../components/coworkers/lastWords'

const DIR = path.resolve('components/coworkers')
/** Words of a press. What a look at the server itself could not do is called `lost`, and only that may come and go. */
const PRESS_WORDS = /^set(?:Error|Problem|Said|Note|Stays|Failed)$/

/** Functions that run by themselves again and again: named in a timer, or called by one that is. */
function lookers(file: ts.SourceFile): Map<string, ts.Node> {
  const made = new Map<string, ts.Node>()
  const timers: ts.Node[] = []
  const walk = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const f = ts.isCallExpression(n.initializer) && /useCallback$/.test(n.initializer.expression.getText(file)) ? n.initializer.arguments[0] : n.initializer
      if (f && (ts.isArrowFunction(f) || ts.isFunctionExpression(f))) made.set(n.name.text, f.body)
    }
    if (ts.isFunctionDeclaration(n) && n.name && n.body) made.set(n.name.text, n.body)
    if (ts.isCallExpression(n) && /^(?:window\.)?set(?:Interval|Timeout)$/.test(n.expression.getText(file)) && n.arguments[0]) timers.push(n.arguments[0])
    ts.forEachChild(n, walk)
  }
  walk(file)
  const out = new Map<string, ts.Node>(timers.map((t, i) => [`timer ${i + 1}`, t]))
  const todo = [...timers]
  const calls = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) { const body = made.get(n.expression.text); if (body && !out.has(n.expression.text)) { out.set(n.expression.text, body); todo.push(body) } }
    ts.forEachChild(n, calls)
  }
  while (todo.length > 0) calls(todo.pop()!)
  return out
}
function wipes(name: string, text: string): string[] {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const found: string[] = []
  for (const [who, body] of lookers(file)) {
    const look = (n: ts.Node): void => { if (ts.isCallExpression(n) && PRESS_WORDS.test(n.expression.getText(file))) found.push(`${name}: ${who} ${n.getText(file).slice(0, 60)}`); ts.forEachChild(n, look) }
    look(body)
  }
  return found
}

test('no look at the server touches what a press was answered, on any screen', () => {
  // The fault as it was: found by the same eyes.
  assert.equal(wipes('a.tsx', 'const refresh = useCallback(async () => { setError(null) }, []); const again = async () => { await refresh(); t = setTimeout(() => void again(), 9) }').length, 1)
  assert.equal(wipes('a.tsx', 'const refresh = useCallback(async () => { setLost(null) }, []); setInterval(() => void refresh(), 9)').length, 0)
  const files = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f))
  assert.ok(files.length > 100)
  assert.deepEqual(files.flatMap((f) => wipes(f, readFileSync(path.join(DIR, f), 'utf8'))), [])
})

test('words whose card is gone go to the page, but not once the person has pressed something else', () => {
  const w = makeLastWords()
  const shown: string[] = []
  const over = w.hear((x) => shown.push(x))
  w.press()
  w.keep('This was changed since.')()
  assert.deepEqual(shown, ['This was changed since.'])
  const old = w.keep('Old')
  w.press(); old()
  over()
  w.keep('Nobody listens')()
  assert.deepEqual(shown, ['This was changed since.'])
})

test('everything that runs a press keeps its words that way', () => {
  for (const [f, many] of [['bits.tsx', 2], ['admin-bits.tsx', 1], ['modelBits.tsx', 1]] as const) {
    const text = readFileSync(path.join(DIR, f), 'utf8')
    assert.equal(text.split('const refused = useLastWords(error)').length - 1, many, f)
    // A refusal that comes after its card has gone is said all the same.
    assert.equal(text.split(/[^.\w]refused\((?:words|say\(e\)|wordsOf\(e\))\)/).length - 1, many, f)
  }
  assert.match(readFileSync(path.join(DIR, 'CoworkersDesk.tsx'), 'utf8'), /useHearLastWords\(setError\)/)
})
