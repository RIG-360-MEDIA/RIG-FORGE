#!/usr/bin/env node
/**
 * Start RIG Forge against a SANDBOX database schema for the test suite.
 *
 *   node tests/suite/scripts/sandbox-server.mjs --env <app .env> [options]
 *
 * Options
 *   --env <file>            App env file (DATABASE_URL, DIRECT_URL, JWT_SECRET, ...). Required.
 *   --env-keys <file>=K1,K2 Copy only these keys from another env file (repeatable).
 *   --schema <name>         Postgres schema to use. Default dev_perm. "public" is refused.
 *   --port <n>              Default 3010.
 *   --mode start|dev        start = production build + `next start` (default; the only mode in which
 *                           per-company scoping works, see README). dev = `next dev`.
 *   --rebuild               Force `next build` even when a build already exists.
 *   --build-only            Build and exit (no server).
 *   --live-nas              Keep NAS / Qdrant / embedding keys (read-only workspace checks). Off by default.
 *   --no-ai                 Remove every AI provider key, so AI features use their fallbacks.
 *
 * Whatever the env files say, this script removes the integrations that would
 * write outside the sandbox: R2 uploads, phone pushes, the WhatsApp bridge,
 * GitHub, and the office GPU (LOCAL_LLM_*). The cron secret is replaced with a
 * random value nobody knows, so no test can start a cron job.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : def
}
const all = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const flag = (name) => args.includes(`--${name}`)

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../..')
const envFile = opt('env', process.env.FORGE_ENV_FILE)
if (!envFile) {
  console.error('sandbox-server: pass --env <path to the app .env> (or set FORGE_ENV_FILE)')
  process.exit(2)
}
const schema = opt('schema', process.env.FORGE_TEST_SCHEMA || 'dev_perm')
if (!/^[a-z_][a-z0-9_]*$/i.test(schema) || schema.toLowerCase() === 'public') {
  console.error(`sandbox-server: refusing schema "${schema}". Use a sandbox schema such as dev_perm, never public.`)
  process.exit(2)
}
const port = opt('port', process.env.PORT || '3010')
const mode = opt('mode', 'start')

function readEnv(file) {
  const out = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/)
    if (m) out[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1')
  }
  return out
}

const env = { ...process.env, ...readEnv(envFile) }
for (const spec of all('env-keys')) {
  const [file, keys] = spec.split(/=(?=[^=]*$)/)
  const src = readEnv(file)
  for (const k of keys.split(',').map((s) => s.trim()).filter(Boolean)) if (src[k] !== undefined) env[k] = src[k]
}

for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
  if (!env[key]) continue
  const u = new URL(env[key])
  u.searchParams.set('schema', schema)
  env[key] = u.toString()
}
if (!env.DATABASE_URL) {
  console.error('sandbox-server: DATABASE_URL missing from the env file')
  process.exit(2)
}

// ── Never write outside the sandbox ──
const STRIP = [
  'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_HOST', 'R2_SIGNING_SECRET',
  'VAPID_PRIVATE_KEY', 'WA_BRIDGE_URL', 'WA_BRIDGE_SECRET', 'GITHUB_TOKEN',
  'LOCAL_LLM_API_KEY', 'LOCAL_LLM_BASE_URL', 'LOCAL_LLM_MODEL', 'NODE_ENV',
]
const NAS = ['TRIJYA_NAS_BASE_URL', 'CF_ACCESS_CLIENT_ID', 'CF_ACCESS_CLIENT_SECRET', 'QDRANT_URL', 'QDRANT_API_KEY', 'HF_API_KEY']
const AI = ['GROQ_API_KEYS', 'GEMINI_API_KEYS', 'CEREBRAS_API_KEYS', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'HF_API_KEY']
for (const k of STRIP) delete env[k]
if (!flag('live-nas')) for (const k of NAS) delete env[k]
if (flag('no-ai')) for (const k of AI) delete env[k]
// Temporary passwords are stored encrypted. Without a key they are not stored at
// all, so give the sandbox its own fixed key (never a real one).
if (!env.FIELD_ENCRYPTION_KEY) env.FIELD_ENCRYPTION_KEY = crypto.createHash('sha256').update(`sandbox-only:${schema}`).digest('hex')
env.CRON_SECRET = crypto.randomBytes(24).toString('hex')
env.RIGFORGE_WA_SECRET = crypto.randomBytes(24).toString('hex')
env.ISSUE_NOTIFY_EMAIL = 'nobody@example.invalid'
env.NAS_ORG_ID = env.NAS_ORG_ID || 'trijya'
env.NEXT_PUBLIC_APP_URL = `http://localhost:${port}`
env.SESSION_COOKIE_SECURE = 'false'
env.PORT = String(port)
env.NEXT_DIST_DIR = mode === 'dev' ? `.next-suite-dev-${port}` : '.next-suite'
env.FORGE_TEST_SANDBOX = schema
// The suite calls the search routes far faster than a person; keep the per-user
// limits (lib/security/rate-limit.ts) out of its way unless a test sets them.
env.RATE_LIMIT_RAG_ANSWER = env.RATE_LIMIT_RAG_ANSWER || '1000,100000'
env.RATE_LIMIT_RAG_SEARCH = env.RATE_LIMIT_RAG_SEARCH || '1000,100000'
env.RATE_LIMIT_NAS_FILE = env.RATE_LIMIT_NAS_FILE || '1000,100000'

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
if (mode === 'start') {
  const built = fs.existsSync(path.join(root, env.NEXT_DIST_DIR, 'BUILD_ID'))
  if (!built || flag('rebuild')) {
    console.log(`sandbox-server: building into ${env.NEXT_DIST_DIR} ...`)
    const b = spawnSync(npx, ['next', 'build'], { cwd: root, stdio: 'inherit', shell: true, env: { ...env, NODE_ENV: 'production' } })
    if (b.status !== 0) process.exit(b.status ?? 1)
  }
}
if (flag('build-only')) process.exit(0)
console.log(`sandbox-server: ${mode} on http://localhost:${port}, schema ${schema}, live NAS ${flag('live-nas') ? 'on' : 'off'}, AI ${flag('no-ai') ? 'off' : 'on'}`)
const child = spawn(npx, ['next', mode, '-p', String(port)], { cwd: root, stdio: 'inherit', shell: true, env })
child.on('exit', (code) => process.exit(code ?? 0))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
