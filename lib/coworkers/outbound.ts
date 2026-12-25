/**
 * Safe requests to the outside. The name is looked up once, every address it gives is checked, and the
 * connection goes to exactly that checked address, so a website cannot answer "public" first and "inside our
 * network" a moment later. Every redirect is checked again from the start.
 */
import { lookup as dnsLookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { rootCertificates } from 'node:tls'

import { missingParts, partMissing } from './cert-chain'

export type OutboundFailure =
  | 'bad-address' | 'not-secure' | 'inside-address' | 'not-found' | 'too-many-redirects' | 'too-large' | 'timeout' | 'connection-failed'
export class OutboundError extends Error {
  constructor(readonly why: OutboundFailure, detail = '') {
    super(detail ? `${why}: ${detail}` : why)
  }
}

export interface OutboundRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Readonly<Record<string, string>>
  body?: string | Buffer
  timeoutMs?: number
  maxBytes?: number
  maxRedirects?: number
  /** A redirect is handed back as the answer and nothing is followed, for whoever checks the next address by rules of their own. */
  manual?: boolean
  httpsOnly?: boolean
  signal?: AbortSignal
  /** For answers that come in pieces: how long until the first piece, and at most between two. Longer counts as a timeout. */
  pace?: { firstMs: number; nextMs: number }
  /** Shown each piece. When it says yes, the line is closed and what came so far is the answer. */
  enough?: (piece: Buffer) => boolean
}
export interface OutboundResponse {
  url: string
  status: number
  headers: Readonly<Record<string, string>>
  body: Buffer
}
export interface OutboundDeps {
  resolve?: (host: string) => Promise<string[]>
  /** Tests only: lets a local fake site stand in for the internet. */
  allowAddress?: (ip: string) => boolean
  /** Tests only: the roots that are trusted. */
  roots?: readonly string[]
}

const V4_BLOCKED: ReadonlyArray<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]
const v4 = new BlockList()
for (const [net, bits] of V4_BLOCKED) v4.addSubnet(net, bits, 'ipv4')
/** IPv6: only ordinary public space (2000::/3) is allowed, minus the parts that wrap or stand for other addresses. */
const v6Public = new BlockList()
v6Public.addSubnet('2000::', 3, 'ipv6')
const v6Blocked = new BlockList()
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) v6Blocked.addSubnet(net, bits, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) return !v4.check(ip, 'ipv4')
  if (kind === 6) return !ip.includes('%') && v6Public.check(ip, 'ipv6') && !v6Blocked.check(ip, 'ipv6')
  return false
}

export function parseOutsideUrl(raw: string, httpsOnly = false): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new OutboundError('bad-address')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new OutboundError('bad-address', 'only web addresses')
  if (httpsOnly && url.protocol !== 'https:') throw new OutboundError('not-secure')
  if (url.username || url.password) throw new OutboundError('bad-address', 'no sign-in details in an address')
  return url
}

const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '')

async function checkedAddress(url: URL, deps: OutboundDeps): Promise<string> {
  const host = hostOf(url)
  const allowed = deps.allowAddress ?? isPublicAddress
  let ips: string[]
  if (isIP(host)) ips = [host]
  else {
    try {
      ips = deps.resolve ? await deps.resolve(host) : (await dnsLookup(host, { all: true })).map((a) => a.address)
    } catch {
      throw new OutboundError('not-found', host)
    }
  }
  if (ips.length === 0) throw new OutboundError('not-found', host)
  // One bad address is enough to refuse: a mixed answer is a known trick.
  if (!ips.every(allowed)) throw new OutboundError('inside-address', host)
  return ips[0] as string
}

const DEFAULTS = { timeoutMs: 20_000, maxBytes: 5 * 1024 * 1024, maxRedirects: 5 }
const [PART_MS, PART_BYTES] = [8000, 64 * 1024]
const REDIRECTS = [301, 302, 303, 307, 308]

export async function outboundFetch(rawUrl: string, req: OutboundRequest = {}, deps: OutboundDeps = {}): Promise<OutboundResponse> {
  const timeout = AbortSignal.timeout(req.timeoutMs ?? DEFAULTS.timeoutMs)
  const signal = req.signal ? AbortSignal.any([timeout, req.signal]) : timeout
  let url = parseOutsideUrl(rawUrl, req.httpsOnly)
  let current: OutboundRequest & { signal: AbortSignal } = { ...req, signal }
  for (let hop = 0; hop <= (req.maxRedirects ?? DEFAULTS.maxRedirects); hop++) {
    const ip = await raced(checkedAddress(url, deps), signal)
    const res = await withWholeChain(url, ip, current, deps)
    const to = res.headers.location
    if (req.manual || !REDIRECTS.includes(res.status) || !to) return res
    let target: URL
    try {
      target = new URL(to, url)
    } catch {
      throw new OutboundError('bad-address', 'redirect')
    }
    const next = parseOutsideUrl(target.href, req.httpsOnly || url.protocol === 'https:')
    // Keys and content never follow a redirect to another site.
    if (next.origin !== url.origin) current = { ...current, headers: {}, body: undefined, method: 'GET' }
    else if (res.status !== 307 && res.status !== 308) current = { ...current, body: undefined, method: 'GET' }
    url = next
  }
  throw new OutboundError('too-many-redirects')
}

function raced<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new OutboundError('timeout'))
  return new Promise((resolve, reject) => {
    const stop = (): void => reject(new OutboundError('timeout'))
    signal.addEventListener('abort', stop, { once: true })
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** When the site leaves out a part of its certificate, that part is fetched and the whole chain is checked again. Until a chain is right, nothing of the request has left. */
async function withWholeChain(url: URL, ip: string, req: OutboundRequest & { signal: AbortSignal }, deps: OutboundDeps): Promise<OutboundResponse> {
  let missing = false
  try {
    return await once(url, ip, req, deps.roots, (e) => { missing = partMissing(e) })
  } catch (e) {
    if (!missing) throw e
    const get = async (address: string): Promise<Buffer> => {
      const r = await outboundFetch(address, { signal: req.signal, timeoutMs: PART_MS, maxBytes: PART_BYTES, maxRedirects: 1 }, deps)
      if (r.status !== 200) throw new OutboundError('connection-failed', 'certificate part')
      return r.body
    }
    const parts = await missingParts({ host: hostOf(url), port: Number(url.port || 443), ip, signal: req.signal, get })
    if (parts.length === 0) throw e
    return once(url, ip, req, [...(deps.roots ?? rootCertificates), ...parts])
  }
}

function once(url: URL, ip: string, req: OutboundRequest, ca?: readonly string[], onError?: (e: unknown) => void): Promise<OutboundResponse> {
  const max = req.maxBytes ?? DEFAULTS.maxBytes
  return new Promise((resolve, reject) => {
    const fail = (e: unknown): void => reject(e instanceof OutboundError ? e : new OutboundError(req.signal?.aborted ? 'timeout' : 'connection-failed', (e as Error)?.message))
    const lib = url.protocol === 'https:' ? https : http
    let clock: ReturnType<typeof setTimeout> | undefined
    const wait = (ms: number | undefined): void => {
      clearTimeout(clock)
      if (ms !== undefined) clock = setTimeout(() => { fail(new OutboundError('timeout', 'no sign of life')); r.destroy() }, ms)
    }
    const r = lib.request(
      url,
      {
        method: req.method ?? 'GET',
        headers: { 'user-agent': 'RIG-Forge-Coworker', 'accept-encoding': 'identity', ...req.headers },
        signal: req.signal,
        agent: false,
        ...(ca ? { ca: [...ca] } : {}),
        // The connection may only go to the address that was checked.
        lookup: (_host, opts, cb) => {
          const family = isIP(ip)
          if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(null, [{ address: ip, family }])
          else cb(null, ip, family)
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        const done = (): void => { wait(undefined); resolve({ url: url.href, status: res.statusCode ?? 0, headers: flat(res.headers), body: Buffer.concat(chunks) }) }
        res.on('data', (c: Buffer) => {
          wait(req.pace?.nextMs)
          size += c.length
          if (size > max) {
            fail(new OutboundError('too-large'))
            r.destroy()
            return
          }
          chunks.push(c)
          if (req.enough?.(c)) { done(); r.destroy() }
        })
        res.on('error', fail)
        res.on('end', done)
      },
    )
    r.on('error', (e) => { onError?.(e); fail(e) })
    r.on('close', () => clearTimeout(clock))
    wait(req.pace?.firstMs)
    r.end(req.body)
  })
}

function flat(h: http.IncomingHttpHeaders): Record<string, string> {
  return Object.fromEntries(Object.entries(h).filter((e) => e[1] !== undefined).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]))
}
