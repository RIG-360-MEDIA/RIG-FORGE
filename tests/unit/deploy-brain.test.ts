// Bundle B2 (answers), PR B2c: deploy/brain in git (plan ST4.02.01 L4, WP-33;
// evidence B2 b2-plan.md F-7 and section 3). The t7 27B server for production
// is exactly what B0 measured (evidence S0.09 B0-ANS-BYDEV run.md): llama.cpp
// b11344, the Collect Q4_K_M blob, the same flags, thinking off, no request
// logging. Installed only from a tagged, clean checkout (never hand-edited on
// the box). Health = llama-server /health + /v1/models id. App timeouts 120 s.
// These tests run the scripts in their dry modes; nothing starts a server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = process.cwd()
const DIR = path.join(ROOT, 'deploy', 'brain')
const read = (f: string) => fs.readFileSync(path.join(DIR, f), 'utf8')
const bash = (args: string[], env: Record<string, string> = {}, cwd = ROOT) =>
  spawnSync('bash', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' })

/** brain.conf as a map (shell KEY=value lines, no secrets). */
function conf(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of read('brain.conf').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(?:"([^"]*)"|'([^']*)'|(\S*))\s*(#.*)?$/.exec(line.trim())
    if (m) out[m[1]!] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return out
}

/** The B0 command, word for word (run.md "Command"), model path and bind from brain.conf. */
const B0_FLAGS = [
  '--alias', 'qwen3.8-27b-q4_k_m', '--host', '100.72.225.89', '--port', '11665',
  '-ngl', 'all', '-fa', 'on', '-c', '32768', '-np', '2', '-ctk', 'q8_0', '-ctv', 'q8_0',
  '--jinja', '--reasoning-budget', '0', '--spec-type', 'draft-mtp', '--spec-draft-n-max', '3', '--metrics', '--no-webui',
]

test('B2c: every deploy/brain file is in git', () => {
  for (const f of ['README.md', 'brain.conf', 'serve-27b.sh', 'health-check.sh', 'write-version.sh', 'deploy.sh', 'forge-brain.service']) {
    assert.ok(fs.existsSync(path.join(DIR, f)), `deploy/brain/${f} missing`)
  }
})

test('B2c: brain.conf pins the B0 server: llama.cpp b11344 archives, the Q4_K_M blob, alias, bind, slots, context', () => {
  const c = conf()
  assert.equal(c.LLAMACPP_BUILD, 'b11344')
  assert.equal(c.LLAMACPP_ARCHIVE_SHA256, 'ab8c6127a9c7a302286771c59042534a9b014580ae24e9de202f67bd15a03b74')
  assert.equal(c.LLAMACPP_CUDART_SHA256, '24a5c2719cf8e314cc7a2e72c6206eaf849a74bfbd63194e1b7ae0f23d1cd5fb')
  assert.equal(c.MODEL_SHA256, 'f5f1dd8920d417aac2718b0bda3403da274301efdd6760b4f0f4b864ff2ad57d')
  assert.equal(c.MODEL_BYTES, '16810714464')
  assert.match(c.MODEL_PATH ?? '', /sha256-f5f1dd8920d417aac2718b0bda3403da274301efdd6760b4f0f4b864ff2ad57d$/)
  assert.equal(c.MODEL_ALIAS, 'qwen3.8-27b-q4_k_m')
  assert.equal(c.QUANTISATION, 'Q4_K_M')
  assert.equal(c.BIND_HOST, '100.72.225.89')
  assert.equal(c.BIND_PORT, '11665')
  assert.equal(c.CTX_SIZE, '32768')
  assert.equal(c.SLOTS, '2')
  assert.equal(c.LOG_BODIES, 'false')
})

test('B2c: brain.conf states the app timeouts (120 s), the app limiter (2 + 2, 15 s) and the health budget', () => {
  const c = conf()
  assert.equal(c.APP_LOCAL_LLM_TIMEOUT_MS, '120000')
  assert.equal(c.APP_ASSISTANT_REQUEST_TIMEOUT_MS, '120000')
  assert.equal(c.APP_LOCAL_LLM_MAX_CONCURRENCY, c.SLOTS, 'app limiter = server slots')
  assert.equal(c.APP_LOCAL_LLM_MAX_QUEUE, '2')
  assert.equal(c.APP_LOCAL_LLM_QUEUE_TIMEOUT_MS, '15000')
  assert.ok(Number(c.HEALTH_TIMEOUT_S) > 0 && Number(c.HEALTH_TIMEOUT_S) <= 15)
  // The server gives up after the app: llama-server's own HTTP timeout (default 600 s) is not lowered.
  assert.doesNotMatch(read('serve-27b.sh'), /--timeout|\s-to\s/)
})

test('B2c: serve-27b.sh --print-command prints the B0 command exactly; no verbose or request logging', () => {
  const r = bash([path.join(DIR, 'serve-27b.sh'), '--print-command'], { FORGE_BRAIN_HOME: '/srv/forge-brain' })
  assert.equal(r.status, 0, r.stderr)
  const words = r.stdout.trim().split(/\s+/)
  assert.match(words[0]!, /\/srv\/forge-brain\/llamacpp-b11344\/.*llama-server$/)
  assert.deepEqual(words.slice(1, 3), ['-m', conf().MODEL_PATH])
  assert.deepEqual(words.slice(3), B0_FLAGS)
  assert.doesNotMatch(r.stdout, /--verbose|--log-verbose|-lv\b|--slot-save|--log-prompts/)
})

test('B2c: serve-27b.sh refuses a model file whose size or sha256 is not the pinned blob', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-'))
  const fake = path.join(tmp, 'model.gguf')
  fs.writeFileSync(fake, 'not the model')
  const r = bash([path.join(DIR, 'serve-27b.sh'), '--check-model'], { MODEL_PATH: fake, FORGE_BRAIN_HOME: tmp })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /size|sha256/i)
})

test('B2c: health-check.sh checks /health (200 = loaded) and the /v1/models id, with a short timeout', () => {
  const src = read('health-check.sh')
  assert.match(src, /\/health\b/)
  assert.match(src, /\/v1\/models\b/)
  assert.match(src, /MODEL_ALIAS/)
  assert.match(src, /--max-time\s+"\$\{?HEALTH_TIMEOUT_S/)
  // Against a closed port it fails, and says which check failed.
  const r = bash([path.join(DIR, 'health-check.sh')], { BRAIN_URL: 'http://127.0.0.1:9', HEALTH_TIMEOUT_S: '2' })
  assert.notEqual(r.status, 0)
  assert.match(r.stdout + r.stderr, /health/i)
})

test('B2c: write-version.sh writes every #40 VERSION field; log_bodies is false', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-v-'))
  const model = path.join(tmp, 'model.gguf')
  const template = path.join(tmp, 'template.jinja')
  fs.writeFileSync(model, 'model bytes')
  fs.writeFileSync(template, '{{ messages }}')
  const out = path.join(tmp, 'VERSION.json')
  const r = bash([path.join(DIR, 'write-version.sh'), out], {
    MODEL_PATH: model, CHAT_TEMPLATE_FILE: template, GIT_SHA: 'a'.repeat(40), FORGE_BRAIN_HOME: tmp,
  })
  assert.equal(r.status, 0, r.stderr)
  const v = JSON.parse(fs.readFileSync(out, 'utf8')) as Record<string, unknown>
  for (const f of ['sha', 'runtime', 'runtime_version', 'quantisation', 'chat_template_hash', 'model_file_hash', 'log_bodies']) assert.ok(f in v, f)
  assert.equal(v.sha, 'a'.repeat(40))
  assert.equal(v.runtime, 'llama.cpp')
  assert.equal(v.runtime_version, 'b11344')
  assert.equal(v.quantisation, 'Q4_K_M')
  assert.equal(v.log_bodies, false)
  assert.match(String(v.model_file_hash), /^sha256:[0-9a-f]{64}$/)
  assert.match(String(v.chat_template_hash), /^sha256:[0-9a-f]{64}$/)
})

test('B2c: the systemd user unit restarts always and runs the serve script from the install dir', () => {
  const unit = read('forge-brain.service')
  assert.match(unit, /^Restart=always$/m)
  assert.match(unit, /^ExecStart=%h\/forge-brain\/current\/deploy\/brain\/serve-27b\.sh$/m)
  assert.match(unit, /^WantedBy=default\.target$/m)
})

test('B2c: deploy.sh refuses a dirty checkout and an untagged HEAD (box SHA = tag)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-git-'))
  const git = (...a: string[]) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8' })
  git('init', '-q')
  git('config', 'user.email', 'ci@example.invalid')
  git('config', 'user.name', 'ci')
  fs.writeFileSync(path.join(tmp, 'a.txt'), '1')
  git('add', '.')
  git('commit', '-q', '-m', 'one')
  const deploy = path.join(DIR, 'deploy.sh')
  const untagged = bash([deploy, '--check-only'], { FORGE_BRAIN_SRC: tmp })
  assert.notEqual(untagged.status, 0)
  assert.match(untagged.stderr, /tag/i)
  git('tag', 'brain-test-1')
  fs.writeFileSync(path.join(tmp, 'a.txt'), '2')
  const dirty = bash([deploy, '--check-only'], { FORGE_BRAIN_SRC: tmp })
  assert.notEqual(dirty.status, 0)
  assert.match(dirty.stderr, /dirty|uncommitted/i)
  git('checkout', '-q', '--', 'a.txt')
  const clean = bash([deploy, '--check-only'], { FORGE_BRAIN_SRC: tmp })
  assert.equal(clean.status, 0, clean.stderr)
  assert.match(clean.stdout, /brain-test-1/)
})
