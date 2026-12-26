import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { test } from 'node:test'

import { Errands } from '../../../lib/coworkers/errands'
import { workOut } from '../../../lib/coworkers/tools-math'
import { Worker, type WorkerConfig } from '../../../lib/coworkers/worker'
import { readSettings } from '../../../lib/coworkers/worker-settings'

test('sums: the usual order, Indian and Western commas, percent, and nothing that is not a sum', () => {
  const right: Array<[string, number]> = [
    ['0.1 + 0.2', 0.3], ['2 + 3 * 4', 14], ['(2 + 3) * 4', 20], ['-2 ^ 2', -4], ['2 ^ 3 ^ 2', 512], ['2 ^ -1', 0.5], ['10 - 3 - 2', 5], ['100 / 10 / 2', 5], ['1,50,000 * 2', 300000],
    ['1,234,567.5 + .5', 1234568], ['1,200 * 18%', 216], ['(45 - 3 - 3) × 28 ÷ 2', 546], ['sqrt(144) + round(2.5)', 15], ['--3', 3], ['12.5 * 9.29', 116.125], ['0.6 * 1200', 720], ['5 % ', 0.05],
  ]
  for (const [sum, answer] of right) assert.equal(workOut(sum), answer, sum)
  for (const bad of ['', '2 +', '(2', '2)', '2 3', '1 / 0', '1,5', '12 sqm', '2 ** 3', 'process.exit()', 'constructor(1)', '1e999', 'sqrt 4', 'sqrt(-1)', '9^9^9', '()', '1.2.3']) assert.throws(() => workOut(bad), { name: 'NotDoneError' }, bad)
})

test('settings: every missing or wrong one is named, and no value is repeated', () => {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const pub = (k: typeof pair): string => k.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const good = {
    DATABASE_URL: 'postgres://x', COWORKERS_ORG_IDS: 'a, b', COWORKERS_FORGE_HOSTS: 'forge.test', COWORKERS_TICKET_KEY: `k1:${randomBytes(32).toString('base64')}`,
    COWORKERS_COMMAND_PRIVATE_KEY: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), COWORKERS_COMMAND_KEY: pub(pair), COWORKERS_KEY_OPEN_AI: 'model-key',
    COWORKERS_BOOK_DIR: '/srv/coworkers-book',
  }
  const r = readSettings(good)
  assert.ok(r.ok)
  assert.deepEqual([r.settings.orgIds, r.settings.atOnce, r.settings.searchUrl, r.settings.modelKey('open-ai'), r.settings.modelKey('nope'), r.settings.modelKey('../X')], [['a', 'b'], 4, null, 'model-key', null, null])
  assert.equal(r.settings.modelKey('dgx'), null, 'not set')
  assert.equal(r.settings.bookDir, '/srv/coworkers-book')
  assert.deepEqual([r.settings.browserUrl, r.settings.signInSecret], [null, ''], 'without its settings there is no own browser and no kept sign-in')
  const withBrowser = readSettings({ ...good, COWORKERS_BROWSER_URL: 'https://browser.test:9000', FIELD_ENCRYPTION_KEY: 'x'.repeat(32) })
  assert.ok(withBrowser.ok)
  assert.deepEqual([withBrowser.settings.browserUrl, withBrowser.settings.signInSecret.length], ['https://browser.test:9000', 32])
  const withLine = readSettings({ ...good, COWORKERS_BROWSER_URL: 'http://127.0.0.1:7070', COWORKERS_BROWSER_LINE: 'https://forge.example.com' })
  assert.equal(withLine.ok && withLine.settings.browserLine, 'https://forge.example.com')
  // Tickets travel over this line: never in the open, never to a place with a path or a name in front.
  for (const bad of ['http://forge.example.com', 'https://a@forge.example.com', 'https://forge.example.com/x']) assert.ok(!readSettings({ ...good, COWORKERS_BROWSER_URL: 'http://127.0.0.1:7070', COWORKERS_BROWSER_LINE: bad }).ok, bad)
  const aps = { APS_CLIENT_ID: 'AbcDef0123456789AbcDef0123456789', APS_CLIENT_SECRET: ['Zy98765', '43210Zy98'].join('') }
  const withAutodesk = readSettings({ ...good, ...aps })
  assert.deepEqual([r.settings.autodesk, withAutodesk.ok && withAutodesk.settings.autodesk?.clientId], [null, aps.APS_CLIENT_ID])
  for (const half of [{ APS_CLIENT_ID: aps.APS_CLIENT_ID }, { APS_CLIENT_SECRET: aps.APS_CLIENT_SECRET }]) {
    const got = readSettings({ ...good, ...half })
    assert.ok(!got.ok && got.problems.length === 1 && /^APS_CLIENT_ID/.test(got.problems[0]!) && !Object.values(aps).some((v) => got.problems[0]!.includes(v)), 'half a pair is said, without its value')
  }
  const wrong: Array<[string, string]> = [
    ['DATABASE_URL', ''], ['COWORKERS_ORG_IDS', ' , '], ['COWORKERS_FORGE_HOSTS', ''], ['COWORKERS_TICKET_KEY', `k1:${Buffer.from('short-secret').toString('base64')}`], ['COWORKERS_TICKET_KEYS_OLD', 'bad'],
    ['COWORKERS_COMMAND_PRIVATE_KEY', 'not-a-key'], ['COWORKERS_COMMAND_KEY', pub(other)], ['COWORKERS_SEARCH_URL', 'file:///secret'], ['COWORKERS_SEARCH_URL_2', 'file:///secret'], ['COWORKERS_SEARCH_URL_2', 'https://me:pass@search.example/'], ['COWORKERS_COPIES_URL', 'http://copies.example'], ['COWORKERS_COPIES_URL', 'https://copies.example/web/'], ['COWORKERS_AT_ONCE', '0'], ['COWORKERS_MODEL_PLACES', '2.5'],
    // The list of what was deleted: without its own folder a restore would bring deleted things back.
    ['COWORKERS_BOOK_DIR', ''], ['COWORKERS_BOOK_DIR', 'book/here'],
    ['COWORKERS_BROWSER_URL', 'browser.test:9000'], ['COWORKERS_BROWSER_URL', 'https://someone@browser.test'], ['COWORKERS_BROWSER_URL', 'https://browser.test/path'],
    ['COWORKERS_BROWSER_LINE', 'https://forge.example.com'], ['COWORKERS_CODE_BOX', 'yes'],
    ['COWORKERS_CODE_PYTHON', '/home/me/py /etc'], ['COWORKERS_CODE_PYTHON', '/home/me/../../etc'], ['COWORKERS_CODE_PYTHON', '/'],
  ]
  for (const [name, value] of wrong) {
    const got = readSettings({ ...good, [name]: value })
    assert.equal(got.ok, false, name)
    if (got.ok) continue
    assert.equal(got.problems.length, 1, name)
    assert.match(got.problems[0]!, new RegExp(name.replace(/_KEY$/, '_')))
    if (value.trim().length > 3) assert.ok(!got.problems[0]!.includes(value))
  }
  const none = readSettings({})
  assert.equal(none.ok === false && none.problems.length, 6)
})

test('told to stop, the worker lets go of its jobs at once, so another one can take them up', async () => {
  let left = 0
  const w = new Worker({ db: { tx: async () => [] }, gate: {}, door: {}, runner: { runOne: async () => null, leave: () => { left++ } } } as unknown as WorkerConfig, () => 1)
  w.stop()
  assert.equal(left, 1)
  await w.keepGoing(1)
})

test('the worker’s round: lost answers are looked up before anything else is closed, once in half a minute, and one part that breaks stops no other', async () => {
  const did: string[] = []
  const part = (name: string, breaks = false) => async (): Promise<never[]> => { did.push(name); if (breaks) throw new Error('x'); return [] }
  const cfg = {
    db: { tx: async (fn: (q: unknown) => Promise<unknown>) => fn(async (sql: string) => (/DISTINCT/.test(sql) ? [{ o: 'firm-a' }, { o: 'firm-b' }] : [])) },
    gate: { lookAgain: part('look', true), sweep: part('gate') }, door: { sweep: part('door') },
    runner: { runOne: async () => null, wakeLost: part('wake') }, schedules: { startDue: part('due', true) }, memory: part('memory'), tidy: part('tidy'),
  } as unknown as WorkerConfig
  let now = 10_000_000
  const broken: string[] = []
  const w = new Worker({ ...cfg, onError: (p) => broken.push(p) }, () => now)
  await w.tick()
  assert.deepEqual(did, ['due', 'tidy', 'look', 'gate', 'door', 'wake', 'gate', 'door', 'wake', 'memory'])
  assert.deepEqual(broken, ['start due', 'look again'])
  did.length = 0
  now += 29_999
  await w.tick()
  assert.deepEqual(did, [])
  now += 1
  await w.tick()
  assert.deepEqual(did, ['due', 'look', 'gate', 'door', 'wake', 'gate', 'door', 'wake', 'memory'], 'tidying waits for its hour')
})

test('a model that does not answer holds up the memory only: start times and bells go on', async () => {
  let [due, asked, now] = [0, 0, 10_000_000]
  let free = (): void => {}
  const w: Worker = new Worker({
    db: { tx: async () => [] }, gate: { lookAgain: async () => {} }, door: {}, runner: { runOne: async () => null, leave: () => {} },
    schedules: { startDue: async () => { due++; now += 30_000; if (due === 3) { w.stop(); free() } return 0 } }, memory: () => { asked++; return new Promise<void>((r) => { free = r }) },
  } as unknown as WorkerConfig, () => now)
  await w.keepGoing(1)
  assert.deepEqual([due, asked], [3, 1])
})

test('the database is away for a moment: the round is lost, the program goes on', async () => {
  const said: string[] = []
  let asked = 0
  const e: Errands = new Errands([{ name: 'work', go: async () => { said.push('worked'); e.stop(); return true } }], (part, x) => said.push(`${part}: ${(x as Error).message}`), async () => { asked += 1; if (asked < 3) throw new Error('the line was cut'); return true })
  await e.keepGoing(1)
  assert.deepEqual(said, ['may it work: the line was cut', 'may it work: the line was cut', 'worked'])
})
