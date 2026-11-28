/**
 * Every API route in app/api, discovered from the file system, so a new route
 * is checked by the access matrix without anyone remembering to add it.
 */
import fs from 'node:fs'
import path from 'node:path'

import { REPO_ROOT } from './env'

export interface Route {
  /** e.g. /api/projects/[id]/members */
  pattern: string
  methods: string[]
  file: string
}

export function discoverRoutes(): Route[] {
  const apiDir = path.join(REPO_ROOT, 'app', 'api')
  const out: Route[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.name === 'route.ts') {
        const src = fs.readFileSync(full, 'utf8')
        const methods = [...src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1])
        const rel = path.relative(apiDir, path.dirname(full)).split(path.sep).join('/')
        out.push({ pattern: `/api/${rel}`, methods: [...new Set(methods)], file: path.relative(REPO_ROOT, full).split(path.sep).join('/') })
      }
    }
  }
  walk(apiDir)
  return out.sort((a, b) => a.pattern.localeCompare(b.pattern))
}

/** Fill [param] and [...rest] segments. `values` maps a param name to a value. */
export function fill(pattern: string, values: Record<string, string> = {}, fallback = 'cl00000000000000suite0000'): string {
  return pattern
    .replace(/\[\.\.\.([^\]]+)\]/g, (_, n) => values[n] ?? 'suite/none.png')
    .replace(/\[([^\]]+)\]/g, (_, n) => values[n] ?? fallback)
}

/** Mirrors EXTERNAL_API_ALLOWLIST in middleware.ts. */
export const EXTERNAL_ALLOWLIST = [
  '/api/auth/', '/api/branding', '/api/health', '/api/heartbeat', '/api/projects', '/api/tasks',
  '/api/notifications', '/api/users/me/', '/api/push/subscribe',
]
export const externalAllowed = (p: string) =>
  EXTERNAL_ALLOWLIST.some((e) => (e.endsWith('/') ? p.startsWith(e) : p === e || p.startsWith(`${e}/`)))
