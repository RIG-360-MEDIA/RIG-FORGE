/** Forge's own web app for a test in the browser: built and served as on the real server. */
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const NEXT = 'node_modules/next/dist/bin/next'

/** With LAB_DEV=1 it is compiled on the way instead. Some files are then loaded twice, and Forge's own functions lose the company. */
export async function startNext(port: number, env: NodeJS.ProcessEnv): Promise<ChildProcess> {
  const dev = process.env.LAB_DEV === '1'
  // A group of its own on Linux, so its helpers can be stopped with it.
  const run = (...args: string[]): ChildProcess => spawn(process.execPath, [NEXT, ...args], { detached: process.platform !== 'win32', env: dev ? env : { ...env, NODE_ENV: 'production' } })
  if (dev) return run('dev', '-p', String(port))
  const p = run('build')
  let said = ''
  const heard = (d: Buffer): void => { said += d }
  p.stdout?.on('data', heard)
  p.stderr?.on('data', heard)
  const code = await new Promise((done) => p.on('close', done))
  const shots = process.env.COWORKERS_SHOTS
  if (code !== 0 && shots) { mkdirSync(shots, { recursive: true }); writeFileSync(path.join(shots, 'failed-build.txt'), said.slice(-20_000)) }
  assert.equal(code, 0, `next build: ${said.split('\n').filter((l) => l.trim() && !/rowserslist|code-tree-hash|caniuse/.test(l)).join(' ').slice(-600)}`)
  return run('start', '-p', String(port))
}
