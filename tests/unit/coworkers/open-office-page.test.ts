// Offices put their forms and checklists on the web as Word and Excel files. They are read as they are, in the locked box.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'

import { boxOf } from '../../../lib/coworkers/file-kinds'
import { Office } from '../../../lib/coworkers/office'
import { pageOpener, type Fetcher, type PdfReader } from '../../../lib/coworkers/open-page'

const office = new Office({ box: path.resolve('coworkers/office/box.mjs'), readable: ['coworkers/office', 'node_modules', 'lib/fonts'].map((p) => path.resolve(p, '*')) })
const asked: string[] = []
const readPdf: PdfReader = async (bytes, signal, type = 'pdf') => {
  asked.push(type)
  const r = await office.open({ do: 'read', type: boxOf(type), bytes }, signal)
  return r.ok ? { ok: true, text: String(r.value.text ?? ''), notes: [] } : r
}
const made = async (type: 'word' | 'excel', spec: unknown): Promise<Buffer> => {
  const r = await office.open({ do: 'make', type, spec })
  assert.ok(r.ok, JSON.stringify(r).slice(0, 200))
  return Buffer.from(r.value.bytes as Uint8Array)
}
const at = 'https://fire.example.gov.in/files/1_procedure.docx'
const opened = (body: Buffer, type: string, reader: PdfReader | undefined = readPdf) => {
  const fetcher: Fetcher = async (url) => ({ url, status: 200, headers: { 'content-type': type }, body })
  return pageOpener({ fetcher, readPdf: reader, usable: () => true })(at, new AbortController().signal)
}

test('a Word file on a web page is read, whatever the server calls it', { timeout: 60_000 }, async () => {
  const word = await made('word', { title: 'Papers for a fire NOC', blocks: [{ kind: 'heading', level: 1, text: 'Papers' }, { kind: 'list', numbered: true, items: ['Form B', 'Two sets of plans'] }] })
  for (const type of ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream', 'text/html']) {
    const p = await opened(word, type)
    assert.match(p.text, /Papers[\s\S]*Form B[\s\S]*Two sets of plans/)
    assert.deepEqual([p.title, p.kind, asked.at(-1)], ['1_procedure.docx', 'page', 'docx'])
  }
})

test('a ZIP file, a picture, a broken file, and any file where no box is there: still refused in plain words', async () => {
  const zip = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(3000, 7)])
  await assert.rejects(opened(zip, 'application/zip'), /not-a-text-page/)
  await assert.rejects(opened(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]), 'image/png'), /not-a-text-page/)
  const broken = Buffer.concat([Buffer.from('PK\u0003\u0004word/document.xml'), Buffer.alloc(3000, 7)])
  await assert.rejects(opened(broken, 'application/octet-stream'), (e: Error) => /^[a-z-]+$/.test(e.message))
  const word = await made('word', { title: 'x', blocks: [{ kind: 'text', text: 'y' }] })
  await assert.rejects(pageOpener({ fetcher: async (url) => ({ url, status: 200, headers: { 'content-type': 'application/msword' }, body: word }), usable: () => true })(at, new AbortController().signal), /not-a-text-page/)
})

test('a text page that begins with the same letter as a packed file is still a text page', async () => {
  assert.equal((await opened(Buffer.from('Plans in two sets.'), 'text/plain')).text, 'Plans in two sets.')
})
