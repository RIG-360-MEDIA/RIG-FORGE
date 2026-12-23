// A small website on this computer for tests. Names such as tenders.example lead to it through the real address checks;
// inside.example leads to an inside address, which must always be refused.
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

import type { Fetcher } from '../../../lib/coworkers/open-page'
import { outboundFetch } from '../../../lib/coworkers/outbound'

export type Answer = string | { status?: number; type?: string; body?: string | Buffer; to?: string; headers?: Record<string, string> } | ((req: IncomingMessage, res: ServerResponse) => void)
export interface Site {
  /** Path (or host/path) to what it answers. Change it at any time. */
  pages: Map<string, Answer>
  hits: string[]
  /** Times of the hits, for politeness. */
  at: (path: string, host?: string) => string
  fetcher: Fetcher
  close: () => Promise<void>
}
export const html = (title: string, body: string): string => `<!doctype html><title>${title}</title><body>${body}</body>`

export async function openSite(): Promise<Site> {
  const pages = new Map<string, Answer>()
  const hits: string[] = []
  const server = http.createServer((req, res) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '')
    hits.push(`${host}${req.url}`)
    const a = pages.get(`${host}${req.url}`) ?? pages.get(req.url ?? '')
    if (a === undefined) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<title>404</title>')
    if (typeof a === 'function') return a(req, res)
    const o = typeof a === 'string' ? { body: a } : a
    if (o.to) return void res.writeHead(o.status ?? 302, { location: o.to }).end()
    res.writeHead(o.status ?? 200, { 'content-type': o.type ?? 'text/html; charset=utf-8', ...o.headers }).end(o.body ?? '')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  const fetcher: Fetcher = (a, r) => outboundFetch(a, r, { resolve: async (h) => (h === 'inside.example' ? ['10.0.0.1'] : h.endsWith('.example') ? ['127.0.0.1'] : []), allowAddress: (ip) => ip === '127.0.0.1' })
  return { pages, hits, fetcher, at: (path, host = 'tenders.example') => `http://${host}:${port}${path}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()) }) }
}
