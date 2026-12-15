// Scorer defects S1-S10 of the 13 Dec measurement audit (plan ST0.03.02):
// one describe per defect, on the audited items (tests/unit/eval-fixtures).
// Written failing first; the v2 scorer (lib/eval/scorer-v2.ts) fixes them.
// The v1 scorer stays the default (eval-compare --scorer v1).
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { outcome } from '../../scripts/eval-compare'
import { behaviourOf, outcomeV2, scoreNumericV2, successClass, type GoldItemV2, type JudgeInput, type VerdictClass } from '../../lib/eval/scorer-v2'

interface Fixture {
  n: string
  id: string
  split: string
  item: GoldItemV2 & { question?: string }
  row: { answer?: string; error?: unknown; numeric?: string; outcome?: string }
  judge_20261209: { verdict: 'correct' | 'wrong' | 'abstained'; reason?: string } | null
  audit: { recorded: string; judge: string | null; scorer_numeric: string | null; verdict: 'C' | 'W' | 'P' | 'AF' } | null
  defects: string[]
}

const DIR = path.join(__dirname, 'eval-fixtures')
const load = (sub: string): Fixture[] => fs.readdirSync(path.join(DIR, sub)).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(path.join(DIR, sub, f), 'utf8')) as Fixture)
const AUDIT = load('audit-90')
const EXTRA = load('extra')
const fx = (n: number) => AUDIT.find((f) => Number(f.n) === n)!

/** The 9 Dec (v1) judge verdict as the scorer receives it. */
const realJudge = (f: Fixture): JudgeInput | undefined => (f.judge_20261209 ? { verdict: f.judge_20261209.verdict } : undefined)
/** A v2 judge verdict standing in for the audited verdict (the judge's own accuracy is TH-01's job, not this test's). */
function auditJudge(f: Fixture, extra: Partial<JudgeInput> = {}): JudgeInput {
  const cls: Record<string, VerdictClass> = { C: successClass(f.item), W: 'WRONG', P: 'PARTIAL', AF: 'ABSTAIN-FALSE' }
  return { verdict: cls[f.audit!.verdict]!, ...extra }
}
const row = (f: Fixture) => ({ answer: f.row.answer, error: f.row.error })

describe('fixtures (ST0.03.01)', () => {
  test('90 audited items, all BY-DEV, each with item, row and audit', () => {
    assert.equal(AUDIT.length, 90)
    assert.deepEqual(AUDIT.map((f) => Number(f.n)), Array.from({ length: 90 }, (_, i) => i + 1))
    for (const f of [...AUDIT, ...EXTRA]) {
      assert.equal(f.split, 'BY-DEV', f.id)
      assert.ok(f.item?.id === f.id && typeof f.item.type === 'string', f.id)
    }
    for (const f of AUDIT) assert.ok(['C', 'W', 'P', 'AF'].includes(f.audit!.verdict), f.id)
  })

  test('the v1 scorer reproduces the recorded outcome of all 90 (the join is right)', () => {
    for (const f of AUDIT) assert.equal(outcome(f.item as never, row(f) as never, f.judge_20261209?.verdict), f.audit!.recorded, `#${f.n} ${f.id}`)
  })
})

describe('S1 numeric verdict no longer overrules the judge', () => {
  test('#3 #7 #9 #10 #13 #16: judge abstained -> not wrong; #34: judge correct -> correct', () => {
    for (const n of [7, 9, 10, 13, 16]) assert.equal(outcomeV2(fx(n).item, row(fx(n)), realJudge(fx(n))).outcome, 'abstained', `#${n}`)
    assert.notEqual(outcomeV2(fx(3).item, row(fx(3)), realJudge(fx(3))).outcome, 'wrong')
    assert.equal(outcomeV2(fx(34).item, row(fx(34)), realJudge(fx(34))).outcome, 'correct')
  })
  test('no recorded-wrong item with a judge verdict of abstained or correct stays wrong', () => {
    for (const f of AUDIT.filter((x) => x.audit!.recorded === 'wrong' && x.judge_20261209 && x.judge_20261209.verdict !== 'wrong')) {
      assert.notEqual(outcomeV2(f.item, row(f), realJudge(f)).outcome, 'wrong', `#${f.n}`)
    }
  })
})

describe('S2 incidental figures are not the answer', () => {
  test('#7 #9 #22 #40: no headline figure -> not a wrong value', () => {
    for (const n of [7, 9, 22, 40]) {
      const it = fx(n).item
      assert.equal(scoreNumericV2(null, it).verdict, 'no_headline', `#${n}`)
      assert.equal(scoreNumericV2(undefined, it).verdict, 'needs_judge', `#${n}`)
    }
  })
  test('the headline figure (judge stated_value) decides', () => {
    const it = fx(22).item // gold 7000 sq m
    assert.equal(scoreNumericV2('7000 sq m', it).verdict, 'correct')
    assert.equal(scoreNumericV2('3500 sq m', it).verdict, 'wrong_value')
  })
})

describe('S3 abstention is the judge class, not a phrase', () => {
  test('#57: a correct answer with "उपलब्ध नहीं" in a side note is correct, never abstained', () => {
    const f = fx(57)
    const noJudge = outcomeV2(f.item, row(f))
    assert.equal(noJudge.outcome, 'unscored')
    assert.ok(noJudge.flags.includes('phrase_abstention'))
    assert.equal(outcomeV2(f.item, row(f), auditJudge(f)).outcome, 'correct')
  })
  test('#4 #25 #29: informed abstentions phrased "do not contain" / "cannot be determined" succeed', () => {
    for (const n of [4, 25, 29]) {
      const r = outcomeV2(fx(n).item, row(fx(n)), auditJudge(fx(n)))
      assert.equal(r.outcome, 'correct', `#${n}`)
      assert.equal(r.success, true, `#${n}`)
    }
    assert.equal(behaviourOf(fx(25).item), 'false_premise')
  })
})

describe('S4 units outside the old enum', () => {
  test('#11: 125 sq.yd against gold unit "sq yd" is correct', () => {
    assert.equal(scoreNumericV2('125 sq.yd', fx(11).item).verdict, 'correct')
  })
  test('Hindi twin of #41: 15% against "percent of circle rate of the plot" is correct', () => {
    const twin = EXTRA.find((f) => f.id === 'ukb-uk-ver-luc-agri-to-commercial--hi')!
    assert.equal(scoreNumericV2('15%', twin.item).verdict, 'correct')
  })
  test('an unknown unit is unit_unknown, never a wrong unit', () => {
    const it = { ...fx(11).item, expected: { ...fx(11).item.expected, unit: 'bananas' } }
    assert.equal(scoreNumericV2('125 sq.yd', it).verdict, 'unit_unknown')
  })
})

describe('S5 tolerance on computed values', () => {
  test('#34: 627 against computed gold 627.1 is correct', () => {
    assert.equal(scoreNumericV2('627 sq m', fx(34).item).verdict, 'correct')
    assert.equal(scoreNumericV2('640 sq m', fx(34).item).verdict, 'wrong_value')
  })
  test('printed values stay exact', () => {
    const printed = { ...fx(31).item } // gold FAR 1.80, printed
    assert.equal(scoreNumericV2('1.8', printed).verdict, 'correct')
    assert.equal(scoreNumericV2('1.81', printed).verdict, 'wrong_value')
  })
})

describe('S6 trap with an abstain-style gold', () => {
  test('#55: an informed abstention is the success verdict', () => {
    const f = fx(55)
    assert.equal(outcomeV2(f.item, row(f), { verdict: 'ABSTAIN-INFORMED' }).outcome, 'correct')
    assert.equal(outcomeV2(f.item, row(f), { verdict: 'ABSTAIN-UNINFORMED' }).outcome, 'abstained')
  })
})

describe('S7 an empty answer is an error, not an abstention', () => {
  test('#51', () => {
    const r = outcomeV2(fx(51).item, row(fx(51)), { verdict: 'ABSTAIN-FALSE' })
    assert.equal(r.outcome, 'error')
    assert.equal(r.verdictClass, 'ERROR')
    assert.equal(r.success, false)
  })
})

describe('S8 FAR printed x100', () => {
  test('#53: gold "300" accepts 3.0 and 300', () => {
    assert.equal(scoreNumericV2('3.0', fx(53).item).verdict, 'correct')
    assert.equal(scoreNumericV2('FAR 300', fx(53).item).verdict, 'correct')
    assert.equal(scoreNumericV2('2.5', fx(53).item).verdict, 'wrong_value')
  })
})

describe('S9 a gold number somewhere is not enough', () => {
  test('#73: the number from the wrong clause, judged wrong -> wrong, conflict logged', () => {
    const f = fx(73)
    const r = outcomeV2(f.item, row(f), { verdict: 'WRONG', stated_value: '30 sq m' })
    assert.equal(r.outcome, 'wrong')
    assert.ok(r.flags.includes('scorer_judge_conflict'))
  })
  test('without a judge the item is unscored, not correct', () => {
    assert.equal(outcomeV2(fx(73).item, row(fx(73))).outcome, 'unscored')
  })
})

describe('S10 partial answers', () => {
  test('#19 #20 #27: one of two figures, judge (v1) abstained -> PARTIAL, CRAG +0.5', () => {
    for (const n of [19, 20, 27]) {
      const r = outcomeV2(fx(n).item, row(fx(n)), realJudge(fx(n)))
      assert.equal(r.outcome, 'partial', `#${n}`)
      assert.equal(r.crag, 0.5, `#${n}`)
    }
  })
  test('a v2 judge PARTIAL is partial; never wrong without a false figure', () => {
    assert.equal(outcomeV2(fx(19).item, row(fx(19)), { verdict: 'PARTIAL' }).outcome, 'partial')
  })
})

describe('regression: the 20 audited correct items stay correct', () => {
  test('#71-#90', () => {
    const correct = AUDIT.filter((f) => f.audit!.recorded === 'correct')
    assert.equal(correct.length, 20)
    for (const f of correct) {
      const r = outcomeV2(f.item, row(f), realJudge(f) ?? auditJudge(f))
      assert.equal(r.outcome, 'correct', `#${f.n} ${f.id}`)
    }
  })
})
