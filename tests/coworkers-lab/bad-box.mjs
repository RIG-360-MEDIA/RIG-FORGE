// Tries what a hostile document's code would try. Started by office.test.ts exactly as the real box is.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'

const root = process.argv[2]
const code = (fn) => { try { const r = fn(); return r?.error?.code ?? 'it worked' } catch (e) { return e.code ?? String(e) } }
process.send({
  write: code(() => writeFileSync(`${root}/planted.txt`, 'x')),
  read: code(() => readFileSync(`${root}/package.json`)),
  start: code(() => spawnSync(process.execPath, ['--version'])),
  thread: code(() => new Worker('1', { eval: true })),
  secret: process.env.COWORKERS_TEST_SECRET ?? 'none',
})
