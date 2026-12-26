// The browser stands where nothing can reach it: the worker fetches the page's requests at Forge and brings the answers.
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'

import { BrowserDoor, BrowserDoorError } from '../../../lib/coworkers/browser-door'
import { BrowserLine, walkBrowserLine } from '../../../lib/coworkers/browser-line'
import { publicHalf, readBrowserTicket, UsedTickets } from '../../../lib/coworkers/browser-ticket'
import { pair, until, wait } from '../../coworkers-lab/browser-kit'

const [worker, web, stranger] = [pair(), pair(), pair()]
const who = { orgId: 'firm-a', userId: 'asha', jobId: 'job-1' }
const servers: http.Server[] = []
after(() => { for (const s of servers) { s.close(); s.closeAllConnections() } })
const bodyOf = async (q: http.IncomingMessage): Promise<string> => { let b = ''; for await (const c of q) b += String(c); return b }
async function serve(on: (path: string, body: string, q: http.IncomingMessage) => Promise<{ status: number; body: unknown }>): Promise<string> {
  const s = http.createServer((q, r) => void bodyOf(q).then((b) => on(q.url ?? '', b, q)).then((a) => { r.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify(a.body)) }, () => r.destroy()))
  servers.push(s)
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}
/** Forge's two addresses, as the routes do it. */
async function forge(line: BrowserLine, broken = { is: false }): Promise<{ url: string; refused: () => number }> {
  const used = new UsedTickets()
  let refused = 0
  const url = await serve(async (p, body, q) => {
    if (broken.is) return { status: 502, body: {} }
    const path = p.endsWith('/next') ? 'line-next' : 'line-answer'
    const t = readBrowserTicket(/^Ticket (\S+)$/.exec(q.headers.authorization ?? '')?.[1], { worker: publicHalf(worker.priv) }, path, body)
    if (!t.ok || !used.use(t.claims)) { refused++; return { status: 404, body: {} } }
    return { status: 200, body: { success: true, data: path === 'line-next' ? { asks: await line.next(2_000) } : { taken: line.answer(JSON.parse(body) as never) } } }
  })
  return { url, refused: () => refused }
}
/** The browser program: it checks the web app's own ticket, which came the whole way. */
const browser = (seen: string[], slowMs = 0) => serve(async (p, body, q) => {
  const path = p.slice(1)
  const t = readBrowserTicket(/^Ticket (\S+)$/.exec(q.headers.authorization ?? '')?.[1], { worker: publicHalf(worker.priv), web: publicHalf(web.priv) }, path, body)
  if (!t.ok) return { status: 401, body: { why: t.why } }
  seen.push(`${t.claims.by} ${t.claims.userId} ${path} ${body}`)
  if (slowMs) await wait(slowMs)
  return path === 'hands' ? { status: 409, body: { why: 'not-your-turn' } } : { status: 200, body: { open: true, no: seen.length } }
})
const whyOf = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'ok' } catch (e) { assert.ok(e instanceof BrowserDoorError, String(e)); return `${e.why} ${e.reached}` } }
const doorOf = (line: BrowserLine, key = web.priv) => new BrowserDoor('web', { url: (...a) => line.ask(...a), privateKey: key })

test('the page asks, the worker carries it, the browser checks the ticket, and the answer comes back', async () => {
  const [line, stop, seen] = [new BrowserLine(), new AbortController(), [] as string[]]
  assert.equal(await whyOf(doorOf(line).json(who, 'state', {})), 'own-browser-away false', 'nobody carries yet: said at once')
  const f = await forge(line)
  const done = walkBrowserLine({ fetcher: fetch, forge: f.url, browser: await browser(seen), commandKey: worker.priv, signal: stop.signal })
  assert.ok(await until(() => line.connected))
  assert.deepEqual(await doorOf(line).json(who, 'state', {}), { open: true, no: 1 })
  assert.equal(seen[0], 'web asha state {}')
  // Many at once, each its own answer; a refusal of the browser comes through with its reason.
  const many = (await Promise.all(Array.from({ length: 40 }, () => doorOf(line).json(who, 'live', { line: 'x' })))) as Array<{ no: number }>
  assert.equal(new Set(many.map((m) => m.no)).size, 40)
  assert.equal(await whyOf(doorOf(line).json(who, 'hands', {})), 'not-your-turn false')
  assert.equal(await whyOf(doorOf(line, stranger.priv).json(who, 'state', {})), 'bad-signature false', 'a key that is not the web app\'s')
  assert.equal(await whyOf(doorOf(line).json(who, 'do', {})), 'own-browser-away false', 'a command never goes this way')
  stop.abort()
  await done
})

test('fast enough to watch and to steer: one round takes a moment, not a wait', async () => {
  const [line, stop] = [new BrowserLine(), new AbortController()]
  const done = walkBrowserLine({ fetcher: fetch, forge: (await forge(line)).url, browser: await browser([]), commandKey: worker.priv, signal: stop.signal })
  await until(() => line.connected)
  await doorOf(line).json(who, 'state', {})
  const t0 = performance.now()
  for (let i = 0; i < 20; i++) await doorOf(line).json(who, 'live', { line: 'x', since: i })
  assert.ok((performance.now() - t0) / 20 < 150, `${(performance.now() - t0) / 20} ms for each`)
  stop.abort()
  await done
})

test('a stranger can neither fetch what people ask nor answer for the browser', async () => {
  const [line, stop, seen] = [new BrowserLine(), new AbortController(), [] as string[]]
  const f = await forge(line)
  const bad = walkBrowserLine({ fetcher: fetch, forge: f.url, browser: await browser(seen), commandKey: stranger.priv, signal: stop.signal, slowestMs: 50 })
  assert.ok(await until(() => f.refused() > 3))
  assert.equal(line.connected, false)
  assert.equal(line.answer({ id: 'x', status: 200, body: '{}' }), false)
  stop.abort()
  await bad
  assert.deepEqual(seen, [])
})

test('Forge starts again, the browser is off, a slow answer: said honestly, and it finds its way back', async () => {
  const [line, stop, broken, faults] = [new BrowserLine(), new AbortController(), { is: true }, [] as unknown[]]
  const f = await forge(line, broken)
  const done = walkBrowserLine({ fetcher: fetch, forge: f.url, browser: 'http://127.0.0.1:1', commandKey: worker.priv, signal: stop.signal, slowestMs: 100, calls: 1, onError: (e) => faults.push(e) })
  assert.ok(await until(() => faults.length === 1), 'a fault that stays is said once, not on every try')
  broken.is = false
  assert.ok(await until(() => line.connected))
  assert.match(await whyOf(doorOf(line).json(who, 'state', {})), /^own-browser-away/)
  stop.abort()
  await done
  // Handed over, but no answer in time: nobody may say that nothing was done.
  const slow = new BrowserLine()
  const asked = whyOf(slow.next(0).then(() => doorOf(slow).json(who, 'hands', { do: 'input' }, { timeoutMs: 200 })))
  await until(async () => (await slow.next(0)).length === 1)
  assert.equal(await asked, 'own-browser-away true')
  // Never handed over: surely nothing was done.
  await slow.next(0)
  assert.equal(await whyOf(doorOf(slow).json(who, 'hands', {}, { timeoutMs: 100 })), 'own-browser-away false')
  assert.deepEqual(await slow.next(0), [], 'and it is not handed out later')
})

test('the other computer goes: after a while it is no longer taken as there', async () => {
  let now = 1_000
  const line = new BrowserLine(() => now)
  await line.next(0)
  assert.equal(line.connected, true)
  now += 46_000
  assert.equal(line.connected, false)
  assert.equal(await whyOf(doorOf(line).json(who, 'state', {})), 'own-browser-away false')
  // A worker that hung up while waiting is not given a question it could never answer.
  const gone = new AbortController()
  const waiting = line.next(5_000, gone.signal)
  gone.abort()
  assert.deepEqual(await waiting, [])
})
