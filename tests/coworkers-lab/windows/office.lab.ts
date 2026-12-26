// The real Word and Excel of this PC, on a hidden desktop, with made-up files. Skipped where they are not installed, and
// while the person has one of them open: a second start would open the file in their window.
//   node --import tsx --test tests/coworkers-lab/windows/office.lab.ts
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { Lab, sleep, type Control, type Look } from './lab'

const OFFICE = 'C:\\Program Files\\Microsoft Office\\root\\Office16\\'
const open = existsSync(`${OFFICE}WINWORD.EXE`) ? execFileSync('tasklist', { encoding: 'utf8' }) : 'winword.exe'
const skip = /winword\.exe|excel\.exe/i.test(open)
type Seen = Look & { filled: Record<string, string> }
let l: Lab
let w = 0
const look = async (): Promise<Seen> => (await l.look(w)) as Seen
async function start(id: string, exe: string, file: string, title: RegExp): Promise<void> {
  assert.equal((await l.open([{ id, path: OFFICE + exe, level: 'full' }])).ok, true)
  assert.equal((await l.ask({ do: 'start', program: id, file })).ok, true)
  w = await l.window(title, 60_000)
  for (let i = 0; i < 20; i++) { if ((await look()).items.length > 100) return; await sleep(500) }
}
/** For about a second after a cell is filled in, Excel turns a button of its title bar off and on. Until then a press is rightly refused as "changed". */
async function calm(): Promise<Seen> {
  let k = await look()
  for (let [same, i] = [0, 0]; same < 3 && i < 40; i++) { await sleep(400); const now = await look(); same = now.seen === k.seen ? same + 1 : 0; k = now }
  return k
}
const at = (k: Seen, c: Control | undefined) => { assert.ok(c); return { window: w, key: c.key, seen: k.seen } }

before(() => { if (!skip) l = new Lab() })
beforeEach(() => { if (!skip) l.clear() })
after(() => { if (!skip) l.clean() })

test('Excel: a cell is filled in and shows on the card; a formula is refused; Save with a yes writes the file', { skip, timeout: 180_000 }, async () => {
  const file = path.join(l.folder, 'Rates.csv')
  writeFileSync(file, 'Item,Rate\r\nCement,400\r\nSteel,62000\r\nBoth,=B2+B3\r\n')
  await start('excel', 'EXCEL.EXE', file, /^Rates/)
  let k = await look()
  const b2 = (x: Seen) => x.items.find((i) => i.name === 'B2')
  assert.equal((await l.ask({ do: 'type', ...at(k, b2(k)), text: '=1+1' })).why, 'formula')
  assert.equal((await l.ask({ do: 'type', ...at(k, b2(k)), text: '450' })).ok, true)
  k = await look()
  assert.equal((await l.ask({ do: 'type', ...at(k, k.items.find((i) => i.name === 'B4')), text: '1' })).why, 'formula-there')
  assert.equal(k.filled.B4, '62450', 'the book itself has the new figure, and counts with it')
  k = await calm()
  assert.deepEqual([k.filled.A1, k.filled.A2, k.filled.B2, k.filled.B3], ['Item', 'Cement', '450', '62000'])
  assert.match(readFileSync(file, 'utf8'), /Cement,400/, 'nothing is saved yet')
  const save = k.items.find((i) => i.name === 'Save' && i.role === 'button')
  assert.equal((await l.ask({ do: 'press', ...at(k, save) })).why, 'needs-a-yes')
  const done = await l.ask({ do: 'press', ...at(k, save), approved: true })
  assert.deepEqual([done.ok, done.why, done.result], [true, undefined, { pressed: 'Save', now: 'saved' }])
  for (let i = 0; i < 40 && !/450/.test(readFileSync(file, 'utf8')); i++) await sleep(250)
  assert.match(readFileSync(file, 'utf8'), /Cement,450/)
})

test('Word: one place of an open letter changes, a line is added at the end, and the rest stays', { skip, timeout: 180_000 }, async () => {
  const file = path.join(l.folder, 'Letter.rtf')
  writeFileSync(file, '{\\rtf1\\ansi Dear Sir,\\par the \\b fee\\b0  is 500, not 5000.\\par Yes, yes.\\par}')
  await start('word', 'WINWORD.EXE', file, /^Letter/)
  const page = (k: Seen) => k.items.find((i) => i.role === 'document')
  const write = async (find: string | null, text: string) => { const k = await look(); return l.ask({ do: 'write', ...at(k, page(k)), find, text }) }
  assert.equal((await write('500', '600')).why, 'words-found-more-than-once')
  assert.equal((await write('Dear Madam', 'x')).why, 'words-not-found')
  for (const bad of ['a\u0000b', 'a\u001bb', 'x'.repeat(20_001)]) assert.equal((await write('is 500,', bad)).why, 'bad-text')
  assert.equal((await write('is 500,', 'is 600,')).ok, true)
  assert.equal((await write(null, 'Yours,\nAsha')).ok, true)
  const now = Object.values((await look()).filled).find((v) => v.startsWith('Dear Sir'))
  assert.equal(now, 'Dear Sir,\nthe fee is 600, not 5000.\nYes, yes.\nYours,\nAsha')
})
