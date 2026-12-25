// The numbered list of the coworkers page, without a browser: numbers, what was agreed, and how a button without a
// number is found. The walk itself is tests/coworkers-lab/walk/walk.lab.ts.
import '../../coworkers-lab/plain-ok'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { LAST_DAY, PAGE_CODE, controlsIn, nameOf, pageCode, usedBy, wordsIn } from '../../coworkers-lab/walk/controls'
import { HERE, listText, marksOf, notAgreed, readAgreed, SCENES } from '../../coworkers-lab/walk/lines'
import { walkText } from '../../coworkers-lab/walk/result'
import { gaps } from '../../coworkers-lab/walk/walker'

const lines = SCENES.flatMap((s) => s.lines.map((l) => ({ ...l, scene: s.id })))

test('each number stands once, belongs to its scene, and says where, what to do and what must be there', () => {
  assert.equal(new Set(lines.map((l) => l.n)).size, lines.length)
  for (const l of lines) {
    assert.match(l.n, new RegExp(`^${l.scene}\\d+$`))
    for (const w of [l.way, l.act, l.must]) assert.ok(w.length > 3 && !w.endsWith('.'), `${l.n}: ${w}`)
  }
  assert.deepEqual([...marksOf().keys()].sort(), lines.map((l) => l.n).sort(), 'every number is found in the scene files')
  assert.ok(listText().split('\n').length > 120)
})

test('what a number expects was agreed; a change needs somebody else', () => {
  const open = notAgreed(marksOf(), readAgreed())
  assert.equal(open.length, 0, `\n${open.join('\n')}`)
})

test('a changed, new, lost or used-again number is named', () => {
  const agreed = { note: '', marks: { A1: 'x', A2: 'y' }, gone: { A9: 'left the page' } }
  const said = notAgreed(new Map([['A1', 'z'], ['A3', 'n'], ['A9', 'q']]), agreed)
  assert.equal(said.length, 4)
  assert.match(said[0]!, /A1: what is expected was changed/)
  assert.match(said[1]!, /A3 is new/)
  assert.match(said[2]!, /A9 was used before/)
  assert.match(said[3]!, /A2 is missing/)
})

test('a number given to two things is an error, and a mark changes with what is expected and not with its layout', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'exam-walk-'))
  try {
    mkdirSync(path.join(root, HERE), { recursive: true })
    const put = (file: string, text: string): void => writeFileSync(path.join(root, HERE, file), text)
    put('scene-a.ts', `export const A = [{ n: 'A1', must: 'it opens' }]`)
    const first = marksOf(root).get('A1')
    put('scene-a.ts', `export const A = [{ n: 'A1',\n    must: 'it opens' }]`)
    assert.equal(marksOf(root).get('A1'), first)
    put('scene-a.ts', `export const A = [{ n: 'A1', must: 'it may open' }]`)
    assert.notEqual(marksOf(root).get('A1'), first)
    put('scene-b.ts', `export const B = [{ n: 'A1', must: 'it closes' }]`)
    assert.throws(() => marksOf(root), /A1 is given twice/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('the built app says of each button the same place in the code as the list of all buttons', () => {
  const mark = createRequire(import.meta.url)('../../coworkers-lab/walk/mark-places.cjs') as (this: { resourcePath: string }, code: string) => string
  const { files, controls } = pageCode()
  let seen = 0
  for (const f of [...files].filter((x) => x.endsWith('.tsx'))) {
    const code = readFileSync(path.join(PAGE_CODE, f), 'utf8')
    const marked = mark.call({ resourcePath: path.resolve(PAGE_CODE, f) }, code)
    assert.equal(marked.replace(/ data-walk-at="[^"]+"/g, ''), code, `${f}: nothing else changed`)
    const said = new Set([...marked.matchAll(/<([a-z][\w-]*) data-walk-at="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`))
    for (const c of controls.filter((x) => x.file === f)) { assert.ok(said.has(`${c.tag} ${c.file}:${c.line}:${c.column}`), `${c.file}:${c.line} ${c.text}`); seen++ }
  }
  assert.ok(seen > 300 && seen === controls.length, String(seen))
})

test('every button, box, form and place to drop is found in the code of the page', () => {
  const found = controlsIn('X.tsx', `export const X = () => (<form onSubmit={go} onDrop={d}>
    <textarea onChange={a} onKeyDown={b} onPaste={c} /><button type="submit">Send</button><Other onClick={no} /><details><summary>More</summary></details><a href="/x">File</a><p>text</p></form>)`)
  assert.deepEqual(found.map((c) => [c.tag, c.ways]), [['form', ['submit', 'drop']], ['textarea', ['fill', 'enter', 'paste']], ['button', ['press']], ['summary', ['press']], ['a', ['press']]])
  const code = pageCode()
  assert.ok(code.controls.length > 60 && code.files.has('YesCard.tsx') && code.words.has('New repeating job'))
})

test('what was pressed belongs to the nearest thing that listens, also with two on one line', () => {
  const code = `const X = () => <p><button onClick={a}>One</button><button onClick={b}>Two</button></p>`
  const [one, two] = controlsIn('X.tsx', code)
  const at = (c: { line: number; column: number }) => ({ at: `X.tsx:${c.line}:${c.column}`, tag: 'button' })
  assert.equal(usedBy([one!, two!], 'click', [{ at: 'X.tsx:1:99', tag: 'span' }, at(two!)])?.control, two)
  assert.equal(usedBy([one!, two!], 'click', [at(one!)])?.control, one)
  assert.equal(usedBy([one!, two!], 'paste', [at(one!)]), null)
})

test('a button without a number and a button nobody pressed are both named', () => {
  const src = `const X = () => <p><button onClick={a}>{n}</button><button onClick={b}>New</button></p>; const names = ['Keep it', 'Throw away']`
  const controls = controlsIn('X.tsx', src)
  const code = { files: new Set(['X.tsx']), controls, words: new Set(wordsIn(src)) }
  const [first, second] = controls.map((c) => nameOf(c, 'press')) as [string, string]
  const g = gaps(code, new Map([[first, new Set(['A1'])]]), new Map([[first, new Set(['Keep it', 'Throw away', 'Letters of Asha'])]]), new Map([[first, new Set(['Keep it'])]]))
  assert.deepEqual(g.unused, [second])
  assert.equal(g.untried.length, 1)
  assert.match(g.untried[0]!, /^"Throw away"/)
})

test('what only the core can bring on the screen waits for the core, and is asked for again as soon as it is there', () => {
  const controls = controlsIn('Repeats.tsx', 'const X = () => <input type="date" value={d.endsOn} onChange={a} />')
  const none = new Map<string, Set<string>>()
  assert.deepEqual(gaps({ files: new Set(), controls, words: new Set() }, none, none, none).unused, [])
  assert.equal(gaps({ files: new Set([LAST_DAY]), controls, words: new Set() }, none, none, none).unused.length, 1)
})

test('the result names the number that failed first, and what waits for a missing part', () => {
  const l = { scene: 'S', way: 'here', act: 'press', must: 'it goes', used: [] }
  const text = walkText({ lines: [{ ...l, n: 'A1', state: 'ok', why: '' }, { ...l, n: 'A2', state: 'failed', why: 'nothing came' }, { ...l, n: 'A3', state: 'waits', why: 'New.tsx' }], unused: ['X.tsx:1 press <button>'], untried: [], troubles: [], ok: false })
  assert.match(text, /^1 of 2 things/)
  assert.match(text, /A2 FAILED/)
  assert.match(text, /NO NUMBER uses this: X\.tsx:1/)
  assert.match(text, /New\.tsx \(A3\)/)
})
