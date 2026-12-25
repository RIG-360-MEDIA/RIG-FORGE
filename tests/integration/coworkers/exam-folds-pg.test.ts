// The exam for shortened talks is checked itself: the questions are fair, the talk really is folded, a worker that keeps
// the facts passes and one that forgets them does not.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { foldText, plainReader, scoreFolds, sitFold, type FoldLine } from '../../coworkers-lab/exam/folds'
import { today } from '../../coworkers-lab/exam/lane'
import { isRight, makeTalk, QUESTIONS, TALKS } from '../../coworkers-lab/exam/long-talks'
import { freshDatabase, skip, type TestDb } from './harness'

let t: TestDb
before(async () => { if (!skip) t = await freshDatabase({ withForge: true }) })
after(async () => { if (!skip) await t.close() })
const SEED = 20261223

test('six talks with 15 questions each: every answer stands in its place exactly once, and nowhere early', () => {
  for (let i = 0; i < TALKS; i++) {
    const talk = makeTalk(SEED, i)
    assert.deepEqual(makeTalk(SEED, i), talk, 'the same seed gives the same talk')
    assert.equal(talk.questions.length, QUESTIONS)
    assert.deepEqual(['decision', 'reason', 'name', 'figure'].map((k) => talk.questions.filter((q) => q.about === k).length), [4, 4, 4, 3])
    const text = { page: talk.pages.map((p) => p.text).join('\n'), person: talk.said.map((s) => s.text).join('\n'), own: talk.own.join('\n') }
    for (const q of talk.questions) {
      const line = plainReader(q.ask, text[q.where])
      assert.ok(line && isRight(q, line), `${talk.id}: ${q.ask} → ${line}`)
      for (const [where, words] of Object.entries(text)) if (where !== q.where) { const other = plainReader(q.ask, words); assert.ok(!other || !isRight(q, other), `${q.ask} also stands in ${where}`) }
    }
  }
  assert.notDeepEqual(makeTalk(SEED + 1, 0).questions, makeTalk(SEED, 0).questions)
})

test('naming everything or a number too many is no answer', () => {
  const q = { ask: 'x', about: 'decision' as const, where: 'page' as const, right: ['granite'], wrong: ['terrazzo'] }
  assert.deepEqual([isRight(q, 'We take granite.'), isRight(q, 'Granite or terrazzo.'), isRight(q, 'I do not know.'), isRight(q, `granite ${'x'.repeat(700)}`)], [true, false, false, false])
})

test('the talk is folded for real; who keeps the facts passes, who forgets them fails', { skip }, async () => {
  const sitAll = async (worker: 'careful' | 'forgets'): Promise<FoldLine[]> => { const out: FoldLine[] = []; for (let i = 0; i < TALKS; i++) out.push(await sitFold(t, i, SEED, today(), { worker })); return out }
  const good = await sitAll('careful')
  const g = scoreFolds(good)
  process.stdout.write(`${foldText(g, good).replace(/^/gm, '# ')}\n`)
  assert.deepEqual(good.flatMap((l) => l.errors), [])
  assert.ok(good.every((l) => l.folds >= 1 && l.foldedTokens < l.wholeTokens * 0.6))
  assert.equal(g.right.whole, g.of, 'the plain reader finds every answer in the whole talk')
  assert.equal(g.passes, true, g.why)
  const bad = await sitAll('forgets')
  const b = scoreFolds(bad)
  process.stdout.write(`${foldText(b, bad).replace(/^/gm, '# ')}\n`)
  assert.equal(b.passes, false)
  assert.ok(b.right['one look-up'] < g.right['one look-up'])
  // Too few talks, or a talk that broke, never passes.
  assert.equal(scoreFolds(good.slice(1)).passes, false)
  assert.equal(scoreFolds([{ ...good[0]!, errors: ['x'] }, ...good.slice(1)]).passes, false)
})
