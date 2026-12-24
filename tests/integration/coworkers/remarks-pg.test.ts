// "What did the client change in our contract, and answer them": through the tool and the gate, on a real Postgres.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { fileTools } from '../../../lib/coworkers/tools-files'
import { pricedBoq } from '../../coworkers-lab/office-made'
import { contract } from '../../coworkers-lab/remarks-made'
import { asha, filesLab, zoya, type FilesLab } from './files-lab'
import { skip } from './harness'

let l: FilesLab
const NOW = Date.parse('2026-12-24T08:00:00Z')
before(async () => { if (!skip) l = await filesLab((db, office) => fileTools({ db, office, now: () => NOW })) })
after(async () => { if (!skip) await l.t.close() })
interface List { changes: Array<{ id: string; who: string; was: string; now: string }>; comments: Array<{ id: string; answers: Array<{ who: string; when: string; text: string }> }>; more: number; tip?: string }
interface Made { file: string; name: string; holds: string; changed: Array<{ was: string; now: string }> }

test('the list, some accepted and one refused, one answered: a new file; the old one stays as it is', { skip }, async () => {
  const was = await contract()
  const job = await l.begin(asha, [await l.put(asha, 'Contract.docx', was), await l.put(asha, 'BOQ.xlsx', await pricedBoq())])
  const r = await l.done<List>(asha, job, 'remarks.list', { file: 'f1', from: 0 })
  assert.deepEqual([r.changes.length, r.comments.length, r.more], [8, 2, 0])
  assert.deepEqual([r.changes[0]!.was, r.changes[0]!.now, r.changes[1]!.now], ['30', '45', 'सुरक्षा राशि 5% होगी।'])
  const none = { refuse: [], answers: [], remove_comments: [] }
  const s = await l.done<Made>(asha, job, 'remarks.settle', { file: 'f1', name: 'Contract settled', accept: ['k1', 'k2'], refuse: ['k3'], answers: [{ comment: 'c1', text: '45 days is fine.', close: true }], remove_comments: [] })
  assert.match(s.holds, /^4 settled, 5 tracked changes left open, everything else as it was in f1/)
  assert.deepEqual(s.changed.map((c) => c.now), ['accepted', 'accepted', 'refused', 'answered: 45 days is fine.; marked as done'])
  const after_ = await l.done<List>(asha, job, 'remarks.list', { file: s.file, from: 0 })
  assert.deepEqual([after_.changes.length, after_.comments[0]!.answers.at(-1)], [5, { who: 'Forge coworker', when: '2026-12-24T08:00:00Z', text: '45 days is fine.' }])
  assert.ok((await l.bytesOf(job, 'f1')).equals(was))
  assert.match(await l.failed(asha, job, 'remarks.list', { file: 'f2', from: 0 }), /only-word-files-have-this/)
  assert.match(await l.failed(asha, job, 'remarks.settle', { file: 'f1', name: 'x', accept: [], ...none, answers: [{ comment: 'c1', text: null, close: false }] }), /nothing-to-do/)
  assert.notEqual((await l.act(zoya, job, 'remarks.list', { file: 'f1', from: 0 })).status, 'done')
})
