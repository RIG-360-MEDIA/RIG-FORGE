// Plan ST5.06.02: mode choice and the shape of each mode (shape tests 100% pass).
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { chooseMode, renderCaseTable, stripNoAnswerToken, type CaseRow } from '../../../lib/rag/answer-v2/answer-modes'
import { buildModeAnswerMessages } from '../../../lib/rag/answer-v2/mode-prompt'

test('ST5.06.02: the mode is chosen in code', () => {
  assert.equal(chooseMode({ questionClass: 'table_rule', sufficient: false }), 'informed_abstention')
  assert.equal(chooseMode({ questionClass: 'table_rule', sufficient: true }), 'direct')
  assert.equal(chooseMode({ questionClass: 'table_rule', sufficient: true, allCases: true }), 'case_table')
  assert.equal(chooseMode({ questionClass: 'ambiguous', sufficient: true }), 'case_table')
  assert.equal(chooseMode({ questionClass: 'ambiguous', sufficient: true, clarifyAvailable: true }), 'clarify')
  assert.equal(chooseMode({ questionClass: 'calculation', sufficient: true }), 'direct')
})

const rows: CaseRow[] = [
  { label: 'plot up to 150 sq m', values: [{ label: 'FAR', value: '1.75' }, { label: 'Ground coverage', value: '65%' }], source: { document: 'MDDA Bylaws 2025.pdf', page: 13, status: 'notified, current', cite: 1 } },
  { label: 'plot 150-250 sq m', values: [{ label: 'FAR', value: '1.6' }], source: { document: 'MDDA Bylaws 2025.pdf', status: 'notified, current', cite: 2 } },
]

test('ST5.06.02: case table names the missing parameter; one row per case; source with page and status', () => {
  const t = renderCaseTable(rows, { missingParameter: 'the plot area' })
  const lines = t.split('\n')
  assert.match(lines[0]!, /depends on the plot area/)
  assert.equal(lines[2], '| Case | FAR | Ground coverage | Source |')
  assert.equal(lines[4], '| plot up to 150 sq m | 1.75 | 65% | MDDA Bylaws 2025.pdf, p. 13, notified, current [1] |')
  assert.equal(lines[5], '| plot 150-250 sq m | 1.6 | - | MDDA Bylaws 2025.pdf, notified, current [2] |')
  assert.equal(renderCaseTable([]), '')
})

test('ST5.06.02: Hindi case table', () => {
  const t = renderCaseTable(rows, { missingParameter: 'प्लॉट का क्षेत्रफल', hindi: true })
  assert.match(t, /उत्तर प्लॉट का क्षेत्रफल पर निर्भर/)
  assert.match(t, /\| स्थिति \| FAR/)
  assert.match(t, /पृष्ठ 13/)
})

test('ST5.06.02 / gap D5: the NOT_IN_DOCUMENTS token never reaches the user', () => {
  assert.equal(stripNoAnswerToken('NOT_IN_DOCUMENTS'), '')
  assert.equal(stripNoAnswerToken('The FAR is 1.5 [1]. NOT_IN_DOCUMENTS'), 'The FAR is 1.5 [1].')
})

const base = {
  passages: [{ fileName: 'MDDA Bylaws 2025.pdf' }, { fileName: 'Draft_2017.pdf' }],
  state: 'Uttarakhand',
  history: [],
  orgName: 'Acme',
  subject: 'building bylaws',
  passagesText: '[1] MDDA Bylaws 2025.pdf\n<passage>FAR 1.5</passage>',
  untrustedRule: 'UNTRUSTED',
  calculator: false,
}

test('ST5.06.02: each mode names its shape; no NOT_IN_DOCUMENTS caution; authority block present', () => {
  const shapes = { direct: /SHAPE: direct answer/, case_table: /SHAPE: case table/, premise_correction: /SHAPE: premise correction/, informed_abstention: /SHAPE: informed abstention/, clarify: /SHAPE: one clarifying question/ } as const
  for (const [mode, re] of Object.entries(shapes)) {
    const m = buildModeAnswerMessages({ ...base, question: 'FAR for 200 sq m residential in Dehradun', questionClass: 'table_rule', mode: mode as keyof typeof shapes })
    const sys = String(m[0]!.content)
    assert.match(sys, re, mode)
    assert.doesNotMatch(sys, /NOT_IN_DOCUMENTS/)
    assert.match(sys, /AUTHORITY ORDER/)
    assert.match(sys, /1\. \[1\] \[notified, current, Uttarakhand\]/)
    assert.equal(m[m.length - 1]!.content, 'FAR for 200 sq m residential in Dehradun')
  }
})

test('ST5.06.02 + S5.08: with the calculator on, the model is told to write calc blocks, not arithmetic', () => {
  const on = String(buildModeAnswerMessages({ ...base, calculator: true, question: 'q', questionClass: 'calculation', mode: 'direct' })[0]!.content)
  const off = String(buildModeAnswerMessages({ ...base, calculator: false, question: 'q', questionClass: 'calculation', mode: 'direct' })[0]!.content)
  assert.match(on, /```calc/)
  assert.doesNotMatch(off, /```calc/)
})

test('ST5.06.02: the mode prompt is shorter than the single-exit prompt budget (about 1/3 of it)', () => {
  const sys = String(buildModeAnswerMessages({ ...base, question: 'q', questionClass: 'fact', mode: 'direct' })[0]!.content)
  const fixed = sys.slice(0, sys.indexOf('--- PASSAGES ---'))
  assert.ok(fixed.length < 4000, `${fixed.length} chars of fixed instructions`)
})
