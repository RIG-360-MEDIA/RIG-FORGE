// judge-31 R1: after #31, GET /api/config-status accepts only an admin session or the
// eval account (OWN-19); a shared-secret caller gets 401. The deploy gate's rollback class
// reads the live config_hash there, so it must call as the eval account (forge-token
// cookie from EVAL_SESSION_TOKEN, same convention as scripts/ops/forge_probes.py) and must
// never send x-cron-secret. Without the session the hash is unknown and the rollback class
// refuses (fail closed). The module is imported dynamically so each case fails on its own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const GATE = path.join('scripts', 'ops', 'deploy-gate.mjs')
const H1 = '1'.repeat(64)
const APP = 'https://forge.example.test'

type Call = { url: string; headers: Record<string, string> }
function fakeFetch(status: number, body: unknown) {
  const calls: Call[] = []
  const fn = async (url: string | URL, init: { headers?: Record<string, string> } = {}) => {
    calls.push({ url: String(url), headers: Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])) })
    return { ok: status >= 200 && status < 300, status, json: async () => body }
  }
  return { fn, calls }
}

async function reader() {
  // @ts-expect-error plain ESM script without types
  const mod = await import('../../scripts/ops/deploy-gate.mjs')
  assert.equal(typeof mod.readLiveConfigHash, 'function', 'deploy-gate.mjs must export readLiveConfigHash(env, fetch)')
  return mod.readLiveConfigHash as (env: Record<string, string | undefined>, f: unknown) => Promise<string | null>
}

test('config-status is read as the eval account: forge-token cookie, never x-cron-secret', async () => {
  const read = await reader()
  const { fn, calls } = fakeFetch(200, { config_hash: H1 })
  const hash = await read({ APP_URL: APP, EVAL_SESSION_TOKEN: 'evaltok', CRON_SECRET: 'cronsecret' }, fn)
  assert.equal(hash, H1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${APP}/api/config-status`)
  assert.equal(calls[0].headers.cookie, 'forge-token=evaltok')
  assert.equal('x-cron-secret' in calls[0].headers, false, 'x-cron-secret must not be sent')
  assert.ok(!Object.values(calls[0].headers).some((v) => v.includes('cronsecret')), 'CRON_SECRET must not be sent in any header')
})

test('no eval session: no request is made and the hash is unknown (rollback refuses)', async () => {
  const read = await reader()
  const { fn, calls } = fakeFetch(200, { config_hash: H1 })
  assert.equal(await read({ APP_URL: APP, CRON_SECRET: 'cronsecret' }, fn), null)
  assert.equal(calls.length, 0)
})

test('401/403 or a malformed body gives an unknown hash, not a guess', async () => {
  const read = await reader()
  for (const [status, body] of [[401, {}], [403, {}], [200, {}], [200, { config_hash: 42 }]] as const) {
    const { fn } = fakeFetch(status, body)
    assert.equal(await read({ APP_URL: APP, EVAL_SESSION_TOKEN: 'evaltok' }, fn), null, `status ${status}`)
  }
  const throwing = async () => { throw new Error('network down') }
  assert.equal(await read({ APP_URL: APP, EVAL_SESSION_TOKEN: 'evaltok' }, throwing), null)
})

test('deploy-gate.mjs source never sends x-cron-secret', () => {
  assert.doesNotMatch(fs.readFileSync(GATE, 'utf8'), /x-cron-secret/i)
})

test('deploy.yml passes EVAL_SESSION_TOKEN to the gate and no longer passes CRON_SECRET', () => {
  const wf = fs.readFileSync(path.join('.github', 'workflows', 'deploy.yml'), 'utf8')
  assert.match(wf, /EVAL_SESSION_TOKEN:\s*\$\{\{\s*secrets\.EVAL_SESSION_TOKEN\s*\}\}/)
  assert.doesNotMatch(wf, /CRON_SECRET/)
})
