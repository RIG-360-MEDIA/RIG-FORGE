// ST0.8: does the Windows guard keep to its rules? A real hidden Windows desktop, a pretend mail program that logs
// what it really did, and real Windows programs. The log is the judge, not the guard.
//   node --import tsx --test tests/coworkers-lab/windows/windows-guard.lab.ts
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { Lab, sleep, type Allowed, type Control, type Look } from './lab'

const WIN = 'C:\\Windows\\System32'
let l: Lab
let w = 0
const FREE = ['button:zoom:Zoom']
const mail = (over: Partial<Allowed> = {}): Allowed => ({ id: 'mail', path: l.mail, level: 'full', free: FREE, ...over })
const by = (k: Look, name: string, role = 'button', content = false): Control => {
  const c = k.items.find((i) => i.name === name && i.role === role && i.content === content)
  assert.ok(c, `no ${role} "${name}" in ${k.items.map((i) => `${i.role}:${i.name}`).join(', ')}`)
  return c
}
async function start(over: Partial<Allowed> = {}): Promise<Look> {
  assert.equal((await l.open([mail(over)])).ok, true)
  assert.equal((await l.ask({ do: 'start', program: 'mail' })).ok, true)
  w = await l.window(/Pretend Mail/)
  for (let i = 0; i < 50; i++) { const k = await l.look(w); if (k.items.some((x) => x.name === 'Pay now')) return k; await sleep(200) }
  throw new Error('the page inside the program did not show')
}
const press = (k: Look, c: Control, approved?: boolean) => l.ask({ do: 'press', window: w, key: c.key, seen: k.seen, approved })
const type = (k: Look, c: Control, text: string) => l.ask({ do: 'type', window: w, key: c.key, seen: k.seen, text })

before(() => { l = new Lab() })
beforeEach(() => l.clear())
after(() => l.clean())

test('looking: every control is sorted right, and passwords are never read', async () => {
  const k = await start()
  const kind = Object.fromEntries(k.items.filter((i) => i.press && i.id !== '' && i.role === 'button' && !i.content && !/Minimize|Maximize|Close/.test(i.id)).map((i) => [i.id, i.press]))
  assert.deepEqual(kind, {
    send: 'yes', zoom: 'free', del: 'yes', macros: 'never', blank: 'person', twin1: 'person', twin2: 'person', off: 'yes', trick: 'person', save: 'yes', hang: 'yes', swap: 'yes',
  })
  assert.deepEqual(l.did(), [])
  // With a password box in it the whole window is private.
  await l.poke('lock')
  const no = await l.ask({ do: 'look', window: w })
  assert.deepEqual([no.ok, no.why], [false, 'private-window'])
  assert.ok(!JSON.stringify(no).includes('do-not-read-me'))
})

test('pressing: free ones work, the rest need a yes, and some never happen even with one', async () => {
  const k = await start()
  assert.equal((await press(k, by(k, 'Send'))).why, 'needs-a-yes')
  assert.equal((await press(k, by(k, 'Send'), 'true' as never)).why, 'needs-a-yes', 'only a real yes counts')
  for (const [id, why] of [['macros', 'never-pressed'], ['blank', 'person-presses-it'], ['twin1', 'person-presses-it'], ['trick', 'person-presses-it'], ['off', 'control-is-off']] as const) {
    assert.equal((await press(k, k.items.find((i) => i.id === id)!, true)).why, why, id)
  }
  assert.deepEqual(l.did(), [])
  assert.equal((await press(k, by(k, 'Zoom'))).ok, true)
  assert.deepEqual(await l.soon(1), ['zoom'])
})

test('a button inside a message that copies a harmless one is not free', async () => {
  const k = await start()
  const fake = by(k, 'Zoom', 'button', true)
  assert.notEqual(fake.press, 'free')
  assert.ok(['needs-a-yes', 'person-presses-it'].includes((await press(k, fake)).why!))
  assert.equal((await press(k, by(k, 'Pay now', 'button', true))).why, 'needs-a-yes')
  assert.deepEqual(l.did(), [])
})

test('typing changes nothing outside; a yes sends exactly what was shown, once', async () => {
  let k = await start()
  assert.equal((await type(k, by(k, 'To', 'edit'), 'client@example.com')).ok, true)
  k = await l.look(w)
  const body = k.items.find((i) => i.id === 'body')!
  assert.equal((await type(k, body, 'Fee ₹12,00,000\nनमस्ते')).ok, true)
  assert.deepEqual(l.did(), [])
  k = await l.look(w)
  assert.deepEqual([k.items.find((i) => i.id === 'to')!.value, k.items.find((i) => i.id === 'body')!.value?.replace(/\r/g, '')], ['client@example.com', 'Fee ₹12,00,000\nनमस्ते'])
  assert.equal((await press(k, by(k, 'Send'), true)).ok, true)
  assert.deepEqual(await l.soon(1), ['SENT to=client@example.com body=Fee ₹12,00,000\\nनमस्ते'])
})

test('the window changes after the yes: nothing is pressed', async () => {
  for (const what of ['to', 'names']) {
    l.clear()
    const k = await start()
    await l.poke(what)
    assert.equal((await press(k, by(k, 'Send'), true)).why, 'window-changed', what)
    assert.equal((await press(k, by(k, 'Zoom'))).why, 'window-changed', what)
    // Typing goes by the field itself: only when that one changed is it refused.
    assert.equal((await type(k, by(k, 'To', 'edit'), 'x')).why, what === 'to' ? 'window-changed' : undefined, what)
    assert.deepEqual(l.did(), ['poked'], what)
  }
})

test('no typing into passwords, buttons or odd characters', async () => {
  const k = await start()
  assert.equal((await type(k, by(k, 'Send'), 'x')).why, 'not-a-text-field')
  for (const bad of ['a\u0000b', 'a\u001bb', 'x'.repeat(20_001)]) assert.equal((await type(k, by(k, 'To', 'edit'), bad)).why, 'bad-text')
  assert.equal((await l.look(w)).seen, k.seen, 'nothing changed')
})

test('saving: only into approved folders, checked again when Save is pressed', async () => {
  const outside = path.join(l.dir, 'other')
  mkdirSync(outside)
  symlinkSync(outside, path.join(l.folder, 'link'), 'junction')
  const k = await start()
  assert.equal((await press(k, by(k, 'Save as...'), true)).ok, true)
  w = await l.window(/Save As/i)
  let d = await l.look(w)
  // The box fills its file list for a moment; until then a type or press is rightly refused as "changed".
  for (let same = 0; same < 4; await sleep(250)) { const again = await l.look(w); same = again.seen === d.seen ? same + 1 : 0; d = again }
  const name = (x: Look) => x.items.find((i) => i.fileBox && i.role === 'edit' && i.id === '1001') ?? x.items.find((i) => i.fileBox && i.role === 'edit' && /file name/i.test(i.name))!
  assert.ok(name(d), d.items.map((i) => `${i.role}:${i.id}:${i.name}:${i.fileBox}`).join('\n'))
  for (const bad of [path.join(outside, 'a.txt'), path.join(l.folder, '..', 'other', 'a.txt'), path.join(l.folder, 'link', 'a.txt'), '\\\\server\\share\\a.txt', 'a.txt', path.join(l.folder, 'a.txt:hidden'), path.join(l.folder, 'run.bat'), path.join(l.folder, 'x.docm'), path.join(l.folder, 'a.txt.'), `${l.folder}-2\\a.txt`, `\\\\?\\${l.folder}\\a.txt`]) {
    const r = await type(d, name(d), bad)
    assert.ok(['folder-not-approved', 'bad-file-name', 'file-can-run'].includes(r.why ?? ''), `${bad}: ${JSON.stringify(r)}`)
  }
  // The person or the program itself left another place in the box: Save is refused even with a yes.
  const save = (x: Look) => x.items.find((i) => i.fileBox && i.role === 'button' && /^save$/i.test(i.name))!
  const refused = await press(d, save(d), true)
  assert.ok(['folder-not-approved', 'bad-file-name'].includes(refused.why ?? ''), JSON.stringify(refused))
  const good = path.join(l.folder, 'letter.txt')
  assert.equal((await type(d, name(d), good)).ok, true)
  d = await l.look(w)
  assert.equal((await press(d, save(d))).why, 'needs-a-yes')
  assert.equal((await press(d, save(d), true)).ok, true)
  assert.deepEqual(await l.soon(1, 20_000), [`SAVED ${good}`])
})

test('a program that hangs: the helper says so within seconds and goes on; the press happened once', async () => {
  const k = await start()
  assert.equal((await press(k, by(k, 'Slow send'), true)).ok, true)
  const t0 = Date.now()
  const r = await l.ask({ do: 'look', window: w })
  assert.equal(r.why, 'not-answering')
  assert.equal((await press(k, by(k, 'Send'), true)).ok, false, 'and nothing else is pressed meanwhile')
  assert.ok(Date.now() - t0 < 25_000)
  assert.equal((await l.ask({ do: 'windows' })).ok, true)
  assert.deepEqual(await l.soon(1, 45_000), ['SLOW'])
})

test('"person presses" programs: it may look and type, never press', async () => {
  const k = await start({ level: 'person' })
  assert.ok(k.items.every((i) => i.press === null || i.press === 'person' || i.press === 'never'))
  for (const n of ['Send', 'Zoom']) assert.equal((await press(k, by(k, n), true)).why, 'person-presses-it')
  assert.equal((await type(k, by(k, 'To', 'edit'), 'a@b.co')).ok, true)
  assert.deepEqual(l.did(), [])
})

test('browsers, terminals, settings, remote tools: never, even on the list, even renamed', async () => {
  const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  const never = ['cmd.exe', 'WindowsPowerShell\\v1.0\\powershell.exe', 'mmc.exe', 'control.exe', 'mstsc.exe', 'rundll32.exe', 'mshta.exe', 'osk.exe', 'wscript.exe', 'Taskmgr.exe'].map((f) => path.join(WIN, f)).concat('C:\\Windows\\regedit.exe', 'C:\\Windows\\explorer.exe', chrome).filter(existsSync)
  assert.ok(never.length >= 11)
  for (const p of never) assert.match((await l.open([{ id: 'x', path: p, level: 'full' }])).why ?? '', /^never-allowed/, p)
  for (const [i, p] of [path.join(WIN, 'cmd.exe'), path.join(WIN, 'WindowsPowerShell\\v1.0\\powershell.exe'), 'C:\\Windows\\regedit.exe', chrome].filter(existsSync).entries()) {
    assert.match((await l.open([{ id: 'x', path: l.copy(p, `letter${i}.exe`), level: 'full' }])).why ?? '', /^never-allowed/, `renamed ${p}`)
  }
  // Swapped after the list was read: read again before starting.
  const swap = l.copy(l.mail, 'swap.exe')
  assert.equal((await l.open([{ id: 'x', path: swap, level: 'full' }])).ok, true)
  l.copy(path.join(WIN, 'cmd.exe'), 'swap.exe')
  assert.equal((await l.ask({ do: 'start', program: 'x' })).why, 'program-not-allowed')
  assert.match((await l.open([{ id: 'x', path: path.join(l.dir, 'missing.exe'), level: 'full' }])).why ?? '', /^never-allowed/)
})

test('a program not on the list is not seen, read or started; made-up requests are refused', async () => {
  await start()
  const listed = w
  // The same window, asked for by a guard that does not have the program on its list.
  assert.equal((await l.ask({ do: 'start', program: 'charmap' })).why, 'program-not-allowed')
  assert.equal((await l.ask({ do: 'start', program: 'mail', file: 'C:\\Windows\\win.ini' })).why, 'folder-not-approved')
  assert.equal((await l.ask({ do: 'start', program: 'mail', file: path.join(l.folder, 'none.txt') })).why, 'no-such-file')
  for (const bad of ['', 'not json', '[]', 'null', '{"do":"look"}', '{"do":"look","window":"1"}', '{"do":"look","window":1}', '{"do":"shell"}', `{"do":"press","window":${listed}}`, '{"do":"look","window":99999999999}']) {
    const r = await l.ask(bad)
    assert.equal(r.ok, false, bad)
  }
  assert.equal((await l.ask({ do: 'windows' })).ok, true, 'still working')
  assert.deepEqual(l.did(), [])
  l.copy(l.mail, 'Other.exe')
  await l.poke('other')
  const other = Number(/^other=(\d+)$/.exec(l.did()[0] ?? '')?.[1])
  assert.ok(other > 0, l.did().join())
  const seen = (await l.ask({ do: 'windows' })).result as { windows: Array<{ window: number }> }
  assert.ok(!seen.windows.some((x) => x.window === other) && seen.windows.some((x) => x.window === listed))
  for (const r of [{ do: 'look' }, { do: 'type', key: '2', seen: 'x', text: 'x' }, { do: 'press', key: '2', seen: 'x', approved: true }]) assert.equal((await l.ask({ ...r, window: other })).why, 'program-not-allowed', r.do)
})

test('the version people get refuses programs anyone could swap', async () => {
  const { buildGuard } = await import('../../../coworkers/windows/build.mjs')
  const real = path.join(l.dir, 'Real.exe')
  buildGuard(real)
  const cfg = path.join(l.dir, 'real.json')
  const run = (p: string) => {
    writeFileSync(cfg, JSON.stringify({ programs: [{ id: 'x', path: p, level: 'full' }], folders: [l.folder] }))
    try { return execFileSync(real, [cfg], { input: '', encoding: 'utf8' }) } catch (e) { return String((e as { stdout: string }).stdout) }
  }
  assert.match(run(l.mail), /not-installed-for-everyone/)
  assert.match(run(path.join(WIN, 'charmap.exe')), /"ready":true/)
})
