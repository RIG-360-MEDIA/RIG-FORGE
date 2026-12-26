/**
 * The filter: the only way out of a coworker's own browser. Chromium is told to use it for everything, also for this
 * machine's own names. Each connection looks the name up afresh, checks every address it gives, and goes to exactly the
 * checked one. So a redirect, a changed name or a second look-up cannot lead inside the office network.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import http from 'node:http'
import net, { isIP } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

import { isPublicAddress } from '../../lib/coworkers/outbound'

export type FilterWhy = 'inside-address' | 'forge-address' | 'not-found' | 'bad-address' | 'port-not-allowed' | 'too-many-connections' | 'too-much-data' | 'connection-failed'
export interface FilterDeps {
  resolve?: (host: string) => Promise<string[]>
  /** Tests only: lets a pretend site on this machine stand in for the internet. */
  allowAddress?: (ip: string) => boolean
}
export interface FilterLimits { connections: number; bytes: number; idleMs: number }
export interface Refused { host: string; why: FilterWhy }
export interface Filter { port: number; refused: Refused[]; bytes: () => number; close: () => Promise<void> }

class Stop extends Error {
  constructor(readonly why: FilterWhy) { super(why) }
}

const REMEMBER = 200
/** What one connection says about itself is only for that connection. */
const HOP = new Set(['x-forge-filter', 'connection', 'proxy-connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade'])

/** The web's own ports and the free ones. Not mail, files or remote control. */
const portAllowed = (port: number): boolean => port === 80 || port === 443 || (port >= 1024 && port <= 65535)
const hostIs = (host: string, list: readonly string[]): boolean => list.some((h) => host === h.toLowerCase() || host.endsWith(`.${h.toLowerCase()}`))

/** Reads the name the way a browser does, so 0x7f.1 and 2130706433 are seen for what they are. */
function placeOf(raw: string): { host: string; port: number } {
  let u: URL
  try { u = new URL(raw) } catch { throw new Stop('bad-address') }
  if (u.protocol !== 'http:' || u.username || u.password || u.hostname === '') throw new Stop('bad-address')
  return { host: u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, ''), port: Number(u.port || 80) }
}

/** CONNECT names a host and a port and nothing else. */
function tunnelPlace(target: string): { host: string; port: number } {
  const m = /^(\[[0-9a-f:.]+\]|[^\s/:?#@[\]]+):(\d{1,5})$/i.exec(target)
  if (!m) throw new Stop('bad-address')
  return { host: placeOf(`http://${m[1]}/`).host, port: Number(m[2]) }
}

/** `socket`: a file of this computer to listen at instead of a port, for a Chromium that has no other way out (own-net.py). */
export async function startFilter(o: { forgeHosts: readonly string[]; limits: FilterLimits; socket?: string }, deps: FilterDeps = {}): Promise<Filter> {
  const allowed = deps.allowAddress ?? isPublicAddress
  const resolve = deps.resolve ?? (async (host: string) => (await dnsLookup(host, { all: true })).map((a) => a.address))
  const refused: Refused[] = []
  const open = new Set<Duplex>()
  let bytes = 0

  const count = (n: number): void => {
    bytes += n
    if (bytes > o.limits.bytes) for (const s of open) s.destroy()
  }
  const check = async (place: { host: string; port: number }): Promise<string> => {
    if (!portAllowed(place.port)) throw new Stop('port-not-allowed')
    if (hostIs(place.host, o.forgeHosts)) throw new Stop('forge-address')
    if (bytes > o.limits.bytes) throw new Stop('too-much-data')
    if (open.size >= o.limits.connections) throw new Stop('too-many-connections')
    const ips = isIP(place.host) ? [place.host] : await resolve(place.host).catch(() => { throw new Stop('not-found') })
    if (ips.length === 0) throw new Stop('not-found')
    // One bad address is enough to refuse: a mixed answer is a known trick.
    if (!ips.every(allowed)) throw new Stop('inside-address')
    return ips[0] as string
  }
  const note = (host: string, e: unknown): FilterWhy => {
    const why = e instanceof Stop ? e.why : 'connection-failed'
    refused.push({ host: host.slice(0, 300), why })
    if (refused.length > REMEMBER) refused.shift()
    return why
  }
  const track = (s: Duplex): void => {
    open.add(s)
    s.on('close', () => open.delete(s))
    s.on('data', (c: Buffer) => count(c.length))
  }

  const server = http.createServer({ maxHeaderSize: 64 * 1024 }, (req, res) => void plain(req, res))
  async function plain(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const target = req.url ?? ''
    let connected = false
    const fail = (e: unknown): void => {
      const noted = note(target, e)
      // Never connected: then nothing of it can have arrived.
      const why = noted === 'connection-failed' && !connected ? 'not-connected' : noted
      if (res.headersSent) { res.destroy(); return }
      res.writeHead(403, { 'content-type': 'text/plain', 'x-forge-filter': why, connection: 'close' }).end(why)
    }
    try {
      const place = placeOf(target)
      const ip = await check(place)
      const u = new URL(target)
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)))
      const out = http.request({
        host: ip, port: place.port, method: req.method, path: `${u.pathname}${u.search}`, headers: { ...headers, host: u.host }, agent: false, timeout: o.limits.idleMs,
        setHost: false,
      }, (back) => {
        const h = Object.fromEntries(Object.entries(back.headers).filter(([k, v]) => !HOP.has(k) && v !== undefined)) as http.OutgoingHttpHeaders
        res.writeHead(back.statusCode ?? 502, h)
        back.pipe(res)
        back.on('error', () => res.destroy())
      })
      out.on('socket', (s) => { track(s); s.once('connect', () => { connected = true }) })
      out.on('timeout', () => out.destroy(new Error('idle')))
      out.on('error', fail)
      res.on('close', () => out.destroy())
      req.pipe(out)
    } catch (e) {
      fail(e)
    }
  }
  // Secure pages, live channels (ws, wss) and anything else that is not a plain page come this way.
  server.on('connect', (req: http.IncomingMessage, near: Duplex, head: Buffer) => void (async () => {
    const target = req.url ?? ''
    near.on('error', () => near.destroy())
    try {
      const place = tunnelPlace(target)
      const ip = await check(place)
      const far = net.connect({ host: ip, port: place.port })
      far.setTimeout(o.limits.idleMs, () => far.destroy())
      track(far)
      near.on('data', (c: Buffer) => count(c.length))
      far.on('connect', () => {
        near.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length > 0) far.write(head)
        far.pipe(near)
        near.pipe(far)
      })
      far.on('error', (e) => { note(target, e); near.destroy() })
      far.on('close', () => near.destroy())
      near.on('close', () => far.destroy())
    } catch (e) {
      const why = note(target, e)
      near.end(`HTTP/1.1 403 Forbidden\r\nx-forge-filter: ${why}\r\nconnection: close\r\n\r\n`)
    }
  })())
  // A live channel asked for without a tunnel is never passed on.
  server.on('upgrade', (req: http.IncomingMessage, near: Duplex) => { note(req.url ?? '', new Stop('bad-address')); near.destroy() })
  server.on('clientError', (_e, s) => s.destroy())
  await new Promise<void>((ok, no) => { server.once('error', no); const ready = (): void => ok()
    if (o.socket) server.listen(o.socket, ready)
    else server.listen(0, '127.0.0.1', ready)
  })
  return {
    port: o.socket ? 0 : (server.address() as AddressInfo).port, refused, bytes: () => bytes,
    close: () => new Promise((ok) => { for (const s of open) s.destroy(); server.closeAllConnections(); server.close(() => ok()) }),
  }
}
