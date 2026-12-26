/**
 * The way in: a few addresses, each needing a fresh signed ticket (see lib/coworkers/browser-ticket.ts). Firm, person and
 * job come from the ticket only, never from the content.
 */
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'

import { z } from 'zod'

import { readBrowserTicket, UsedTickets, type BrowserClaims } from '../../lib/coworkers/browser-ticket'
import { Browsers } from './browsers'
import { Live, LiveError } from './live'
import type { BrowserDeps } from './person-browser'
import type { BrowserSettings } from './settings'
import { signInShape, takeSignIn } from './sign-ins'

const MAX_BODY = 40 * 1024 * 1024
const command = z.strictObject({ id: z.string().min(1).max(200), what: z.string().max(60), args: z.unknown(), hasEffect: z.boolean() })

const endAsk = z.strictObject({ what: z.enum(['person', 'family', 'job']).default('person') })
const lookAsk = z.strictObject({ line: z.string().max(100), since: z.number().optional(), wait: z.number().int().min(0).max(10_000).optional() })
const handsAsk = z.strictObject({ line: z.string().max(100), do: z.enum(['take', 'give', 'input']), keep: z.boolean().optional(), keepSignIn: z.boolean().optional(), events: z.array(z.record(z.string(), z.unknown())).max(200).optional() })

export interface BrowserProgram { port: number; browsers: Browsers; live: Live; stop: () => Promise<void> }

class Answer extends Error {
  constructor(readonly status: number, readonly why: string) { super(why) }
}

function read(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((ok, no) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { no(new Answer(413, 'too-large')); req.destroy() } else parts.push(c) })
    req.on('end', () => ok(Buffer.concat(parts)))
    req.on('error', no)
  })
}

export async function startBrowserProgram(s: BrowserSettings, deps: BrowserDeps = {}): Promise<BrowserProgram> {
  const browsers = new Browsers(s, deps)
  const live = new Live(browsers)
  const used = new UsedTickets()
  const keys = { worker: s.workerKey, web: s.webKey }

  const doers: Record<string, (c: BrowserClaims, body: unknown, res: http.ServerResponse) => Promise<unknown>> = {
    do: async (c, body) => {
      const cmd = command.safeParse(body)
      if (!cmd.success) throw new Answer(400, 'bad-command')
      if (cmd.data.what === 'did') return { status: 'done', result: browsers.did(c, cmd.data.args), personal: false }
      const b = await browsers.get(c)
      if (!b) throw new Answer(503, 'browsers-busy')
      const out = await b.run(c.jobId, { ...cmd.data, args: cmd.data.args })
      browsers.remember(c, cmd.data.id, cmd.data.hasEffect, out)
      return { ...out, personal: b.personal }
    },
    'sign-in': async (c, body) => {
      const got = signInShape.safeParse(body)
      if (!got.success) throw new Answer(400, 'bad-sign-in')
      const b = await browsers.get(c)
      if (!b) throw new Answer(503, 'browsers-busy')
      await b.signIn(got.data)
      return { ok: true }
    },
    // Said without more: the person removed a sign-in, so all their browsers go, and with them everything they knew.
    end: async (c, body) => { const a = endAsk.safeParse(body); if (!a.success) throw new Answer(400, 'bad-content'); await browsers.end(c, a.data.what); return { ok: true } },
    open: async () => browsers.list(),
    view: async (c) => live.begin(c, c.mode ?? 'watch'),
    live: async (c, body) => { const a = lookAsk.safeParse(body); if (!a.success) throw new Answer(400, 'bad-content'); return live.look(c, a.data.line, a.data.since, a.data.wait) },
    hands: async (c, body) => {
      const a = handsAsk.safeParse(body)
      if (!a.success) throw new Answer(400, 'bad-content')
      const { address, waiting } = await live.drive(c, a.data.line, a.data)
      const b = a.data.do === 'give' && a.data.keepSignIn && address ? await browsers.find(c) : null
      return { ok: true, ...(waiting === undefined ? {} : { waiting }), ...(b && address ? { signIn: await takeSignIn(b.ctx, address) } : {}) }
    },
    state: (c) => live.state(c),
    health: async () => ({ browsers: browsers.size, most: s.limits.browsers }),
  }

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      const path = (req.url ?? '').slice(1)
      const doer = Object.hasOwn(doers, path) ? doers[path] : undefined
      if (!doer || req.method !== 'POST') throw new Answer(404, 'not-found')
      const body = await read(req)
      const t = readBrowserTicket(/^Ticket (\S+)$/.exec(req.headers.authorization ?? '')?.[1], keys, path, body)
      if (!t.ok) throw new Answer(401, t.why)
      if (!used.use(t.claims)) throw new Answer(401, 'used')
      let content: unknown
      try { content = body.length > 0 ? JSON.parse(body.toString('utf8')) : null } catch { throw new Answer(400, 'bad-content') }
      const out = await doer(t.claims, content, res)
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out ?? null))
    } catch (e) {
      if (res.headersSent) { res.end(); return }
      const foreseen = e instanceof Answer ? e : e instanceof LiveError ? new Answer(409, e.why) : null
      if (!foreseen) deps.onError?.((req.url ?? '').slice(1, 20), e)
      const a = foreseen ?? new Answer(500, 'broken')
      res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify({ why: a.why }))
    }
  }
  const listener = (req: http.IncomingMessage, res: http.ServerResponse): void => void handle(req, res)
  const server = s.certificate ? https.createServer({ cert: readFileSync(s.certificate.cert), key: readFileSync(s.certificate.key) }, listener) : http.createServer(listener)
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(s.port, s.address, ok) })
  return {
    port: (server.address() as AddressInfo).port, browsers, live,
    stop: async () => { live.stop(); const shut = new Promise<void>((r) => server.close(() => r())); await browsers.stop(); server.closeAllConnections(); await shut },
  }
}
