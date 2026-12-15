/**
 * age v1 (https://age-encryption.org/v1) X25519 encryption with Node's own
 * crypto, so an eval question can be stored encrypted to the owner's age
 * public key (plan 03 I-10, ST0.08.02) and read back with the standard `age`
 * tool and the owner's identity. No new dependency.
 *
 * encrypt: one X25519 recipient. decrypt: one X25519 identity (used by tests
 * and owner tooling; the app never holds an identity).
 * Checked against the C2SP CCTV age vector "x25519".
 */
import {
  createCipheriv, createDecipheriv, createHmac, createPrivateKey, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual, type KeyObject,
} from 'node:crypto'

const INTRO = 'age-encryption.org/v1'
const X25519_INFO = 'age-encryption.org/v1/X25519'
const CHUNK = 64 * 1024
const TAG = 16

// ── bech32 (BIP 173), as age encodes its keys ──────────────────────────────
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'

function polymod(values: number[]): number {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i]!
  }
  return chk >>> 0
}

const hrpExpand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]

function convertBits(data: number[], from: number, to: number, pad: boolean): number[] {
  let acc = 0, bits = 0
  const out: number[] = []
  const max = (1 << to) - 1
  for (const v of data) {
    acc = (acc << from) | v
    bits += from
    while (bits >= to) { bits -= to; out.push((acc >> bits) & max) }
  }
  if (pad && bits > 0) out.push((acc << (to - bits)) & max)
  else if (!pad && (bits >= from || ((acc << (to - bits)) & max))) throw new Error('bech32: bad padding')
  return out
}

function bech32Decode(s: string): { hrp: string; data: Buffer } {
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) throw new Error('bech32: mixed case')
  const lower = s.toLowerCase()
  const pos = lower.lastIndexOf('1')
  if (pos < 1 || pos + 7 > lower.length) throw new Error('bech32: bad separator')
  const hrp = lower.slice(0, pos)
  const values = [...lower.slice(pos + 1)].map((c) => {
    const v = CHARSET.indexOf(c)
    if (v < 0) throw new Error('bech32: bad character')
    return v
  })
  if (polymod([...hrpExpand(hrp), ...values]) !== 1) throw new Error('bech32: bad checksum')
  return { hrp, data: Buffer.from(convertBits(values.slice(0, -6), 5, 8, false)) }
}

function bech32Encode(hrp: string, data: Buffer): string {
  const values = convertBits([...data], 8, 5, true)
  const mod = polymod([...hrpExpand(hrp), ...values, 0, 0, 0, 0, 0, 0]) ^ 1
  const check = Array.from({ length: 6 }, (_, i) => (mod >> (5 * (5 - i))) & 31)
  return hrp + '1' + [...values, ...check].map((v) => CHARSET[v]).join('')
}

// ── keys ────────────────────────────────────────────────────────────────────
const b64url = (b: Buffer) => b.toString('base64url')
const publicKey = (raw: Buffer): KeyObject => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: b64url(raw) }, format: 'jwk' })
function privateKey(raw: Buffer): { key: KeyObject; pub: Buffer } {
  const key = createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', d: b64url(raw), x: b64url(Buffer.alloc(32)) }, format: 'jwk' })
  // The public half from the private key itself (the x given above is ignored by the derivation below).
  const pub = Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x as string, 'base64url')
  return { key, pub }
}

/** Parse an `age1...` recipient into its 32-byte X25519 public key. */
export function parseRecipient(recipient: string): Buffer {
  const { hrp, data } = bech32Decode(recipient.trim())
  if (hrp !== 'age' || data.length !== 32) throw new Error('not an age X25519 recipient')
  return data
}

function parseIdentity(identity: string): Buffer {
  const { hrp, data } = bech32Decode(identity.trim())
  if (hrp !== 'age-secret-key-' || data.length !== 32) throw new Error('not an age X25519 identity')
  return data
}

/** A new identity and its recipient (tests and owner set-up). */
export function generateIdentity(): { identity: string; recipient: string } {
  const { privateKey: k, publicKey: p } = generateKeyPairSync('x25519')
  const d = Buffer.from(k.export({ format: 'jwk' }).d as string, 'base64url')
  const x = Buffer.from(p.export({ format: 'jwk' }).x as string, 'base64url')
  return { identity: bech32Encode('age-secret-key-', d).toUpperCase(), recipient: bech32Encode('age', x) }
}

// ── primitives ──────────────────────────────────────────────────────────────
const hkdf = (ikm: Buffer, salt: Buffer, info: string) => Buffer.from(hkdfSync('sha256', ikm, salt, info, 32))
const b64 = (b: Buffer) => b.toString('base64').replace(/=+$/, '')

function seal(key: Buffer, nonce: Buffer, plain: Buffer): Buffer {
  const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG })
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()])
}

function open(key: Buffer, nonce: Buffer, sealed: Buffer): Buffer {
  if (sealed.length < TAG) throw new Error('age: short ciphertext')
  const d = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: TAG })
  d.setAuthTag(sealed.subarray(sealed.length - TAG))
  return Buffer.concat([d.update(sealed.subarray(0, sealed.length - TAG)), d.final()])
}

function streamNonce(counter: number, last: boolean): Buffer {
  const n = Buffer.alloc(12)
  n.writeUIntBE(counter, 5, 6)
  n[11] = last ? 1 : 0
  return n
}

// ── encrypt / decrypt ───────────────────────────────────────────────────────
export function ageEncrypt(plain: Buffer | string, recipient: string): Buffer {
  const rcpt = parseRecipient(recipient)
  const fileKey = randomBytes(16)
  const eph = generateKeyPairSync('x25519')
  const share = Buffer.from(eph.publicKey.export({ format: 'jwk' }).x as string, 'base64url')
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: publicKey(rcpt) })
  const wrapKey = hkdf(shared, Buffer.concat([share, rcpt]), X25519_INFO)
  const body = seal(wrapKey, Buffer.alloc(12), fileKey)
  const head = `${INTRO}\n-> X25519 ${b64(share)}\n${b64(body)}\n---`
  const mac = createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(head).digest()
  const nonce = randomBytes(16)
  const payloadKey = hkdf(fileKey, nonce, 'payload')
  const data = Buffer.isBuffer(plain) ? plain : Buffer.from(plain, 'utf8')
  const chunks: Buffer[] = []
  for (let i = 0, n = 0; ; i += CHUNK, n++) {
    const last = i + CHUNK >= data.length
    chunks.push(seal(payloadKey, streamNonce(n, last), data.subarray(i, i + CHUNK)))
    if (last) break
  }
  return Buffer.concat([Buffer.from(`${head} ${b64(mac)}\n`, 'utf8'), nonce, ...chunks])
}

const B64_LINE = /^[A-Za-z0-9+/]*$/
function unb64(s: string): Buffer {
  if (!B64_LINE.test(s) || s.length % 4 === 1) throw new Error('age: bad base64')
  const b = Buffer.from(s, 'base64')
  if (b64(b) !== s) throw new Error('age: non-canonical base64')
  return b
}

export function ageDecrypt(file: Buffer, identity: string): Buffer {
  const { key, pub } = privateKey(parseIdentity(identity))
  const end = file.indexOf('\n---')
  if (end < 0) throw new Error('age: no header end')
  const macLineEnd = file.indexOf('\n', end + 1)
  if (macLineEnd < 0) throw new Error('age: truncated header')
  const headText = file.subarray(0, end + 4).toString('utf8')
  const macText = file.subarray(end + 4, macLineEnd).toString('utf8')
  const lines = headText.split('\n')
  if (lines[0] !== INTRO) throw new Error('age: unknown version')
  let fileKey: Buffer | null = null
  for (let i = 1; i < lines.length - 1;) {
    const args = lines[i]!.startsWith('-> ') ? lines[i]!.slice(3).split(' ') : null
    if (!args) throw new Error('age: bad stanza')
    const bodyLines: string[] = []
    for (i++; ; i++) {
      const l = lines[i]
      if (l === undefined || l.startsWith('-> ') || l === '---') throw new Error('age: bad stanza body')
      bodyLines.push(l)
      if (l.length < 64) { i++; break }
    }
    if (args[0] !== 'X25519' || fileKey) continue
    if (args.length !== 2) throw new Error('age: bad X25519 stanza')
    const share = unb64(args[1]!)
    const body = unb64(bodyLines.join(''))
    if (share.length !== 32 || body.length !== 32) throw new Error('age: bad X25519 stanza')
    const shared = diffieHellman({ privateKey: key, publicKey: publicKey(share) })
    if (shared.equals(Buffer.alloc(32))) throw new Error('age: low-order share')
    try {
      fileKey = open(hkdf(shared, Buffer.concat([share, pub]), X25519_INFO), Buffer.alloc(12), body)
    } catch { /* not for this identity */ }
  }
  if (!fileKey) throw new Error('age: no identity matched')
  if (!macText.startsWith(' ')) throw new Error('age: bad header MAC line')
  const mac = unb64(macText.slice(1))
  const want = createHmac('sha256', hkdf(fileKey, Buffer.alloc(0), 'header')).update(headText).digest()
  if (mac.length !== want.length || !timingSafeEqual(mac, want)) throw new Error('age: header MAC mismatch')
  const rest = file.subarray(macLineEnd + 1)
  if (rest.length < 16) throw new Error('age: no payload nonce')
  const payloadKey = hkdf(fileKey, rest.subarray(0, 16), 'payload')
  const sealed = rest.subarray(16)
  const out: Buffer[] = []
  for (let i = 0, n = 0; ; i += CHUNK + TAG, n++) {
    const piece = sealed.subarray(i, i + CHUNK + TAG)
    const last = i + CHUNK + TAG >= sealed.length
    out.push(open(payloadKey, streamNonce(n, last), piece))
    if (last) break
  }
  return Buffer.concat(out)
}
