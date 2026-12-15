// Plan ST5.06.01 (HARD for S5.06): 6 authority cases. notified > draft; state > national > BIS model; current > superseded.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { authorityBlock, authorityOf, authorityOrder, type AuthorityPassage } from '../../../lib/rag/answer-v2/authority'

const first = (ps: AuthorityPassage[], state?: string) => authorityOrder(ps, state)[0]!.n

test('1. state adoption beats the BIS model copy for the same state', () => {
  const ps = [
    { fileName: 'Uttarakhand Standardized Development and Building Regulations 2023.pdf', year: 2023 },
    { fileName: 'MDDA Building Bye-laws 2025.pdf', year: 2025 },
  ]
  assert.equal(authorityOf(ps[0]!).scope, 'bis_model')
  assert.equal(first(ps), 2)
})

test('2. a notified bylaw beats the 2017 draft, even when the draft is newer in the list', () => {
  const ps = [{ fileName: 'Draftbuildingrules8092017.pdf', year: 2017 }, { fileName: 'UK Building Bylaws 2011.pdf', year: 2011 }]
  assert.equal(authorityOf(ps[0]!).status, 'draft')
  assert.equal(first(ps), 2)
})

test('3. the current edition beats a superseded one', () => {
  const ps = [{ fileName: 'UP Bylaws 2008.pdf', year: 2008, superseded: true }, { fileName: 'UP Bylaws 2025.pdf', year: 2025 }]
  assert.equal(first(ps), 2)
  assert.equal(authorityOf(ps[0]!).edition, 'superseded')
})

test('4. state bylaws beat the NBC', () => {
  const ps = [{ fileName: 'NBC 2016 Volume 1.pdf', year: 2016 }, { fileName: 'GNIDA Building Regulations 2010.pdf', year: 2010 }]
  assert.equal(authorityOf(ps[0]!).scope, 'national')
  assert.equal(first(ps), 2)
})

test('5. a draft by registry status (not by file name) ranks below a notified one', () => {
  const ps = [{ fileName: 'Bylaws 2026.pdf', docStatus: 'draft', year: 2026 }, { fileName: 'Bylaws 2019.pdf', docStatus: 'notified', year: 2019 }]
  assert.equal(first(ps), 2)
})

test('6. equal authority: the newer year first; ties keep retrieval order', () => {
  assert.equal(first([{ fileName: 'GO 2019.pdf', year: 2019 }, { fileName: 'GO 2022.pdf', year: 2022 }]), 2)
  assert.deepEqual(authorityOrder([{ fileName: 'A.pdf' }, { fileName: 'B.pdf' }]).map((e) => e.n), [1, 2])
})

test('ST5.06.01: labels go in the context block, passage numbers unchanged', () => {
  const block = authorityBlock([{ fileName: 'Draft_Bylaws_2025.pdf' }, { fileName: 'MDDA Bylaws 2025.pdf' }], 'Uttarakhand')
  assert.match(block, /1\. \[2\] \[notified, current, Uttarakhand\]/)
  assert.match(block, /2\. \[1\] \[draft, current, Uttarakhand\]/)
})
