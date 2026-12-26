// Filling in real kinds of Windows forms: dropdowns, choices, ticks, long texts, long lists, a clock that never stands
// still, a box in front. The program's own log is the judge, not the helper.
//   node --import tsx --test tests/coworkers-lab/windows/windows-form.lab.ts
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { compile } from '../../../coworkers/windows/build.mjs'
import { Lab, sleep, type Control, type Look } from './lab'

type More = Control & { chosen?: boolean; scrolls?: boolean; more?: number; options?: string[] | null; cell?: boolean }
type Seen = Omit<Look, 'items'> & { items: More[]; filled: Record<string, string>; behind: boolean }
const WPF = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\'
let l: Lab
let w = 0
const by = (k: Seen, name: string, role?: string): More => { const c = k.items.find((i) => i.name === name && (!role || i.role === role)); assert.ok(c, `no "${name}" in ${k.items.map((i) => `${i.role}:${i.name}`).slice(0, 80).join(', ')}`); return c }
const look = async (): Promise<Seen> => (await l.look(w)) as Seen
async function start(id: 'form' | 'wpf', title: RegExp): Promise<Seen> {
  assert.equal((await l.open([{ id, path: path.join(l.dir, `${id}.exe`), level: 'full' }])).ok, true)
  assert.equal((await l.ask({ do: 'start', program: id })).ok, true)
  w = await l.window(title)
  return look()
}
const type = (k: Seen, c: Control, text: string) => l.ask({ do: 'type', window: w, key: c.key, seen: k.seen, text })
const press = (k: Seen, c: Control, approved?: boolean) => l.ask({ do: 'press', window: w, key: c.key, seen: k.seen, approved })
const now = (r: { result?: unknown }): string | null => (r.result as { now: string | null }).now

before(() => {
  l = new Lab()
  compile('tests/coworkers-lab/windows/FakeForm.cs', path.join(l.dir, 'form.exe'), { window: true })
  compile('tests/coworkers-lab/windows/FakeWpf.cs', path.join(l.dir, 'wpf.exe'), { window: true, uses: [`${WPF}PresentationFramework.dll`, `${WPF}PresentationCore.dll`, `${WPF}WindowsBase.dll`, 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\System.Xaml.dll', `${WPF}UIAutomationTypes.dll`] })
})
beforeEach(() => l.clear())
after(() => l.clean())

test('a whole form from one look, while a clock runs in the window; what is sent is what was filled in', async () => {
  const k = await start('form', /Pretend Order/)
  assert.deepEqual([by(k, 'City').options, by(k, 'Kind').options], [['Delhi', 'Gurugram', 'Noida'], ['Office', 'School']])
  await l.poke('clock')
  await sleep(500)
  for (const [name, text, stands] of [['Client', 'Asha Verma', null], ['Fee', '12000', '12,000'], ['Short code', 'abc', 'ABC'], ['City', 'Noida', null], ['Kind', 'Hospital', null]] as const) {
    const r = await type(k, by(k, name), text)
    assert.deepEqual([r.ok, r.why, r.ok && now(r)], [true, undefined, stands], name)
  }
  assert.equal((await type(k, by(k, 'City'), 'Mumbai')).ok, false)
  assert.equal((await press(k, by(k, 'Send order'), true)).why, 'window-changed', 'a yes is never carried out on a window that has changed')
  await l.poke('still')
  await sleep(500)
  let n = await look()
  assert.deepEqual([by(n, 'By bank').press, by(n, 'Urgent').press, by(n, 'Send order').press], ['free', 'free', 'yes'])
  assert.equal(now(await press(n, by(n, 'By bank'))), 'chosen')
  n = await look()
  assert.equal(now(await press(n, by(n, 'Urgent'))), 'ticked')
  n = await look()
  assert.deepEqual([n.filled['By bank'], n.filled['By cheque'], n.filled.Urgent, n.filled.City, n.filled.Fee], ['chosen', undefined, 'ticked', 'Noida', '12,000'])
  assert.equal((await press(n, by(n, 'Send order'), true)).ok, true)
  const did = (await l.soon(6)).filter((x) => x !== 'poked')
  assert.equal(did.at(-1), 'SENT Asha Verma|12,000|ABC|0|Noida|Hospital|bank|urgent')
  assert.ok(did.includes('CITY Noida') && did.includes('KIND Hospital'), `the program noticed each choice: ${did.join(' / ')}`)
})

test('a dropdown refuses what it does not offer, and stays as it was', async () => {
  const k = await start('form', /Pretend Order/)
  assert.equal((await type(k, by(k, 'City'), 'Mumbai')).why, 'not-in-the-list')
  assert.equal(by(await look(), 'City').value ?? '', '')
  assert.deepEqual(l.did(), [])
})

test('another choice, or one letter far down a long text, changed after the yes: nothing is pressed', async () => {
  let k = await start('form', /Pretend Order/)
  await l.poke('bank')
  assert.equal((await press(k, by(k, 'Send order'), true)).why, 'window-changed')
  k = await look()
  assert.equal((await type(k, by(k, 'Notes'), 'a'.repeat(9000))).ok, true)
  k = await look()
  assert.equal(by(k, 'Notes').value?.length, 9000, 'all of it is read')
  await l.poke('tail')
  assert.equal((await press(k, by(k, 'Send order'), true)).why, 'window-changed')
  await l.poke('long')
  await sleep(1500)
  k = await look()
  assert.match(by(k, 'Notes').value ?? '', /more letters in the window/, 'what is not shown is told')
  await l.poke('tail')
  assert.equal((await press(k, by(k, 'Send order'), true)).why, 'window-changed', 'also in the part that is not shown')
  assert.ok(!l.did().some((x) => x.startsWith('SENT')))
})

test('the field itself changed since the look: nothing is typed over it', async () => {
  const k = await start('form', /Pretend Order/)
  await l.poke('client')
  assert.equal((await type(k, by(k, 'Client'), 'Asha')).why, 'window-changed')
  assert.equal(by(await look(), 'Client').value, 'Thief')
})

test('a box in front: nothing behind it is pressed or typed; after it is closed, all works again', async () => {
  let k = await start('form', /Pretend Order/)
  assert.equal((await press(k, by(k, 'Terms'), true)).ok, true)
  const main = w
  const box = await l.window(/Pretend Terms/)
  k = await look()
  assert.equal(k.behind, true)
  assert.equal((await press(k, by(k, 'Send order'), true)).why, 'dialog-in-front')
  assert.equal((await type(k, by(k, 'Client'), 'x')).why, 'dialog-in-front')
  w = box
  const b = await look()
  assert.equal((await press(b, by(b, 'Agree'), true)).ok, true)
  assert.deepEqual(await l.soon(1), ['TERMS OK'])
  w = main
  k = await look()
  assert.equal((await type(k, by(k, 'Client'), 'Asha')).ok, true)
})

test('a list of 2,000 rows does not close the window to the coworker, and a branch opens', async () => {
  const k = await start('form', /Pretend Order/)
  assert.equal(k.items.filter((i) => i.role === 'listitem' && /^Item \d/.test(i.name)).length, 150)
  assert.equal(by(k, 'Items').more, 1850)
  assert.ok(!k.items.some((i) => i.name === 'Tower A'))
  assert.equal((await press(k, by(k, 'Projects'), true)).ok, true)
  assert.ok((await look()).items.some((i) => i.name === 'Tower A'))
})

test('a newer program: the dropdown, a cell, and rows that were out of sight', async () => {
  let k = await start('wpf', /Pretend Rates/)
  assert.equal((await type(k, by(k, 'City', 'combobox'), 'Gurugram')).ok, true)
  assert.deepEqual(await l.soon(1), ['CITY Gurugram'])
  assert.equal((await type(k, by(k, 'City', 'combobox'), 'Mumbai')).ok, false)
  k = await look()
  const rates = by(k, 'Rates')
  assert.ok(rates.scrolls)
  assert.ok(!k.items.some((i) => i.value === 'Rate 3000'))
  const cell = k.items.find((i) => i.cell && i.value === '1')
  assert.ok(cell, k.items.map((i) => `${i.role}:${i.name}:${i.value}:${i.cell}`).slice(0, 40).join(' / '))
  assert.equal((await type(k, cell, '450')).ok, true)
  k = await look()
  assert.equal((await press(k, by(k, 'Send rates'), true)).ok, true)
  assert.equal((await l.soon(2)).at(-1), 'RATES 450')
  k = await look()
  const r = await l.ask({ do: 'scroll', window: w, key: by(k, 'Rates').key, seen: k.seen, to: 'end' })
  assert.deepEqual([r.ok, r.why], [true, undefined])
  assert.ok((await look()).items.some((i) => i.value === 'Rate 3000'))
})
