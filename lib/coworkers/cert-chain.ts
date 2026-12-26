/**
 * Some sites, the Gazette of India among them, forget to send the middle part of their certificate. Browsers fetch it from
 * the address that stands in the certificate and then check the whole chain; so do we. Nothing is trusted because of it: a
 * chain that does not end at a root we know is refused as before.
 */
import { X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import tls from 'node:tls'

const MISSING = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT'])
export const partMissing = (e: unknown): boolean => MISSING.has(String((e as { code?: unknown } | null)?.code))

const MOST_PARTS = 3
const KEEP_MS = 24 * 60 * 60_000
const MOST_KEPT = 500
const MOST_IN_BUNDLE = 10
const LEAST_BYTES = 200
/** Fetches a small file from a checked public address. */
export type SmallFile = (address: string) => Promise<Buffer>
/** By address. Null: it is a root. */
const kept = new Map<string, { at: number; pem: string | null }>()

/** The parts the site did not send, as text, or none when they cannot be had. */
export async function missingParts(o: { host: string; port: number; ip: string; signal: AbortSignal; get: SmallFile; now?: number }): Promise<string[]> {
  const now = o.now ?? Date.now()
  const parts: string[] = []
  let below = await shownBy(o)
  while (below && parts.length < MOST_PARTS && !isRoot(below)) {
    const part: X509Certificate | null = await partAbove(below, o.get, now)
    if (!part) break
    parts.push(part.toString())
    below = part
  }
  return parts
}

/** Only looks at the certificate the site shows: nothing is sent, and nothing it says is believed. */
function shownBy(o: { host: string; port: number; ip: string; signal: AbortSignal }): Promise<X509Certificate | null> {
  return new Promise((resolve) => {
    const s = tls.connect({ host: o.ip, port: o.port, ...(isIP(o.host) ? {} : { servername: o.host }), rejectUnauthorized: false })
    const end = (c: X509Certificate | null): void => { o.signal.removeEventListener('abort', stop); s.destroy(); resolve(c) }
    const stop = (): void => end(null)
    o.signal.addEventListener('abort', stop, { once: true })
    if (o.signal.aborted) return stop()
    s.once('secureConnect', () => end(lastSent(s.getPeerX509Certificate() ?? null)))
    s.once('error', stop)
    s.once('close', stop)
  })
}
/** The highest one the site did send. */
function lastSent(first: X509Certificate | null): X509Certificate | null {
  let c = first
  for (let i = 0; c?.issuerCertificate && c.issuerCertificate !== c && i < 5; i++) c = c.issuerCertificate
  return c
}

/** Whatever stands in the list we check against counts as trusted when it is a root. So a root never comes from outside: any site could bring its own. */
const isRoot = (c: X509Certificate): boolean => c.subject === c.issuer

async function partAbove(below: X509Certificate, get: SmallFile, now: number): Promise<X509Certificate | null> {
  // By rule these addresses are plain http: the file is signed itself.
  const at = /^CA Issuers - URI:(http:\/\/\S+)$/m.exec(below.infoAccess ?? '')?.[1]
  if (!at) return null
  const have = kept.get(at)
  if (have && now - have.at < KEEP_MS && (have.pem === null || fits(below, new X509Certificate(have.pem)))) return have.pem === null ? null : new X509Certificate(have.pem)
  const part = await get(at).then((b) => certsIn(b).find((x) => fits(below, x)) ?? null).catch(() => null)
  if (!part) return null
  kept.delete(at)
  kept.set(at, { at: now, pem: isRoot(part) ? null : part.toString() })
  while (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
  return isRoot(part) ? null : part
}

/** One certificate, or a bundle of them (.p7c), which some send. In a bundle each one stands whole, with its length before it. */
export function certsIn(b: Buffer): X509Certificate[] {
  const one = asCert(b)
  if (one) return [one]
  const found: X509Certificate[] = []
  for (let i = 0; i + 4 < b.length && found.length < MOST_IN_BUNDLE; i++) {
    if (b[i] !== 0x30 || b[i + 1] !== 0x82) continue
    const end = i + 4 + b.readUInt16BE(i + 2)
    const c = end <= b.length && end - i > LEAST_BYTES ? asCert(b.subarray(i, end)) : null
    if (c) { found.push(c); i = end - 1 }
  }
  return found
}
function asCert(b: Buffer): X509Certificate | null {
  try { return new X509Certificate(b) } catch { return null }
}
const fits = (below: X509Certificate, part: X509Certificate): boolean => part.ca && below.checkIssued(part) && below.verify(part.publicKey)
