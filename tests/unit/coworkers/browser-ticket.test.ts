// Tickets, settings and the front door of the coworker's own browser program. No Chromium is started here.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { checkSettings } from '../../../coworkers/browser/settings'
import { BrowserDoor, BrowserDoorError } from '../../../lib/coworkers/browser-door'
import { BROWSER_TICKET_MS, browserTicket, MAY, publicHalf, readBrowserTicket, UsedTickets, type BrowserWho } from '../../../lib/coworkers/browser-ticket'
import { pair, startKit } from '../../coworkers-lab/browser-kit'

const who: BrowserWho = { orgId: 'firm-a', userId: 'asha', jobId: 'job-1' }
const [worker, web, stranger] = [pair(), pair(), pair()]
const keys = { worker: worker.pub, web: web.pub }
const by = { worker: { by: 'worker' as const, privateKey: worker.priv }, web: { by: 'web' as const, privateKey: web.priv } }
const why = (r: ReturnType<typeof readBrowserTicket>): string => (r.ok ? 'ok' : r.why)

test('a ticket fits one signer, path, content and minute', () => {
  const now = 1_000_000
  const t = browserTicket(by.worker, who, 'do', '{"a":1}', { now })
  const read = readBrowserTicket(t, keys, 'do', '{"a":1}', now + 1000)
  assert.ok(read.ok)
  assert.deepEqual([read.claims.orgId, read.claims.userId, read.claims.jobId, read.claims.by], ['firm-a', 'asha', 'job-1', 'worker'])
  assert.equal(why(readBrowserTicket(t, keys, 'do', '{"a":2}', now)), 'other-content')
  assert.equal(why(readBrowserTicket(t, keys, 'health', '{"a":1}', now)), 'wrong-use')
  assert.equal(why(readBrowserTicket(t, keys, 'do', '{"a":1}', now + BROWSER_TICKET_MS)), 'expired')
  assert.equal(why(readBrowserTicket(t, keys, 'do', '{"a":1}', now - 60_000)), 'expired', 'from the future')
  assert.equal(why(readBrowserTicket(t, { web: web.pub }, 'do', '{"a":1}', now)), 'bad-signature')
  assert.equal(why(readBrowserTicket(browserTicket({ by: 'worker', privateKey: stranger.priv }, who, 'do', '', { now }), keys, 'do', '', now)), 'bad-signature')
})

test('a changed ticket never fits: another person, firm, job, signer or end', () => {
  const now = 1_000_000
  const [payload, sig] = browserTicket(by.web, who, 'live', '', { now }).split('.') as [string, string]
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as Record<string, unknown>
  for (const change of [{ userId: 'ravi' }, { orgId: 'firm-b' }, { jobId: 'job-2' }, { by: 'worker' }, { exp: now + 50_000 }, { path: 'hands' }, { jti: 'x' }]) {
    const forged = `${Buffer.from(JSON.stringify({ ...claims, ...change })).toString('base64url')}.${sig}`
    assert.equal(readBrowserTicket(forged, keys, String(change.path ?? 'live'), '', now).ok, false, JSON.stringify(change))
  }
  for (const odd of [undefined, null, 7, '', '.', 'a.b', `${payload}.`, `${payload}.${sig}.x`, `${payload}.AAAA`, 'x'.repeat(10_000)]) assert.equal(readBrowserTicket(odd, keys, 'live', '', now).ok, false)
})

test('the web app may show and take over, never give a command; the worker never looks through the person’s window', () => {
  for (const p of ['do', 'sign-in']) assert.equal(why(readBrowserTicket(browserTicket(by.web, who, p, ''), keys, p, '')), 'wrong-use', p)
  for (const p of ['view', 'live', 'hands']) assert.equal(why(readBrowserTicket(browserTicket(by.worker, who, p, '', p === 'view' ? { mode: 'drive' } : {}), keys, p, '')), 'wrong-use', p)
  assert.deepEqual(MAY.worker.filter((p) => MAY.web.includes(p)), ['end'])
  assert.equal(why(readBrowserTicket(browserTicket(by.web, who, 'view', ''), keys, 'view', '')), 'wrong-use', 'a view ticket says watch or drive')
})

test('a used ticket stays used until it has ended', () => {
  const used = new UsedTickets()
  const r = readBrowserTicket(browserTicket(by.web, who, 'live', ''), keys, 'live', '')
  assert.ok(r.ok)
  assert.equal(used.use(r.claims), true)
  assert.equal(used.use(r.claims), false)
  assert.equal(used.use(r.claims, r.claims.exp + 1_000), false)
})

const good = { workerKey: worker.pub, webKey: web.pub, forgeHosts: ['forge.example'], folder: '/tmp/x' }
test('the settings file is checked, and a wrong one is named', () => {
  assert.ok(checkSettings(good).ok)
  const bad: Array<[Record<string, unknown>, RegExp]> = [
    [{ ...good, forgeHosts: [] }, /forgeHosts/], [{ ...good, workerKey: 'x' }, /workerKey/], [{ ...good, webKey: worker.pub }, /webKey/], [{ ...good, folder: undefined }, /folder/],
    [{ ...good, address: '0.0.0.0' }, /certificate/], [{ ...good, limits: { browsers: 0 } }, /browsers/], [{ ...good, more: 1 }, /Unrecognized|more/i], [{ ...good, workerKey: worker.priv }, /workerKey/],
  ]
  for (const [s, words] of bad) { const r = checkSettings(s); assert.equal(r.ok, false); assert.match(r.ok ? '' : r.problems.join('\n'), words) }
  assert.ok(checkSettings({ ...good, address: '0.0.0.0', onlyOurNetwork: true }).ok)
  assert.equal(publicHalf(worker.priv), worker.pub)
})

test('the front door: nothing without a fresh ticket, nothing twice, no other address', async () => {
  const kit = await startKit(() => null)
  const raw = (p: string, headers: Record<string, string>, body = 'null', method = 'POST') => new Promise<[number, string]>((ok, no) => {
    const r = http.request({ host: '127.0.0.1', port: kit.program.port, path: p, method, headers }, (res) => { let s = ''; res.on('data', (d) => (s += d)); res.on('end', () => ok([res.statusCode ?? 0, s])) })
    r.on('error', no); r.end(body)
  })
  try {
    assert.deepEqual(await kit.door.json(who, 'health', null), { browsers: 0, most: 4 })
    const t = `Ticket ${browserTicket({ by: 'worker', privateKey: kit.keys.worker }, who, 'health', 'null')}`
    assert.equal((await raw('/health', { authorization: t }))[0], 200)
    assert.deepEqual(await raw('/health', { authorization: t }), [401, '{"why":"used"}'])
    assert.equal((await raw('/health', {}))[0], 401)
    assert.equal((await raw('/do', { authorization: t }))[0], 401)
    for (const p of ['/', '/constructor', '/health/', '/../health', '/json/version']) assert.equal((await raw(p, { authorization: t }))[0], 404, p)
    assert.equal((await raw('/health', { authorization: t }, '', 'GET'))[0], 404)
    await assert.rejects(new BrowserDoor('worker', { url: `http://127.0.0.1:${kit.program.port}`, privateKey: stranger.priv }).json(who, 'health', null), /bad-signature/)
    await assert.rejects(kit.web.json(who, 'do', { id: 'x', what: 'page.read', args: {}, hasEffect: false }), /wrong-use/)
    await assert.rejects(kit.door.json(who, 'do', { id: 'x', what: 'page.read' }), /bad-command/)
    assert.equal(kit.program.browsers.size, 0, 'no browser was started for any of this')
  } finally { await kit.close() }
  // When the program is not there at all, it is certain that nothing was done.
  await assert.rejects(kit.door.json(who, 'health', null), (e: BrowserDoorError) => e.why === 'own-browser-away' && !e.reached)
})

test('the real program starts from one file, says what is wrong, and stops cleanly', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'browser-main-'))
  const start = (file: string) => { const p = spawn(process.execPath, ['--import', 'tsx', 'coworkers/browser/main.ts', file], { env: { PATH: process.env.PATH, HOME: dir, SystemRoot: process.env.SystemRoot } as unknown as NodeJS.ProcessEnv }); let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); return { p, out: () => out, ended: new Promise<number | null>((r) => p.on('exit', (c) => r(c))) } }
  try {
    writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ ...good, folder: path.join(dir, 'p'), webKey: 'nope' }))
    const bad = start(path.join(dir, 'bad.json'))
    assert.equal(await bad.ended, 1)
    assert.match(bad.out(), /cannot start[^\n]*webKey/)
    writeFileSync(path.join(dir, 'ok.json'), JSON.stringify({ ...good, folder: path.join(dir, 'p'), port: 0 }))
    const ok = start(path.join(dir, 'ok.json'))
    for (let i = 0; i < 300 && !/"started"/.test(ok.out()); i++) await new Promise((r) => setTimeout(r, 100))
    const port = Number(/"port":(\d+)/.exec(ok.out())?.[1])
    assert.ok(port > 0, ok.out())
    assert.deepEqual(await new BrowserDoor('worker', { url: `http://127.0.0.1:${port}`, privateKey: worker.priv }).json(who, 'health', null), { browsers: 0, most: 4 })
    ok.p.kill('SIGTERM')
    const code = await ok.ended
    if (process.platform !== 'win32') { assert.equal(code, 0); assert.match(ok.out(), /"stopped"/) }
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
})
