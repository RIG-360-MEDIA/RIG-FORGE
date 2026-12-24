/** Forge's own web app for a test in the browser: built and served as on the real server. */
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const NEXT = 'node_modules/next/dist/bin/next'

/** A built Forge is big and the test server is shared: nothing of it stays. Only folders made for these tests are touched. */
function clearBuilt(dist: string | undefined): void {
  assert.match(dist ?? '', /^\.next-suite-dev-[\w-]+$/, 'a folder of the tests')
  rmSync(dist!, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}

/** Stops it with all its helpers and takes away what was built. */
export function stopNext(app: ChildProcess | null | undefined, dist: string): void {
  if (app?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f'])
    else try { process.kill(-app.pid, 'SIGKILL') } catch { /* it has already ended */ }
  }
  clearBuilt(dist)
}

/** With LAB_DEV=1 it is compiled on the way instead. Some files are then loaded twice, and Forge's own functions lose the company. */
export async function startNext(port: number, env: NodeJS.ProcessEnv): Promise<ChildProcess> {
  const dev = process.env.LAB_DEV === '1'
  // What a run that was stopped by force left behind.
  clearBuilt(env.NEXT_DIST_DIR)
  // A group of its own on Linux, so its helpers can be stopped with it.
  const run = (...args: string[]): ChildProcess => spawn(process.execPath, [NEXT, ...args], { detached: process.platform !== 'win32', env: dev ? env : { ...env, NODE_ENV: 'production' } })
  if (dev) return run('dev', '-p', String(port))
  let said = ''
  let code: unknown
  // The build fetches the letters from Google each time. When they do not come it is tried again; any other fault counts at once.
  for (let i = 0; i < 3; i++) {
    said = ''
    const p = run('build')
    const heard = (d: Buffer): void => { said += d }
    p.stdout?.on('data', heard)
    p.stderr?.on('data', heard)
    code = await new Promise((done) => p.on('close', done))
    if (code === 0 || !/An error occurred in `next\/font`/.test(said)) break
  }
  const shots = process.env.COWORKERS_SHOTS
  if (code !== 0 && shots) { mkdirSync(shots, { recursive: true }); writeFileSync(path.join(shots, 'failed-build.txt'), said.slice(-20_000)) }
  assert.equal(code, 0, `next build: ${said.split('\n').filter((l) => l.trim() && !/rowserslist|code-tree-hash|caniuse/.test(l)).join(' ').slice(-600)}`)
  return run('start', '-p', String(port))
}
