// A site that forgets the middle part of its certificate is read all the same, as browsers do. One that is not in order is refused,
// and gets nothing of what we wanted to send.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { outboundFetch, OutboundError } from '../../../lib/coworkers/outbound'

const skip = spawnSync('openssl', ['version']).status === 0 ? false : 'needs openssl'
let dir = ''
let parts: http.Server
let partHits: string[] = []
const open: https.Server[] = []
const pem = (n: string): string => readFileSync(path.join(dir, `${n}.crt`), 'utf8')
const ssl = (...a: string[]): void => { execFileSync('openssl', a, { cwd: dir, stdio: 'ignore' }) }

/** `ca`: may sign others. `at`: where the part above is to be found. */
function make(name: string, by: string | null, o: { ca?: boolean; at?: string; days?: number; host?: string } = {}): void {
  ssl('genrsa', '-out', `${name}.key`, '2048')
  ssl('req', '-new', '-key', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`)
  writeFileSync(path.join(dir, `${name}.ext`), [`basicConstraints=critical,CA:${o.ca ? 'TRUE' : 'FALSE'}`, ...(o.ca ? ['keyUsage=critical,keyCertSign,cRLSign'] : [`subjectAltName=DNS:${o.host ?? 'site.example'}`]), ...(o.at ? [`authorityInfoAccess=caIssuers;URI:${o.at}`] : [])].join('\n'))
  ssl('x509', '-req', '-in', `${name}.csr`, ...(by ? ['-CA', `${by}.crt`, '-CAkey', `${by}.key`, '-CAcreateserial'] : ['-signkey', `${name}.key`]), '-days', String(o.days ?? 30), '-extfile', `${name}.ext`, '-out', `${name}.crt`)
}
const got: string[] = []
async function site(name: string, chain: string[] = []): Promise<string> {
  const s = https.createServer({ key: readFileSync(path.join(dir, `${name}.key`)), cert: [name, ...chain].map(pem).join('\n') }, (q, r) => { got.push(`${name} ${q.method} ${q.url} ${q.headers['x-key'] ?? ''}`); r.end('the page') })
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', done))
  open.push(s)
  return `https://site.example:${(s.address() as AddressInfo).port}/page`
}
const get = (address: string, o: { roots?: string[]; allow?: (ip: string) => boolean } = {}): Promise<string> =>
  outboundFetch(address, { headers: { 'x-key': 'k1' }, timeoutMs: 8000 }, { resolve: async () => ['127.0.0.1'], allowAddress: o.allow ?? (() => true), roots: o.roots ?? [pem('root')] }).then((r) => r.body.toString())

before(async () => {
  if (skip) return
  dir = mkdtempSync(path.join(tmpdir(), 'chain-'))
  parts = http.createServer((q, r) => {
    partHits.push(q.url!)
    const m = /^\/(\w+)\.crt$/.exec(q.url!)
    if (q.url === '/bundle') {
      // As one big firm sends it: several certificates in one file, the wanted one not first.
      ssl('crl2pkcs7', '-nocrl', '-certfile', 'other.crt', '-certfile', 'middle.crt', '-outform', 'DER', '-out', 'bundle.p7c')
      r.end(readFileSync(path.join(dir, 'bundle.p7c')))
      return
    }
    if (q.url === '/junk') { r.end('this is no certificate'); return }
    if (!m) { r.end('x'.repeat(200_000)); return }
    ssl('x509', '-in', `${m[1]}.crt`, '-outform', 'DER', '-out', `${m[1]}.der`)
    r.end(readFileSync(path.join(dir, `${m[1]}.der`)))
  })
  await new Promise<void>((done) => parts.listen(0, '127.0.0.1', done))
  const at = (n: string): string => `http://parts.example:${(parts.address() as AddressInfo).port}/${n}`
  make('root', null, { ca: true })
  make('upper', 'root', { ca: true, at: at('root.crt') })
  make('middle', 'upper', { ca: true, at: at('upper.crt') })
  make('good', 'middle', { at: at('middle.crt') })
  make('other', null, { ca: true })
  make('stranger', 'other', { at: at('other.crt') })
  make('wrongpart', 'middle', { at: at('other.crt') })
  make('huge', 'middle', { at: at('huge') })
  make('nowhere', 'middle')
  make('bundled', 'middle', { at: at('bundle') })
  make('junk', 'middle', { at: at('junk') })
  make('wronghost', 'middle', { at: at('middle.crt'), host: 'else.example' })
})
after(() => { if (skip) return; for (const s of open) { s.closeAllConnections(); s.close() } parts.closeAllConnections(); parts.close(); rmSync(dir, { recursive: true, force: true }) })

test('a site that leaves out parts is read, and the parts are fetched once', { skip }, async () => {
  const address = await site('good')
  assert.equal(await get(address), 'the page')
  assert.deepEqual(partHits, ['/middle.crt', '/upper.crt', '/root.crt'])
  assert.equal(await get(address), 'the page')
  assert.equal(partHits.length, 3, 'kept for a day')
  assert.deepEqual(got, ['good GET /page k1', 'good GET /page k1'])
  partHits = []
  assert.equal(await get(await site('good', ['middle', 'upper'])), 'the page')
  assert.deepEqual(partHits, [], 'a whole chain needs nothing')
})

test('a chain that ends at a root we do not know is refused, and nothing was sent', { skip }, async () => {
  got.length = 0
  for (const name of ['stranger', 'wrongpart', 'huge', 'nowhere', 'wronghost']) {
    await assert.rejects(get(await site(name)), (e: unknown) => e instanceof OutboundError && e.why === 'connection-failed', name)
  }
  await assert.rejects(get(await site('good'), { roots: [pem('other')] }), OutboundError)
  assert.deepEqual(got, [])
})

test('the part is never fetched from inside our network', { skip }, async () => {
  partHits = []
  // Kept parts belong to an address, so this one has an address of its own.
  make('inner', 'middle', { at: `http://127.0.0.1:${(parts.address() as AddressInfo).port}/middle.crt?inner` })
  let first = true
  const address = await site('inner')
  await assert.rejects(get(address, { allow: () => { const yes = first; first = false; return yes } }), OutboundError)
  assert.deepEqual(partHits, [])
})

test('a part that comes in a bundle is found in it; one that is no certificate is an ordinary "did not open"', { skip }, async () => {
  assert.equal(await get(await site('bundled')), 'the page')
  await assert.rejects(get(await site('junk')), (e: unknown) => e instanceof OutboundError)
})
