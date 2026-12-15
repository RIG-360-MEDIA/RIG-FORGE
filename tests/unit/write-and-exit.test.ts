import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

// The projection bridge (scripts/registry-project.ts) answers on stdout with
// megabytes of JSON; the reader (services/ingest) may be slower than the writer.
test('writeAndExit delivers every byte of a large reply to a slow pipe reader before exiting', async () => {
  const size = 6 * 1024 * 1024
  const mod = path.resolve('scripts/lib/write-and-exit.ts')
  const code = `import { writeAndExit } from ${JSON.stringify(mod)}; writeAndExit('x'.repeat(${size}) + '\\n', 3)`
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] })
  child.stdout.pause()
  await new Promise((r) => setTimeout(r, 1500)) // reader lags: the pipe fills before anything is read
  let got = 0
  child.stdout.on('data', (b: Buffer) => { got += b.length })
  child.stdout.resume()
  const exit = await new Promise<number | null>((r) => child.on('close', (c) => r(c)))
  assert.equal(exit, 3)
  assert.equal(got, size + 1)
})
