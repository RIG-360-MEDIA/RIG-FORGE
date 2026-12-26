// The real Forge Helper on a hidden desktop with a pretend Forge in memory: no database, no real program, no real key or
// mouse, no real Windows bin. Everything it touches lies in one folder of its own, which is deleted at the end.
//   COWORKERS_LAB_TMP=<an empty place> node --import tsx --test tests/coworkers-lab/windows/helper.lab.ts
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'

import JSZip from 'jszip'

import { buildGuard, compile } from '../../../coworkers/windows/build.mjs'
import { colourAt } from '../scan-made'

type Obj = Record<string, unknown>
interface Said { status: 'going' | 'done' | 'failed' | 'unsure'; result: Obj }
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const der = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const worker = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const root = process.env.COWORKERS_LAB_TMP
const skip = root ? false : 'say with COWORKERS_LAB_TMP where this may write'

let dir = ''
let home = ''
let child: ChildProcess
let said: string[] = []
let server: http.Server
let at = ''
const queue: Array<{ body: string; signature: string }> = []
const results = new Map<string, Said[]>()
const hellos: Obj[] = []
let state: unknown = null
let stopAll = false
const P = (...x: string[]) => path.join(dir, 'approved', ...x)

async function until<T>(what: string, ok: () => T | undefined | null | false, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) { const v = ok(); if (v) return v }
  throw new Error(`waited too long for: ${what}. Helper said: ${said.slice(-6).join(' | ')}`)
}
const last = () => said.map((x) => (JSON.parse(x) as { status?: string }).status).filter(Boolean).at(-1)
async function start(env: Record<string, string> = {}): Promise<void> {
  said = []
  child = spawn(path.join(dir, 'OnDesktop.exe'), [`forge-helper-${process.pid}`, path.join(dir, 'Helper.exe'), home], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FORGE_LAB_SOON: '400', FORGE_LAB_SLOW: '120', ...env } })
  createInterface({ input: child.stdout! }).on('line', (x) => said.push(x))
  if (existsSync(path.join(home, 'settings.json')) && settings().link) await until('connected', () => last() === 'Connected')
}
const settings = () => JSON.parse(readFileSync(path.join(home, 'settings.json'), 'utf8')) as { link: { computerId: string } | null; stopped: string[]; lab: Obj[] }
/** `hard`: as if the PC lost its power. */
async function restart(o: { hard?: boolean; env?: Record<string, string>; between?: () => void } = {}): Promise<void> {
  const was = child
  if (o.hard) was.kill(); else was.stdin!.end()
  await until('it closed', () => was.exitCode !== null || was.signalCode !== null)
  await sleep(300)
  o.between?.()
  await start(o.env)
}
async function tell(r: Record<string, string>): Promise<{ ok: boolean; why?: string; banner?: { text: string; shown: boolean; stop: boolean; through: boolean } }> {
  const n = said.length
  child.stdin!.write(`${JSON.stringify(r)}\n`)
  await until('an answer', () => said.slice(n).some((x) => 'ok' in JSON.parse(x)))
  return Object.assign({}, ...said.slice(n).map((x) => JSON.parse(x) as Obj))
}
/** The web side refuses everything, as after "Remove". */
let gone = false
/** What the web side tells of the firm's own programs. */
let offers: Obj[] | null = null
function send(what: string, args: Obj = {}, o: { yes?: boolean; job?: string; by?: string; programs?: Obj[] } = {}): { id: string; first: Promise<Said>; end: Promise<Said> } {
  const id = randomUUID()
  const body = JSON.stringify({ v: 1, id, computerId: settings().link!.computerId, actionId: id, jobId: o.job ?? 'job-1', what, args, hasEffect: o.yes ?? false, expiresAt: Date.now() + 90_000, ...(o.by ? { by: o.by } : {}), ...(o.programs ? { programs: o.programs } : {}) })
  queue.push({ body, signature: sign('sha256', Buffer.from(body), { key: worker.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') })
  return { id, first: until(`${what} to begin`, () => results.get(id)?.[0]), end: until(`the end of ${what}`, () => results.get(id)?.find((r) => r.status !== 'going')) }
}
const ok = async <T = Obj>(what: string, args: Obj = {}, o: Parameters<typeof send>[2] = {}): Promise<T> => { const r = await send(what, args, o).end; assert.equal(r.status, 'done', `${what}: ${JSON.stringify(r)}`); return r.result as T }
const no = async (what: string, args: Obj = {}, o: Parameters<typeof send>[2] = {}): Promise<unknown> => { const r = await send(what, args, o).end; assert.equal(r.status, 'failed', `${what}: ${JSON.stringify(r)}`); return r.result.why }
const yes = { yes: true }
const seen = async (...paths: string[]): Promise<string[]> => (await ok<{ files: Array<{ seen: string }> }>('pc.now', { paths, copies: [], sums: false })).files.map((f) => f.seen)
/** Brings the words over like Forge does, and gives what `pc.save` and `pc.replace` need. */
const bring = async (to: string, text: string | Buffer): Promise<Obj> => { const id = randomUUID(); const b = Buffer.from(text); await ok('pc.part', { id, part: 0, data: b.toString('base64') }); return { id, path: to, sha256: createHash('sha256').update(b).digest('hex') } }
const kept = async (p: string | null): Promise<Array<{ copy: string; path: string; seen: string; why: string }>> => (await ok<{ copies: Array<{ copy: string; path: string; seen: string; why: string }> }>('pc.kept', { path: p })).copies
const old = (p: string, copy: string, s: string): Obj => ({ files: [{ how: 'old-version', path: p, copy, to: null, seen: s }] })
const read = (p: string): string => readFileSync(p, 'utf8')

before(async () => {
  if (skip) return
  dir = mkdtempSync(path.join(root!, 'helper-'))
  home = path.join(dir, 'home')
  mkdirSync(home); mkdirSync(P())
  buildGuard(path.join(dir, 'Guard.exe'), true, process.env.COWORKERS_GUARD_SOURCE, path.join(dir, 'Helper.exe'))
  compile('tests/coworkers-lab/windows/OnDesktop.cs', path.join(dir, 'OnDesktop.exe'))
  compile('tests/coworkers-lab/windows/FakeDraw.cs', path.join(dir, 'FakeDraw.exe'), { window: true })
  if (process.env.COWORKERS_LAB_LEFT) writeFileSync(path.join(dir, 'left.txt'), process.env.COWORKERS_LAB_LEFT)
  writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ link: null, counter: 0, done: [], programs: [], folders: [P()], stopped: [], lab: [{ id: 'draw', path: path.join(dir, 'FakeDraw.exe'), level: 'full', free: ['button:zoom:Zoom', 'button:bank:Accounts', 'button:secret:Lock'], never: [], drawn: true }] }))
  server = http.createServer((req, res) => void (async () => {
    let raw = ''
    for await (const d of req) raw += d
    const b = JSON.parse(raw || '{}') as Obj
    const where = (req.url ?? '').split('/').at(-1)
    let out: unknown = null
    if (where === 'pair') out = { ok: true, computerId: 'pc-1', commandKey: der(worker.publicKey, 'spki') }
    if (where === 'hello') { hellos.push(b); out = { session: `s${hellos.length}` } }
    if (where === 'next') { state = b.state; for (let i = 0; i < 8 && queue.length === 0; i++) await sleep(25); out = { command: queue.shift() ?? null, now: Date.now(), ...(offers ? { programs: offers } : {}) } }
    if (where === 'result') { const id = String(b.commandId); results.set(id, [...(results.get(id) ?? []), { status: b.status as Said['status'], result: (b.result ?? {}) as Obj }]); out = { kept: true, ...(stopAll && b.status === 'going' ? { stop: true } : {}) } }
    if (gone && where !== 'pair') out = null
    res.writeHead(out ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ data: out }))
  })())
  await new Promise<void>((r) => server.listen(0, 'localhost', r))
  at = `http://localhost:${(server.address() as AddressInfo).port}`
  await start()
  assert.deepEqual(await tell({ do: 'connect', address: at, code: 'AAAAA-AAAAA', name: 'Lab PC' }), { ok: true })
  await until('connected', () => last() === 'Connected')
})
after(async () => {
  if (skip) return
  // The key made for this test must not stay in Windows' key store.
  await tell({ do: 'forget' }).catch(() => undefined)
  child?.stdin?.end()
  server?.close()
  server?.closeAllConnections()
  await sleep(1200)
  if (child && child.exitCode === null) child.kill()
  await sleep(500)
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

test('it says what it can do, and never a full path', { skip }, () => {
  assert.deepEqual(hellos.at(-1), { version: 6, programs: ['draw'], folders: ['approved'] })
})

test('a drawing program an admin added: ticked here, signed into the command, and signed by the right maker, or not at all', { skip }, async () => {
  const exe = path.join(dir, 'FirmDraw.exe')
  copyFileSync(path.join(dir, 'FakeDraw.exe'), exe)
  const it = { id: 'firm-draw', name: 'Firm Draw', path: exe, signer: 'Draw Makers', drawn: true }
  const began = async (o: Obj = {}): Promise<Said> => send('apps.open', { program: 'firm-draw', file: null }, { programs: [{ ...it, ...o }] }).end
  offers = [it]
  await until('the list to arrive', () => (settings() as unknown as { offered: unknown[] }).offered.length === 1)
  assert.equal((await began()).result.why, 'program-not-allowed', 'nobody ticked it')
  // Not signed at all: it cannot be ticked.
  await tell({ do: 'tick', program: 'firm-draw', on: 'yes' })
  assert.equal((await began()).result.why, 'program-not-allowed', 'no signature')
  writeFileSync(`${exe}.signer`, 'Someone Else')
  await tell({ do: 'tick', program: 'firm-draw', on: 'yes' })
  assert.equal((await began()).result.why, 'program-not-allowed', 'signed by someone else')
  writeFileSync(`${exe}.signer`, 'Draw Makers')
  await tell({ do: 'tick', program: 'firm-draw', on: 'yes' })
  // Ticked and right, but the command does not hold it, or holds another one.
  assert.equal(await no('apps.open', { program: 'firm-draw', file: null }), 'program-not-allowed')
  assert.equal((await began({ drawn: false })).result.why, 'program-not-allowed')
  const open = await began()
  assert.equal(open.status, 'done', JSON.stringify(open))
  try {
    const list = async (): Promise<Array<{ program: string; window: number }>> => ((await send('apps.list', {}, { programs: [it] }).end).result as unknown as { windows: Array<{ program: string; window: number }> }).windows.filter((w) => w.program === 'firm-draw')
    let w = await list()
    for (let i = 0; i < 40 && w.length === 0; i++) { await sleep(250); w = await list() }
    const shot = (await send('apps.picture', { window: w[0]!.window }, { programs: [it] }).end).result as unknown as { drawn: boolean }
    assert.equal(shot.drawn, true, 'a press at a place is open to it')
    writeFileSync(`${exe}.signer`, 'Someone Else')
    assert.equal((await send('apps.picture', { window: w[0]!.window }, { programs: [it] }).end).result.why, 'program-not-allowed', 'swapped later')
  } finally {
    try { process.kill((open.result as unknown as { started: number }).started) } catch { /* it has ended */ }
    offers = []
  }
})

test('written over: the old one is kept, comes back after a restart with its date, and never over newer work', { skip }, async () => {
  const f = P('Bill.txt')
  writeFileSync(f, 'first bill')
  utimesSync(f, new Date('2024-03-01T10:00:00Z'), new Date('2024-03-01T10:00:00Z'))
  const [was, time] = [(await seen(f))[0]!, statSync(f).mtimeMs]
  assert.equal(await no('pc.replace', { ...(await bring(f, 'second bill')), seen: was }), 'needs-a-yes')
  const r = await ok<{ seen: string; copy: string; bytes: number; keptUntil: string }>('pc.replace', { ...(await bring(f, 'second bill')), seen: was }, yes)
  assert.equal(read(f), 'second bill')
  assert.deepEqual([r.seen, r.bytes], [(await seen(f))[0], 11])
  assert.match(r.keptUntil, /^20\d\d-\d\d-\d\d \d\d:\d\d$/)
  assert.deepEqual((await kept(f)).map((c) => [c.copy, c.path, c.seen]), [[r.copy, f, was]])
  await restart()
  await ok('pc.back', old(f, r.copy, r.seen), yes)
  assert.deepEqual([read(f), statSync(f).mtimeMs, (await seen(f))[0]], ['first bill', time, was])
  const now = await kept(f)
  assert.equal(now.length, 2, 'what stood there before going back is kept as well')
  // Going back is taken back.
  await ok('pc.back', old(f, now.find((c) => c.copy !== r.copy)!.copy, was), yes)
  assert.equal(read(f), 'second bill')
  writeFileSync(f, 'the person writes')
  assert.equal(await no('pc.back', old(f, r.copy, r.seen), yes), 'file-changed')
  assert.equal(await no('pc.replace', { ...(await bring(f, 'third')), seen: r.seen }, yes), 'file-changed')
  assert.equal(await no('pc.back', old(P('Other.txt'), r.copy, ''), yes), 'not-on-the-card', 'an old version goes only to its own place')
  assert.equal(await no('pc.back', old(f, 'f'.repeat(32), (await seen(f))[0]!), yes), 'old-version-is-gone')
  assert.equal(await no('pc.back', old(path.join(dir, 'x.txt'), r.copy, ''), yes), 'folder-not-approved')
  chmodSync(f, 0o444)
  assert.equal(await no('pc.replace', { ...(await bring(f, 'third')), seen: (await seen(f))[0]! }, yes), 'not-allowed-by-windows')
  chmodSync(f, 0o666)
  assert.equal(read(f), 'the person writes')
  assert.deepEqual(readdirSync(P()), ['Bill.txt'], 'nothing half written is left')
})

interface Found { files: Array<{ path: string; parts: Array<{ place: string; text: string }> }>; more: boolean; notRead: Record<string, number> }
const inside = (words: string, folder: string | null = null): Promise<Found> => ok<Found>('pc.inside', { words, folder })
const zipped = (files: Record<string, string>): Promise<Buffer> => { const z = new JSZip(); for (const [n, x] of Object.entries(files)) z.file(n, x); return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) }
const rels = (n: string, kind: string): string => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="t" Target="${kind}/${n}.xml"/></Relationships>`
const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const docx = (body: string, more: Record<string, string> = {}): Promise<Buffer> => zipped({ 'word/document.xml': `<w:document xmlns:w="w"><w:body>${body}</w:body></w:document>`, ...more })
const para = (...runs: string[]): string => `<w:p>${runs.map((x) => `<w:r><w:t xml:space="preserve">${x}</w:t></w:r>`).join('')}</w:p>`

test('words inside files: Word, Excel, PowerPoint and text, also in Hindi, with the place and a short part', { skip }, async () => {
  mkdirSync(P('in', 'deep'), { recursive: true })
  writeFileSync(P('in', 'letter.docx'), await docx(para('Dear client') + para('The mar', 'gin is ५० metres, ', 'says the bank'), { 'word/footer1.xml': `<w:ftr xmlns:w="w">${para('Lake House office')}</w:ftr>` }))
  writeFileSync(P('in', 'deep', 'offer.xlsx'), await zipped({
    'xl/workbook.xml': `<workbook ${R}><sheets><sheet name="सामान" sheetId="1" r:id="rId7"/></sheets></workbook>`, 'xl/_rels/workbook.xml.rels': rels('sheet9', 'worksheets'),
    'xl/sharedStrings.xml': '<sst><si><t>Cement</t></si><si><r><t>Steel </t></r><r><t>bars</t></r></si></sst>', 'xl/worksheets/sheet9.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>50000</v></c></row><row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4" t="inlineStr"><is><t>सीमेंट नहीं</t></is></c></row></sheetData></worksheet>',
  }))
  writeFileSync(P('in', 'talk.pptx'), await zipped({ 'ppt/presentation.xml': `<p:presentation xmlns:p="p" ${R}><p:sldIdLst><p:sldId id="256" r:id="rId7"/></p:sldIdLst></p:presentation>`, 'ppt/_rels/presentation.xml.rels': rels('slide3', 'slides'), 'ppt/slides/slide3.xml': '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>The bank said yes</a:t></a:r></a:p></p:sld>' }))
  writeFileSync(P('in', 'list.csv'), `name,sum\n${'x'.repeat(500)} Bank, 7 ${'y'.repeat(500)}\n`)
  writeFileSync(P('in', 'old.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x62, 0x61, 0x6e, 0x6b]))
  const by = (f: Found) => Object.fromEntries(f.files.map((x) => [path.basename(x.path), x.parts]))
  const bank = by(await inside('BANK'))
  assert.deepEqual(Object.keys(bank).sort(), ['letter.docx', 'list.csv', 'old.txt', 'talk.pptx'])
  assert.deepEqual([bank['letter.docx'], bank['talk.pptx']], [[{ place: 'paragraph 2', text: 'The margin is ५० metres, says the bank' }], [{ place: 'slide 1', text: 'The bank said yes' }]])
  assert.equal(bank['list.csv']![0]!.place, 'line 2')
  assert.ok(bank['list.csv']![0]!.text.length <= 160 && bank['list.csv']![0]!.text.includes('Bank'))
  assert.deepEqual(by(await inside('50 margin')), { 'letter.docx': [{ place: 'paragraph 2', text: 'The margin is ५० metres, says the bank' }] }, 'Hindi figures are figures, and a word cut in two is one word')
  assert.deepEqual(by(await inside('सीमेंट steel cement')), { 'offer.xlsx': [{ place: 'सामान, row 1', text: 'Cement | 50000' }, { place: 'सामान, row 4', text: 'Steel bars | सीमेंट नहीं' }] })
  assert.deepEqual([Object.keys(by(await inside('"steel bars"'))), Object.keys(by(await inside('"bars steel"')))], [['offer.xlsx'], []])
  assert.deepEqual(by(await inside('lake')), { 'letter.docx': [{ place: 'bottom of the page', text: 'Lake House office' }] })
  assert.deepEqual(Object.keys(by(await inside('bank', P('in', 'deep')))), [])
  assert.equal(await no('pc.inside', { words: '  ', folder: null }), 'bad-request')
  assert.equal(await no('pc.inside', { words: 'bank', folder: dir }), 'folder-not-approved')
})

test('words inside files: what is not looked into is counted, a bomb is left alone, and nothing on the PC changes', { skip }, async () => {
  const d = P('odd'); mkdirSync(d)
  writeFileSync(path.join(d, 'plan.pdf'), '%PDF bank'); writeFileSync(path.join(d, 'old.doc'), 'bank'); writeFileSync(path.join(d, 'locked.docx'), Buffer.from('d0cf11e0a1b11ae1', 'hex')); writeFileSync(path.join(d, 'photo.png'), 'bank')
  writeFileSync(path.join(d, 'big.txt'), Buffer.alloc(21 * 1024 * 1024, 'bank '))
  writeFileSync(path.join(d, 'bomb.docx'), await docx(para('x'.repeat(40_000_000)) + para('bank')))
  writeFileSync(path.join(d, 'points.docx'), await zipped({ 'word/document.xml': `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///${d.replace(/\\/g, '/')}/old.doc">]><w:document xmlns:w="w">${para('&e;')}</w:document>` }))
  const outside = path.join(dir, 'outside'); mkdirSync(outside); writeFileSync(path.join(outside, 'x.txt'), 'bank'); symlinkSync(outside, path.join(d, 'link'), 'junction')
  const was = readdirSync(d).map((n) => [n, statSync(path.join(d, n)).mtimeMs, statSync(path.join(d, n)).size])
  const r = await inside('bank', d)
  assert.deepEqual([r.files, r.more, r.notRead], [[], false, { pdf: 1, older: 1, away: 0, big: 1, broken: 3 }])
  assert.deepEqual(readdirSync(d).map((n) => [n, statSync(path.join(d, n)).mtimeMs, statSync(path.join(d, n)).size]), was)
  assert.ok((await inside('bank')).files.every((f) => f.path.startsWith(P())))
  for (let i = 0; i < 60; i++) writeFileSync(path.join(d, `n${i}.txt`), 'bank')
  const many = await inside('bank', d)
  assert.deepEqual([many.files.length, many.more], [50, true])
  rmSync(d, { recursive: true }); rmSync(P('in'), { recursive: true }); rmSync(outside, { recursive: true })
})

test('old versions end: after 30 days, and when there are too many; a file too big to keep is not written over', { skip }, async () => {
  const copies = path.join(home, 'copies')
  const day = BigInt(864_000_000_000)
  await restart({ between: () => { for (const n of readdirSync(copies).filter((x) => x.endsWith('.json') && x !== 'opened.json')) { const p = path.join(copies, n); writeFileSync(p, read(p).replace(/"at":(\d+)/, (_, t: string) => `"at":${BigInt(t) - BigInt(31) * day}`)) } }, env: { FORGE_LAB_COPIES: '100000' } })
  assert.deepEqual(readdirSync(copies).filter((x) => x.endsWith('.old')), [])
  assert.deepEqual(await kept(null), [])
  const names = ['a.txt', 'b.txt', 'c.txt'].map((n) => P(n))
  for (const n of names) { writeFileSync(n, Buffer.alloc(40_000, n)); await ok('pc.replace', { ...(await bring(n, 'new')), seen: (await seen(n))[0]! }, yes) }
  assert.deepEqual((await kept(null)).map((c) => c.path).sort(), names.slice(1), 'the oldest one makes room')
  const big = P('big.txt')
  writeFileSync(big, Buffer.alloc(150_000, 'x'))
  assert.equal(await no('pc.replace', { ...(await bring(big, 'new')), seen: (await seen(big))[0]! }, yes), 'too-big-to-keep-a-copy')
  assert.equal(statSync(big).size, 150_000)
  for (const n of [...names, big, P('Bill.txt')]) rmSync(n)
  await restart()
})

test('what is new is taken away again; a folder only when it is empty, and never a ticked one', { skip }, async () => {
  const s = await ok<{ saved: string; seen: string }>('pc.save', await bring(P('New.txt'), 'new'), yes)
  assert.equal((await seen(P('New.txt')))[0], s.seen)
  await ok('pc.folder', { path: P('2026') }, yes)
  await ok('pc.move', { files: [{ from: P('New.txt'), to: P('2026', 'Moved.txt'), seen: s.seen }] }, yes)
  assert.deepEqual(await seen(P('New.txt'), P('2026'), P('2026', 'Moved.txt')), ['', 'folder', s.seen], 'moving does not change how it looks')
  const folder = (p: string): Obj => ({ files: [{ how: 'folder', path: p, copy: null, to: null, seen: 'folder' }] })
  assert.equal(await no('pc.back', folder(P('2026')), yes), 'folder-not-empty')
  assert.equal(await no('pc.back', folder(P()), yes), 'not-allowed-here')
  assert.deepEqual(await ok('pc.back', { files: [{ how: 'move', path: P('2026', 'Moved.txt'), to: P('New.txt'), copy: null, seen: s.seen }, { how: 'bin', path: P('New.txt'), to: null, copy: null, seen: s.seen }, ...(folder(P('2026')).files as Obj[])] }, yes), { done: 3, notDone: [] })
  assert.deepEqual(readdirSync(P()), [])
  assert.deepEqual(readdirSync(path.join(home, 'bin')), ['New.txt'], 'the bin of the lab, not the one of this PC')
})

test('a locked screen, or a question of Windows: nothing happens and Forge is told why', { skip }, async () => {
  for (const [is, why] of [['locked', 'pc-is-locked'], ['permission', 'windows-asks-something']] as const) {
    assert.ok((await tell({ do: 'screen', is })).ok)
    await until(`the state ${is}`, () => state === is)
    assert.equal(await no('pc.list', { folder: null }), why)
    assert.equal(await no('pc.folder', { path: P('x') }, yes), why)
  }
  await tell({ do: 'screen', is: 'open' })
  await until('open again', () => state === 'open')
  await tell({ do: 'pause' })
  await until('paused', () => state === 'paused')
  assert.equal(await no('pc.list', { folder: null }), 'paused-by-person')
  await tell({ do: 'go' })
  await until('open again', () => state === 'open')
  assert.deepEqual(readdirSync(P()), [])
})

test('the strip says who works; Stop ends this job here for good, also after a restart, and no other job', { skip }, async () => {
  await ok('pc.folder', { path: P('one') }, { ...yes, job: 'job-stop', by: 'Files' })
  const b = (await tell({ do: 'banner' })).banner!
  assert.deepEqual([b.text, b.shown, b.stop, b.through], ['Files is working on your files', true, true, true])
  await tell({ do: 'stop' })
  assert.equal(await no('pc.folder', { path: P('two') }, { ...yes, job: 'job-stop' }), 'stopped-by-person')
  assert.equal(await no('pc.list', { folder: null }, { job: 'job-stop' }), 'stopped-by-person')
  await ok('pc.folder', { path: P('three') }, { ...yes, job: 'job-2' })
  await restart()
  assert.equal(await no('pc.list', { folder: null }, { job: 'job-stop' }), 'stopped-by-person')
  assert.deepEqual(readdirSync(P()).sort(), ['one', 'three'])
  for (const n of ['one', 'three']) rmSync(P(n), { recursive: true })
})

test('files with keys, names with a dot in front and hidden files stay closed; ordinary ones open', { skip }, async () => {
  mkdirSync(P('shut', '.git'), { recursive: true })
  mkdirSync(P('shut', 'veiled'))
  for (const n of ['.env', 'id_rsa', 'office.kdbx', 'hidden.txt', 'keynote.pptx', 'key plan.pdf', 'Environment report.docx', path.join('.git', 'config'), path.join('veiled', 'a.txt')]) writeFileSync(P('shut', n), 'words')
  for (const n of ['hidden.txt', 'veiled']) execFileSync('attrib', ['+h', P('shut', n)])
  const r = await ok<{ folders: string[]; files: Array<{ path: string }> }>('pc.list', { folder: P('shut') })
  assert.deepEqual([r.folders, r.files.map((f) => path.basename(f.path)).sort()], [[], ['Environment report.docx', 'key plan.pdf', 'keynote.pptx']])
  for (const n of ['.env', 'id_rsa', 'office.kdbx', 'hidden.txt', path.join('.git', 'config'), path.join('veiled', 'a.txt')]) assert.equal(await no('pc.read', { path: P('shut', n), part: 0, seen: '' }), 'kept-closed', n)
  for (const n of ['keynote.pptx', 'key plan.pdf', 'Environment report.docx']) await ok('pc.read', { path: P('shut', n), part: 0, seen: '' })
  assert.equal(await no('pc.copy', { files: [{ from: P('shut', '.env'), to: P('shut', 'b.txt'), seen: 'x' }] }, yes), 'kept-closed')
})

const dozen = async (from: string, to: string): Promise<{ files: Obj[] }> => {
  for (const d of [from, to]) mkdirSync(P(d), { recursive: true })
  const names = Array.from({ length: 12 }, (_, i) => `d${i}.txt`)
  for (const n of names) writeFileSync(P(from, n), `drawing ${n}`)
  const s = await seen(...names.map((n) => P(from, n)))
  return { files: names.map((n, i) => ({ from: P(from, n), to: P(to, n), seen: s[i] })) }
}

test('long work: Forge hears at once that it goes on, then how far, then the end; no second change meanwhile', { skip }, async () => {
  const w = send('pc.copy', await dozen('in', 'out'), yes)
  const first = await w.first
  assert.deepEqual([first.status, first.result.of], ['going', 12])
  assert.equal(await no('pc.folder', { path: P('x') }, yes), 'still-busy-with-the-last-one')
  await ok('pc.list', { folder: P() })
  const end = await w.end
  assert.deepEqual([end.status, end.result], ['done', { done: 12, notDone: [] }])
  const far = results.get(w.id)!.filter((r) => r.status === 'going').map((r) => Number(r.result.done))
  assert.ok(far.length >= 2 && far.at(-1)! > far[0]!, far.join())
  assert.equal(readdirSync(P('out')).length, 12)
  assert.deepEqual(readdirSync(path.join(home, 'work')), [], 'the note is gone once Forge has heard it')
})

test('long work stopped in Forge ends at the next file', { skip }, async () => {
  const w = send('pc.move', await dozen('in2', 'out2'), yes)
  await w.first
  stopAll = true
  const end = await w.end
  stopAll = false
  assert.equal(end.status, 'done')
  const not = end.result.notDone as Array<{ why: string }>
  assert.ok(not.length > 0 && not.every((n) => n.why === 'stopped-by-person'), JSON.stringify(end))
  assert.equal(readdirSync(P('in2')).length, not.length)
  assert.equal(readdirSync(P('in2')).length + readdirSync(P('out2')).length, 12)
})

test('power lost in the middle: no file is lost or doubled, and Forge hears that it was cut off', { skip }, async () => {
  const w = send('pc.move', await dozen('in3', 'out3'), yes)
  await w.first
  await restart({ hard: true })
  const end = await w.end
  assert.deepEqual([end.status, end.result.why, end.result.of], ['unsure', 'helper-was-restarted', 12])
  const [a, b] = [readdirSync(P('in3')), readdirSync(P('out3'))]
  assert.ok(a.length > 0 && b.length > 0, `${a.length} ${b.length}`)
  assert.equal(new Set([...a, ...b]).size, 12)
  assert.equal(a.length + b.length, 12)
})

/** What is left where it was after the work ended: it must be more than nothing, and stay the same. */
const rest = async (from: string, to: string): Promise<void> => {
  await sleep(500)
  const n = readdirSync(P(from)).length
  assert.ok(n > 0, 'the rest stays where it was')
  await sleep(700)
  assert.equal(readdirSync(P(from)).length, n, 'nothing moves any more')
  assert.equal(readdirSync(P(from)).length + readdirSync(P(to)).length, 12)
}

test('disconnected here in the middle: the work ends after the file in hand, and the window says how far it was', { skip }, async () => {
  const w = send('pc.move', await dozen('in4', 'out4'), yes)
  await w.first
  const { said: text } = (await tell({ do: 'forget' })) as { said?: string }
  assert.match(text!, /^This PC is no longer connected\. The work on files .* So far: \d+ of 12\.$/)
  await rest('in4', 'out4')
  await restart()
  assert.equal((await tell({ do: 'connect', address: at, code: 'AAAAA-AAAAA', name: 'Lab PC' })).ok, true)
  await until('connected', () => last() === 'Connected')
})

test('removed in Forge in the middle: the refused question ends the work', { skip }, async () => {
  const w = send('pc.move', await dozen('in5', 'out5'), yes)
  await w.first
  gone = true
  await until('it noticed', () => last() === 'Removed in Forge')
  await rest('in5', 'out5')
  gone = false
  await restart()
  assert.equal((await tell({ do: 'connect', address: at, code: 'AAAAA-AAAAA', name: 'Lab PC' })).ok, true)
  await until('connected', () => last() === 'Connected')
})

interface Look { window: number; seen: string; title: string; program: string; filled: Obj; items: Array<{ key: string; name: string; role: string; press: string | null }> }
const windows = async (): Promise<Array<{ window: number; title: string }>> => (await ok<{ windows: Array<{ window: number; title: string }> }>('apps.list')).windows
async function open(file: string | null, title: RegExp): Promise<number> {
  await ok('apps.open', { program: 'draw', file })
  for (const end = Date.now() + 15_000; Date.now() < end; await sleep(150)) { const w = (await windows()).find((x) => title.test(x.title)); if (w) return w.window }
  throw new Error('no window')
}
const look = async (window: number): Promise<Look> => ({ ...(await ok<Look>('apps.look', { window })), window })
const key = (l: Look, name: string): string => { const i = l.items.find((x) => x.name === name && x.press !== undefined); assert.ok(i, `${name} in ${JSON.stringify(l.items)}`); return i.key }
const drawn = (): string[] => { const f = path.join(dir, 'drawn.log'); return existsSync(f) ? read(f).split('\n').filter(Boolean) : [] }

test('"Save" in a program writes over its file: the old one is kept before the press and comes back', { skip }, async () => {
  const f = P('Note.txt')
  writeFileSync(f, 'the old note')
  const w = await open(f, /Note\.txt/)
  let l = await look(w)
  await ok('apps.type', { window: w, key: key(l, 'Note'), seen: l.seen, field: 'Note', text: 'the new note' })
  l = await look(w)
  assert.equal(await no('apps.press', { window: w, key: key(l, 'Save'), seen: l.seen, control: 'Save', program: 'draw', title: l.title, filled: l.filled }), 'needs-a-yes')
  await ok('apps.press', { window: w, key: key(l, 'Save'), seen: l.seen, control: 'Save', program: 'draw', title: l.title, filled: l.filled }, yes)
  await until('it was saved', () => read(f) === 'the new note')
  const [c] = await kept(f)
  assert.match(c!.why, /before a press in draw/)
  await ok('pc.back', old(f, c!.copy, (await seen(f))[0]!), yes)
  assert.equal(read(f), 'the old note')
})

test('the person takes the program: the coworker lets go, and may go on only after a pause and a fresh look', { skip }, async () => {
  const w = (await windows())[0]!.window
  let l = await look(w)
  const type = (text: string): Obj => ({ window: w, key: key(l, 'Note'), seen: l.seen, field: 'Note', text })
  await tell({ do: 'touch', window: String(w) })
  await sleep(200)
  assert.match((await tell({ do: 'banner' })).banner!.text, /You have it back/)
  assert.equal(await no('apps.type', type('mine')), 'person-took-over')
  l = await look(w)
  assert.equal(await no('apps.type', type('mine')), 'person-took-over', 'looking at once is not enough')
  assert.equal(l.items.find((i) => i.name === 'Note') !== undefined, true, 'reading is still allowed')
  await sleep(1400)
  assert.equal(await no('apps.type', type('mine')), 'person-took-over', 'time alone is not enough either')
  l = await look(w)
  await ok('apps.type', type('mine'))
})

test('words drawn in a window are found where they stand: once, several times, white on dark, and not at all', { skip }, async () => {
  const w = (await windows())[0]!.window
  const l = await look(w)
  const pic = await ok<{ width: number; height: number }>('apps.picture', { window: w })
  const k = pic.width / 620
  const find = (text: string): Promise<{ able: boolean; places: Array<{ x: number; y: number }> }> => ok('apps.find', { window: w, seen: l.seen, text })
  /** Where it was drawn on the paper, in the picture's own measure. */
  const at = (x: number, y: number): [number, number] => [((x + 20 + 8) * k * 1000) / pic.width, ((y + 160 + 31) * k * 1000) / pic.height]
  const close = (p: { x: number; y: number }, [x, y]: [number, number]): boolean => Math.abs(p.x - x) <= 25 && Math.abs(p.y - y) <= 15
  const t0 = Date.now()
  const once = await find('Submit bid')
  console.log(`read in ${Date.now() - t0} ms`)
  assert.ok(once.able && once.places.length === 1 && close(once.places[0]!, at(55, 299)), JSON.stringify([once, at(55, 299)]))
  const dark = await find('cancel ORDER')
  assert.ok(dark.places.length === 1 && close(dark.places[0]!, at(215, 299)), JSON.stringify([dark, at(215, 299)]))
  assert.equal((await find('Layer')).places.length, 2)
  assert.deepEqual((await find('Delete all')).places, [])
  assert.equal(await no('apps.find', { window: w, seen: 'f'.repeat(64), text: 'Submit bid' }), 'window-changed')
})

test('a place in a picture: the nearest named button first; a press only with a yes, on the same screen, once', { skip }, async () => {
  const w = (await windows())[0]!.window
  let l = await look(w)
  const pic = await ok<{ data: string; seen: string; title: string; width: number; height: number; drawn: boolean }>('apps.picture', { window: w })
  const jpg = Buffer.from(pic.data, 'base64')
  assert.deepEqual([jpg.subarray(0, 2).toString('hex'), pic.seen, pic.title, pic.drawn], ['ffd8', l.seen, l.title, true])
  if (process.env.COWORKERS_LAB_SHOW) writeFileSync(process.env.COWORKERS_LAB_SHOW, jpg)
  const near = (x: number, y: number): Promise<{ key: string | null; name: string | null; press: string | null; spot: string | null }> => ok('apps.near', { window: w, seen: l.seen, x: Math.round((x * 1000) / pic.width), y: Math.round((y * 1000) / pic.height) })
  // Where things stand in the window, taken from its size: it is 620 by 560 without scaling.
  const k = pic.width / 620
  const spotAt = (x: number, y: number): [number, number] => [(x + 8) * k, (y + 31) * k]
  // What the picture shows at a place is what a press there would hit, also on a screen set to 125 percent.
  const block = [[80, 220], [50, 190], [150, 250], [80, 300], [200, 220]].map(([x, y]) => { const [a, b] = spotAt(x!, y!); return [a / pic.width, b / pic.height] as const })
  assert.deepEqual(await colourAt(jpg, block), ['blue', 'blue', 'blue', 'white', 'white'])
  const zoom = await near(...spotAt(175, 72))
  assert.deepEqual([zoom.name, zoom.press, zoom.spot, zoom.key], ['Zoom', 'free', null, key(l, 'Zoom')])
  assert.equal((await near(...spotAt(130 + 90 + 6, 95))).name, 'Zoom', 'a little beside it')
  const press = async (x: number, y: number, over: Obj = {}, o: Obj = yes): Promise<Said> => { const n = await near(x, y); assert.equal(n.press, 'place'); return send('apps.pressat', { window: w, x: Math.round((x * 1000) / pic.width), y: Math.round((y * 1000) / pic.height), spot: n.spot, program: 'draw', title: l.title, ...over }, o).end }
  const [right, left] = [spotAt(20 + 370, 160 + 100), spotAt(20 + 80, 160 + 250)]
  const n = drawn().length
  assert.equal((await press(...right, {}, {})).result.why, 'needs-a-yes')
  assert.equal((await press(...right, { title: 'Another' })).result.why, 'not-on-the-card')
  assert.equal((await press(...right, { x: 10 })).result.why, 'not-on-the-card')
  assert.equal((await press(...right, { spot: 'p0' })).result.why, 'window-changed')
  assert.equal(drawn().length, n)
  const before_ = await near(...right)
  const first = await press(...right)
  assert.equal(first.status, 'done', JSON.stringify(first.result).slice(0, 300))
  const did = first.result as unknown as { changed: string; data: string }
  assert.equal(did.changed, 'yes', 'a mark was drawn there')
  const sheet = Buffer.from(did.data, 'base64')
  assert.equal(sheet.subarray(0, 2).toString('hex'), 'ffd8')
  if (process.env.COWORKERS_LAB_SHOW) writeFileSync(`${process.env.COWORKERS_LAB_SHOW}-after.jpg`, sheet)
  await until('it was drawn', () => drawn().length === n + 1)
  const [x, y] = /DRAWN (\d+),(\d+)/.exec(drawn().at(-1)!)!.slice(1).map(Number) as [number, number]
  assert.ok(Math.abs(x - 370) <= 4 && Math.abs(y - 100) <= 4, `pressed at ${x},${y}`)
  await sleep(200)
  assert.equal((await send('apps.pressat', { window: w, x: Math.round((right[0] * 1000) / pic.width), y: Math.round((right[1] * 1000) / pic.height), spot: before_.spot, program: 'draw', title: l.title }, yes).end).result.why, 'window-changed', 'that yes was for another picture')
  // Something comes up elsewhere in the window between the yes and the press: a box stops it, a small clock does not.
  const shown = await near(...left)
  const late = (): Promise<Said> => send('apps.pressat', { window: w, x: Math.round((left[0] * 1000) / pic.width), y: Math.round((left[1] * 1000) / pic.height), spot: shown.spot, program: 'draw', title: l.title }, yes).end
  const flag = (name: string): string => path.join(dir, name)
  writeFileSync(flag('box.on'), ''); await sleep(300)
  assert.equal((await late()).result.why, 'window-changed', 'a box came up')
  assert.equal(drawn().length, n + 1)
  rmSync(flag('box.on')); writeFileSync(flag('clock.on'), ''); await sleep(300)
  assert.equal((await late()).status, 'done', 'a clock that moves on is no reason to stop')
  rmSync(flag('clock.on')); await sleep(200)
  await until('the second press', () => drawn().length === n + 2)
  assert.equal((await press(...left)).result.why, 'same-press-same-screen')
  assert.equal(drawn().length, n + 2)
  // Private windows: by their title, and by a password field.
  for (const name of ['Accounts', 'Lock']) {
    const v = name === 'Accounts' ? w : await open(null, /^New/)
    l = await look(v)
    await ok('apps.click', { window: v, key: key(l, name), seen: l.seen, control: name })
    await sleep(300)
    assert.equal(await no('apps.picture', { window: v }), 'private-window', name)
    assert.equal(await no('apps.look', { window: v }), 'private-window', name)
    assert.equal(await no('apps.near', { window: v, seen: l.seen, x: 500, y: 500 }), 'private-window')
    assert.equal(await no('apps.find', { window: v, seen: l.seen, text: 'Submit bid' }), 'private-window')
  }
})

test('without the mark of an admin a place is never pressed, and after a restart no old place counts', { skip }, async () => {
  await restart({ between: () => { const s = settings(); writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ ...s, lab: [{ ...s.lab[0], drawn: false }] })) } })
  const w = await open(null, /^New/)
  const l = await look(w)
  const n = await ok<{ press: string | null; spot: string }>('apps.near', { window: w, seen: l.seen, x: 640, y: 520 })
  assert.equal(n.press, null)
  const was = drawn().length
  assert.equal(await no('apps.pressat', { window: w, x: 640, y: 520, spot: n.spot, program: 'draw', title: l.title }, yes), 'not-allowed-in-this-program')
  await sleep(200)
  assert.equal(drawn().length, was)
})
