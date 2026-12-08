// Gaps A13 + F10: Forge reads the box's tombstones and hands bylaws backfills
// to the box job when BYLAWS_BACKFILL_RUNNER=box. A local HTTP server stands
// in for the connector (scripts/nas-connector/ops_routes.py).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'

const seen: string[] = []
const server = http.createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`)
  res.setHeader('Content-Type', 'application/json')
  if (req.url?.startsWith('/indexer/tombstones')) {
    res.end(JSON.stringify({ count: 1, tombstones: [{ server: 'WD', path: '/a/old.pdf', removedAt: 1796700000, passages: 4 }] }))
  } else if (req.method === 'POST' && req.url === '/jobs/bylaws') {
    res.end(JSON.stringify({ runId: 'abc123', status: 'requested', requestedAt: '2026-12-08T10:00:00Z', started: true }))
  } else if (req.url === '/jobs/bylaws?runId=nope') {
    res.statusCode = 404
    res.end('{}')
  } else if (req.url?.startsWith('/jobs/bylaws')) {
    res.end(JSON.stringify({ runId: 'abc123', status: 'running', results: { files: { INDEXED: 3 } } }))
  } else {
    res.statusCode = 500
    res.end('{}')
  }
})

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  process.env.TRIJYA_NAS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())

test('A13: tombstones are read from the box', async () => {
  const { nasTombstones } = await import('../../lib/nas/client')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const t = await runWithOrg('trijya', () => nasTombstones(1796000000.7, 'bylaws'))
  assert.deepEqual(t, [{ server: 'WD', path: '/a/old.pdf', removedAt: 1796700000, passages: 4 }])
  assert.ok(seen.includes('GET /indexer/tombstones?since=1796000000&source=bylaws&limit=5000'), seen.join('\n'))
})

test('F10: runner switch', async () => {
  const { bylawsRunsOnBox } = await import('../../lib/rag/bylaws-backfill')
  delete process.env.BYLAWS_BACKFILL_RUNNER
  assert.equal(bylawsRunsOnBox(), false)
  process.env.BYLAWS_BACKFILL_RUNNER = ' Box '
  assert.equal(bylawsRunsOnBox(), true)
  delete process.env.BYLAWS_BACKFILL_RUNNER
})

test('F10: a delegated backfill starts on the box, not in this process', async () => {
  process.env.BYLAWS_BACKFILL_RUNNER = 'box'
  const { startBylawsBackfill } = await import('../../lib/rag/bylaws-backfill')
  const { runWithOrg } = await import('../../lib/tenant-context')
  const r = await runWithOrg('trijya', () => startBylawsBackfill('trijya'))
  assert.equal(r.runId, 'abc123')
  assert.equal(r.started, true)
  assert.equal(r.startedAt.toISOString(), '2026-12-08T10:00:00.000Z')
  assert.ok(seen.includes('POST /jobs/bylaws'))
  delete process.env.BYLAWS_BACKFILL_RUNNER
})

test('F10: box run status, and an unknown run is null', async () => {
  const { nasBylawsJob } = await import('../../lib/nas/client')
  const { runWithOrg } = await import('../../lib/tenant-context')
  assert.equal((await runWithOrg('trijya', () => nasBylawsJob(null)))?.status, 'running')
  assert.equal(await runWithOrg('trijya', () => nasBylawsJob('nope')), null)
})
