import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { test } from 'node:test'

import { workOut } from '../../../lib/coworkers/tools-math'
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
  }
  const r = readSettings(good)
  assert.ok(r.ok)
  assert.deepEqual([r.settings.orgIds, r.settings.atOnce, r.settings.searchUrl, r.settings.modelKey('open-ai'), r.settings.modelKey('nope'), r.settings.modelKey('../X')], [['a', 'b'], 4, null, 'model-key', null, null])
  const wrong: Array<[string, string]> = [
    ['DATABASE_URL', ''], ['COWORKERS_ORG_IDS', ' , '], ['COWORKERS_FORGE_HOSTS', ''], ['COWORKERS_TICKET_KEY', `k1:${Buffer.from('short-secret').toString('base64')}`], ['COWORKERS_TICKET_KEYS_OLD', 'bad'],
    ['COWORKERS_COMMAND_PRIVATE_KEY', 'not-a-key'], ['COWORKERS_COMMAND_KEY', pub(other)], ['COWORKERS_SEARCH_URL', 'file:///secret'], ['COWORKERS_AT_ONCE', '0'], ['COWORKERS_MODEL_PLACES', '2.5'],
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
  assert.equal(none.ok === false && none.problems.length, 5)
})
