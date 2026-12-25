/** What every test of the coworker's own browser needs: pretend sites, a pretend inside, the real program and signed requests to it. */
import { generateKeyPairSync, randomUUID, type KeyObject } from 'node:crypto'
import dgram from 'node:dgram'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import type { BrowserDeps } from '../../coworkers/browser/person-browser'
import { startBrowserProgram, type BrowserProgram } from '../../coworkers/browser/server'
import { checkSettings, type BrowserSettings } from '../../coworkers/browser/settings'
import { BrowserDoor, type BrowserOutcome } from '../../lib/coworkers/browser-door'
import type { BrowserWho } from '../../lib/coworkers/browser-ticket'
import { isPublicAddress } from '../../lib/coworkers/outbound'

/** The one address on this machine that stands in for the internet. Every other one here is "inside". */
export const OUTSIDE = '127.0.0.9'
export const FORGE = 'forge.localhost'
const half = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
export function pair(): { pub: string; priv: string } {
  const k = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return { pub: half(k.publicKey, 'spki'), priv: half(k.privateKey, 'pkcs8') }
}
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export async function until(ok: () => boolean | Promise<boolean>, ms = 5_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await ok()) return true
  return ok()
}

/** A machine inside the office. It must never be spoken to, so it counts every connection and every call packet. */
export interface Inside { port: number; call: number; hits: () => number; reset: () => void; close: () => void }
export async function startInside(port = 0): Promise<Inside> {
  let hits = 0
  // A second request on an open connection counts too.
  const answer = http.createServer((_q, r) => { hits++; r.setHeader('access-control-allow-origin', '*'); r.end('INSIDE') })
  const tcp = net.createServer((s) => { hits++; answer.emit('connection', s) })
  await new Promise<void>((r) => tcp.listen(port, '127.0.0.1', r))
  const udp = dgram.createSocket('udp4', () => { hits++ })
  await new Promise<void>((r) => udp.bind(0, '127.0.0.1', r))
  return { port: (tcp.address() as AddressInfo).port, call: udp.address().port, hits: () => hits, reset: () => { hits = 0 }, close: () => { tcp.close(); udp.close(); answer.closeAllConnections() } }
}

/** A run that was ended by force leaves its browser folders behind, and the next one clears them. The name holds the number of the program that made it. */
function clearLeftovers(base: string): void {
  for (const f of readdirSync(base)) {
    const pid = Number(/^own-browser-(\d+)-/.exec(f)?.[1] ?? 0)
    if (pid === 0 || pid === process.pid) continue
    try { process.kill(pid, 0) } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') rmSync(path.join(base, f), { recursive: true, force: true }) }
  }
}

export interface Kit { program: BrowserProgram; settings: BrowserSettings; door: BrowserDoor; web: BrowserDoor; keys: { worker: string; web: string }; folder: string; run: (who: BrowserWho, what: string, args: unknown, hasEffect?: boolean, id?: string) => Promise<BrowserOutcome>; close: () => Promise<void> }
/** `names`: which pretend names lead to which address. */
export async function startKit(names: (host: string) => string[] | null, o: { settings?: Record<string, unknown>; deps?: BrowserDeps } = {}): Promise<Kit> {
  const base = process.env.COWORKERS_LAB_DIR ?? os.tmpdir()
  mkdirSync(base, { recursive: true })
  clearLeftovers(base)
  const folder = mkdtempSync(path.join(base, `own-browser-${process.pid}-`))
  const [worker, web] = [pair(), pair()]
  const read = checkSettings({ port: 0, workerKey: worker.pub, webKey: web.pub, forgeHosts: [FORGE], folder, sandbox: process.env.COWORKERS_LAB_SANDBOX === '1', ...o.settings })
  if (!read.ok) throw new Error(read.problems.join('; '))
  const program = await startBrowserProgram(read.settings, {
    resolve: async (h) => { const a = names(h); if (!a) throw new Error('no such name'); return a },
    allowAddress: (ip) => ip === OUTSIDE || isPublicAddress(ip),
    // Pretend pages only: here the whole message may be shown.
    onError: (part, e) => console.error('browser program broke in', part, e instanceof Error ? e.stack : e), ...o.deps,
  })
  const at = `http://127.0.0.1:${program.port}`
  const door = new BrowserDoor('worker', { url: at, privateKey: worker.priv })
  return {
    program, settings: read.settings, folder, door, web: new BrowserDoor('web', { url: at, privateKey: web.priv }), keys: { worker: worker.priv, web: web.priv },
    run: async (who, what, args, hasEffect = false, id = randomUUID()) => (await door.json(who, 'do', { id, what, args, hasEffect })) as BrowserOutcome,
    close: async () => { await program.stop(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }) },
  }
}
