import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

// The projection bridge (scripts/registry-project.ts) answers on stdout with
// megabytes of JSON; the reader (services/ingest) may be slower than the writer.
test('writeAndExit delivers every byte of a large reply to a slow pipe reader before exiting', async () => {
  const size = 6 * 1024 * 1024
  const mod = path.resolve('scripts/lib/write-and-exit.ts')
  const code = `require(${JSON.stringify(mod)}).writeAndExit('x'.repeat(${size}) + '\\n', 3)`
  const child = spawn(process.execPath, ['--import', 'tsx', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  const closed = new Promise<number | null>((r) => child.on('close', (c) => r(c)))
  let got = 0
  // Reader lags: nothing is read for 1.5 s, so the pipe fills while the child is still writing.
  await new Promise((r) => setTimeout(r, 1500))
  child.stdout.on('data', (b: Buffer) => { got += b.length })
  const exit = await closed
  assert.equal(exit, 3)
  assert.equal(got, size + 1)
})
