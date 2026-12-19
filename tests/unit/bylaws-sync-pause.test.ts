// S1.08 missing-items 4 / waiver M-15: the bylaws sync stays paused from the
// B1 switch. One switch, BYLAWS_SYNC_PAUSED (the one flag grammar), checked by
// every sync entry point: the nightly cron (forgie-crons.yml -> POST
// /api/cron/bylaws-sync), the admin "Reindex" button (POST
// /api/nas/bylaws/reindex) and startBylawsBackfill() itself (also the box
// runner request, BYLAWS_BACKFILL_RUNNER=box). Paused = skip, with the reason logged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'

type Env = Record<string, string | undefined>

async function pauseModule() {
  return (await import('../../lib/rag/sync-pause')) as {
    bylawsSyncPause: (env?: Env) => { paused: boolean; reason: string | null }
    BylawsSyncPausedError: new (reason: string) => Error
  }
}

function withEnv<T>(env: Env, fn: () => Promise<T>): Promise<T> {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  return fn().finally(() => {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  })
}

function captureWarnings(): { lines: string[]; restore: () => void } {
  const lines: string[] = []
  const warn = console.warn
  console.warn = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  return { lines, restore: () => { console.warn = warn } }
}

test('bylawsSyncPause: off by default; on by the one grammar; a value outside the grammar pauses (fail safe)', async () => {
  const { bylawsSyncPause } = await pauseModule()
  assert.deepEqual(bylawsSyncPause({}), { paused: false, reason: null })
  assert.deepEqual(bylawsSyncPause({ BYLAWS_SYNC_PAUSED: '0' }), { paused: false, reason: null })
  assert.deepEqual(bylawsSyncPause({ BYLAWS_SYNC_PAUSED: ' false ' }), { paused: false, reason: null })
  const on = bylawsSyncPause({ BYLAWS_SYNC_PAUSED: '1' })
  assert.equal(on.paused, true)
  assert.match(on.reason ?? '', /BYLAWS_SYNC_PAUSED/)
  const why = bylawsSyncPause({ BYLAWS_SYNC_PAUSED: 'TRUE', BYLAWS_SYNC_PAUSED_REASON: 'B1 switch: bylaws_live points at the hybrid collection' })
  assert.equal(why.paused, true)
  assert.match(why.reason ?? '', /hybrid collection/)
  const typo = bylawsSyncPause({ BYLAWS_SYNC_PAUSED: 'yes' })
  assert.equal(typo.paused, true, 'a typo must never let the sync write')
  assert.match(typo.reason ?? '', /not in the flag grammar/)
})

test('cron POST /api/cron/bylaws-sync skips with the reason while paused and logs it; nothing is started', async () => {
  const secret = ['cron', 'pause', 'test', '0123'].join('-')
  await withEnv({ CRON_SECRET: secret, BYLAWS_SYNC_PAUSED: '1', BYLAWS_SYNC_PAUSED_REASON: 'S1.08 switch window' }, async () => {
    const { POST } = await import('../../app/api/cron/bylaws-sync/route')
    const log = captureWarnings()
    let res: Response
    try {
      res = await POST(new NextRequest('http://localhost/api/cron/bylaws-sync', { method: 'POST', headers: { 'x-cron-secret': secret } }))
    } finally { log.restore() }
    assert.equal(res.status, 200)
    const body = await res.json() as { data: { skipped?: string; paused?: boolean } }
    assert.equal(body.data.paused, true)
    assert.match(body.data.skipped ?? '', /paused/i)
    assert.match(body.data.skipped ?? '', /S1\.08 switch window/)
    assert.ok(log.lines.some((l) => /\[bylaws-sync\].*paused.*S1\.08 switch window/i.test(l)), `logged: ${log.lines.join(' | ')}`)
  })
})

test('cron POST without the secret is still 401 while paused (the pause does not open the route)', async () => {
  await withEnv({ CRON_SECRET: ['cron', 'pause', 'auth', '4567'].join('-'), BYLAWS_SYNC_PAUSED: '1' }, async () => {
    const { POST } = await import('../../app/api/cron/bylaws-sync/route')
    const res = await POST(new NextRequest('http://localhost/api/cron/bylaws-sync', { method: 'POST' }))
    assert.equal(res.status, 401)
  })
})

test('startBylawsBackfill() refuses while paused, before any database, NAS or box call, and logs the reason', async () => {
  const { BylawsSyncPausedError } = await pauseModule()
  await withEnv({ BYLAWS_SYNC_PAUSED: '1', BYLAWS_SYNC_PAUSED_REASON: 'alias on hybrid', BYLAWS_BACKFILL_RUNNER: 'box' }, async () => {
    const { startBylawsBackfill } = await import('../../lib/rag/bylaws-backfill')
    const log = captureWarnings()
    try {
      await assert.rejects(startBylawsBackfill('trijya'), (e: unknown) => e instanceof BylawsSyncPausedError && /alias on hybrid/.test((e as Error).message))
    } finally { log.restore() }
    assert.ok(log.lines.some((l) => /\[bylaws-sync\].*paused/i.test(l)))
  })
})

test('admin POST /api/nas/bylaws/reindex checks the pause before starting a run and answers 423 with the reason', () => {
  const src = readFileSync('app/api/nas/bylaws/reindex/route.ts', 'utf8')
  const post = src.slice(src.indexOf('export async function POST'), src.indexOf('export async function GET'))
  const pauseAt = post.indexOf('bylawsSyncPause(')
  assert.ok(pauseAt > 0, 'the reindex POST must call bylawsSyncPause()')
  assert.ok(pauseAt < post.indexOf('startBylawsBackfill('), 'the pause is checked before a run is started')
  assert.match(post, /423/)
})
