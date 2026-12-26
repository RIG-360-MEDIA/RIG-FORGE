// The front door of the practice site (scripts/ops/practice-site.sh). Unit forge-practice.service runs it.
//
//   node practice-door.mjs <folder> <private-network address> <port>   (PGBIN = folder of the Postgres programs)
//
// - runs the practice site's own Postgres, reachable only through a socket in <folder>/pg/sock;
// - listens on 127.0.0.1 and the private (Tailscale) address, never anywhere else;
// - passes each request to the release named in <folder>/current ("<release> <port>"), so a new
//   release takes over by rewriting that one line;
// - the site is plain HTTP inside the private network, so it takes "Secure" off cookies; a browser
//   would otherwise throw the sign-in cookie away.
import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** This machine, or the private network's range 100.64.0.0/10. */
export function allowedAddress(address) {
  if (address === '127.0.0.1') return true
  const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address)
  return !!m && Number(m[1]) >= 64 && Number(m[1]) <= 127 && Number(m[2]) <= 255 && Number(m[3]) <= 255
}

export const plainCookies = (cookies) => cookies.map((c) => c.replace(/;\s*Secure(?=\s*(;|$))/gi, ''))

export const localLocation = (location) => location.replace(/^https?:\/\/(127\.0\.0\.1|localhost):\d+(?=\/|$)/, '') || '/'

function serve(folder, address, port) {
  if (!allowedAddress(address) || !/^34\d\d$/.test(port)) {
    console.error(`practice-door: refusing to listen on ${address}:${port}`)
    process.exit(78)
  }
  const current = () => {
    try {
      const [release, appPort] = readFileSync(path.join(folder, 'current'), 'utf8').trim().split(' ')
      return { release, appPort: Number(appPort) }
    } catch {
      return null
    }
  }

  const sock = path.join(folder, 'pg', 'sock')
  const postgres = spawn(path.join(process.env.PGBIN, 'postgres'), ['-D', path.join(folder, 'pg', 'data'), '-k', sock, '-c', 'listen_addresses='], { stdio: 'inherit' })
  postgres.on('exit', (code) => process.exit(code ?? 1))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => postgres.kill('SIGINT'))

  const handle = (req, res) => {
    const now = current()
    if (!now) return res.writeHead(503, { 'content-type': 'text/plain' }).end('Practice site: nothing is deployed yet.\n')
    const up = http.request({ host: '127.0.0.1', port: now.appPort, method: req.method, path: req.url, headers: req.headers }, (reply) => {
      const headers = { ...reply.headers }
      if (headers['set-cookie']) headers['set-cookie'] = plainCookies(headers['set-cookie'])
      if (headers.location) headers.location = localLocation(headers.location)
      res.writeHead(reply.statusCode, headers)
      reply.pipe(res)
    })
    up.on('error', () => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502, { 'content-type': 'text/plain' }).end('Practice site: the app is not answering.\n')
    })
    res.on('close', () => up.destroy())
    req.pipe(up)
  }
  for (const host of new Set(['127.0.0.1', address])) http.createServer(handle).listen(Number(port), host)

  // After a restart of the machine, bring the release in use back up.
  const now = current()
  if (now) execFile('systemctl', ['--user', '--no-block', 'start', `forge-practice-app@${now.release}.service`], (error) => error && console.error('practice-door:', error.message))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve(...process.argv.slice(2, 5))
