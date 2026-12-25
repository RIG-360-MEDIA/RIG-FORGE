// The look at a finished file, the way a coworker goes: through the tool and the gate. In a changed file only what is new.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { fileTools } from '../../../lib/coworkers/tools-files'
import { para, run, wordFile } from '../../coworkers-lab/office-made'
import { asha, filesLab, type FilesLab } from './files-lab'
import { skip } from './harness'

let lab: FilesLab
before(async () => { if (!skip) lab = await filesLab((db, office) => fileTools({ db, office })) })
after(async () => { if (!skip) await lab.t.close() })
type Out = { faults: string[]; next?: string }
const BREAK = para('<w:r><w:br w:type="page"/></w:r>')

test('a made file with an empty page says so, with what to do next', { skip }, async () => {
  const j = await lab.begin(asha, [])
  const spec = (blocks: unknown[]): unknown => ({ name: 'रिपोर्ट', title: 'Report', letterhead: null, blocks })
  const bad = await lab.done<Out>(asha, j, 'docs.word', spec([{ kind: 'text', text: 'First part of it.' }, { kind: 'page-break' }, { kind: 'page-break' }, { kind: 'text', text: 'Last part of it.' }]))
  assert.deepEqual(bad.faults, ['there is an empty page in it: two page breaks follow each other'])
  assert.match(bad.next ?? '', /Look at each fault/)
  assert.deepEqual((await lab.done<Out>(asha, j, 'docs.word', spec([{ kind: 'text', text: 'First part of it.' }, { kind: 'page-break' }, { kind: 'text', text: 'Last part of it, now right.' }]))).faults, [])
})

test('in somebody’s own file, what was so before is not told as a fault of the change', { skip }, async () => {
  const f = await lab.put(asha, 'form.docx', await wordFile({ body: para(run('Rate: 450')) + BREAK + BREAK + para(run('Pale', '<w:color w:val="FFFFFF"/>')) }))
  const j = await lab.begin(asha, [f])
  const r = await lab.done<Out>(asha, j, 'docs.change', { file: 'f1', name: 'Form 2', changes: [{ do: 'words', was: '450', now: '460', place: null, all: false }] })
  assert.equal(r.faults.some((x) => /empty page|cannot be read/.test(x)), false, JSON.stringify(r.faults))
})
