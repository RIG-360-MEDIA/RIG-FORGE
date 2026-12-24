// The card of a list others read: rows under the names of their columns, and nothing a yes covers is left out.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { registerShown } from '../../../components/coworkers/registerCard'

const put = { register: 'Tenders 2027', how: 'change', columns: ['Tender', 'Fee', 'Closes'], rows: [['Bus stand', 300000, null]], source: 'https://tenders.example/7', stand: 'abc' }

test('a row stands under its columns, and what is not named stays as it is', () => {
  assert.deepEqual(registerShown('putshared', put), { List: 'Tenders 2027', 'What happens': 'Change rows that are there', Rows: [{ Tender: 'Bus stand', Fee: 300000, 'Stays as it is': 'Closes' }], 'Where it is from': 'https://tenders.example/7' })
  assert.deepEqual((registerShown('putshared', { ...put, how: 'add' })!.Rows as unknown[])[0], { Tender: 'Bus stand', Fee: 300000, Empty: 'Closes' })
})
test('what does not fit is shown as it came, only without the mark of the program', () => {
  const { stand: _s, ...plain } = put
  for (const odd of [{ rows: [['Bus stand']] }, { columns: ['Fee', 'Fee', 'Fee'] }, { columns: ['Tender', 'Stays as it is', 'Closes'] }, { rows: 'all' }]) assert.deepEqual(registerShown('putshared', { ...put, ...odd }), { ...plain, ...odd })
  assert.equal(registerShown('putshared', { ...put, extra: 5 })!.extra, 5)
  assert.equal(registerShown('putshared', null), null)
})
test('a new list says who can read it and what its columns hold', () => {
  const share = { name: 'Drawings', columns: [{ name: 'Drawing', kind: 'text', key: true }, { name: 'Sent', kind: 'date', key: false }], for: 'project', project: 'lake' }
  assert.deepEqual(registerShown('share', share), { List: 'Drawings', 'Who can read it': 'Everybody with the project', Columns: ['Drawing: words. A row is known by it', 'Sent: a date'] })
  assert.equal(registerShown('share', { ...share, for: 'town' })!.project, 'lake')
  assert.deepEqual(registerShown('share', { ...share, columns: [{ name: 'Drawing' }] }), { ...share, columns: [{ name: 'Drawing' }] })
  assert.deepEqual(registerShown('back', { register: 'r1', name: 'Drawings', step: 's1', rows: 2 }), { List: 'Drawings', 'Rows put back': 2 })
})
