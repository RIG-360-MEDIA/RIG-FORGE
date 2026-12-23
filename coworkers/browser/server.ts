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
import type { BrowserDeps } from './person-browser'
import type { BrowserSettings } from './settings'

const MAX_BODY = 40 * 1024 * 1024
const command = z.strictObject({ id: z.string().min(1).max(200), what: z.string().max(60), args: z.unknown(), hasEffect: z.boolean() })

export interface BrowserProgram { port: number; browsers: Browsers; stop: () => Promise<void> }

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
  const used = new UsedTickets()
  const keys = { worker: s.workerKey, web: s.webKey }

  const doers: Record<string, (c: BrowserClaims, body: unknown, res: http.ServerResponse) => Promise<unknown>> = {
    do: async (c, body) => {
      const cmd = command.safeParse(body)
      if (!cmd.success) throw new Answer(400, 'bad-command')
      const b = await browsers.get(c)
      if (!b) throw new Answer(503, 'browsers-busy')
      return b.run(c.jobId, { ...cmd.data, args: cmd.data.args })
    },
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
      const a = e instanceof Answer ? e : new Answer(500, 'broken')
      res.writeHead(a.status, { 'content-type': 'application/json' }).end(JSON.stringify({ why: a.why }))
    }
  }
  const listener = (req: http.IncomingMessage, res: http.ServerResponse): void => void handle(req, res)
  const server = s.certificate ? https.createServer({ cert: readFileSync(s.certificate.cert), key: readFileSync(s.certificate.key) }, listener) : http.createServer(listener)
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(s.port, s.address, ok) })
  return {
    port: (server.address() as AddressInfo).port, browsers,
    stop: async () => { const shut = new Promise<void>((r) => server.close(() => r())); await browsers.stop(); server.closeAllConnections(); await shut },
  }
}
