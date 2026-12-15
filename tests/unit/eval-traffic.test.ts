// Plan 03 I-10, ST0.08.02 (RT2-07, RT3-13, RT3-19): signed eval traffic.
// The 14 cases of the plan, against the gate the routes use, with in-memory
// nonce and audit stores (the Postgres versions are in
// tests/integration/eval-traffic-pg.test.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'

import { ageDecrypt, generateIdentity } from '../../lib/eval-traffic/age'
import { gateEvalTraffic, type EvalAuditRow, type EvalRoute, type GateDeps } from '../../lib/eval-traffic/gate'
import { evalConfigFromEnv, memoryNonceStore, realQueryLogWhere, sha256Hex, signEvalRequest, type EvalConfig } from '../../lib/eval-traffic/verify'
import { memoryStore, setRateLimitStore, takeRateLimit } from '../../lib/security/rate-limit'

// Made per run: no key-shaped literal in the repo.
const KEY = randomBytes(24).toString('hex')
const OLD_KEY = randomBytes(24).toString('hex')
const EVAL_USER = 'user-eval-account'
const OWNER = generateIdentity()
const NOW = Date.parse('2026-12-15T10:00:00Z')

const config = (over: Partial<EvalConfig> = {}): EvalConfig => ({
  accountUserId: EVAL_USER,
  keys: [{ key: KEY, until: null }],
  ownerRecipient: OWNER.recipient,
  nasAllowedPaths: new Set(['/MON-PROD/doc-a.pdf']),
  ...over,
})

function headers(map: Record<string, string>) {
  const m = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]))
  return { get: (n: string) => m.get(n.toLowerCase()) ?? null }
}

function signed(body: string, opts: { key?: string; ts?: number; nonce?: string; run?: string } = {}) {
  const ts = String(Math.floor((opts.ts ?? NOW) / 1000))
  const nonce = opts.nonce ?? randomUUID()
  const run = opts.run ?? 'mon-2026-12-15'
  return headers({
    'X-Forge-Eval-Run': run, 'X-Forge-Eval-Ts': ts, 'X-Forge-Eval-Nonce': nonce,
    'X-Forge-Eval-Sig': signEvalRequest(opts.key ?? KEY, run, ts, body, nonce),
  })
}

function harness(cfg = config()) {
  const audits: EvalAuditRow[] = []
  const nonces = memoryNonceStore()
  let nonceCalls = 0
  const deps: GateDeps = {
    config: cfg, now: NOW,
    nonces: { claim: (n, t) => { nonceCalls++; return nonces.claim(n, t) } },
    audit: { write: async (r) => { audits.push(r) } },
  }
  const gate = (h: ReturnType<typeof headers>, body: string, userId = EVAL_USER, route: EvalRoute = 'bylaws_tab', now = NOW) =>
    gateEvalTraffic({ headers: h, body, userId, route }, { ...deps, now })
  return { audits, gate, nonceCalls: () => nonceCalls }
}

const BODY = JSON.stringify({ query: 'FAR for a 150 sq m residential plot in Uttarakhand', state: 'Uttarakhand' })
const QUESTION = 'FAR for a 150 sq m residential plot in Uttarakhand'

test('1. signed eval request: accepted; question only hashed and encrypted; audit row with answer hash, no text', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY), BODY)
  assert.ok('eval' in g && g.eval, 'accepted as eval traffic')
  const f = g.eval.logFields(QUESTION)
  assert.equal(f.isEval, true)
  assert.equal(f.questionSha256, sha256Hex(QUESTION))
  assert.equal(ageDecrypt(f.questionEnc, OWNER.identity).toString('utf8'), QUESTION, 'decrypts with the owner key')
  assert.ok(!f.questionEnc.toString('latin1').includes(QUESTION), 'ciphertext is not the plaintext')
  await g.eval.finish({ responseBytes: 1234, answerText: 'The FAR is 1.80 [1].', docIds: ['/Bylaws/x.pdf#12'] })
  assert.equal(h.audits.length, 1)
  const a = h.audits[0]!
  assert.equal(a.outcome, 'accepted')
  assert.equal(a.answerSha256, sha256Hex('The FAR is 1.80 [1].'))
  assert.equal(a.runId, 'mon-2026-12-15')
  assert.equal(a.requestBytes, Buffer.byteLength(BODY))
  assert.ok(!JSON.stringify(a).includes('1.80') && !JSON.stringify(a).includes(QUESTION), 'no answer or question text in the audit')
  // Stats, feedback queues and sampling read only real rows.
  assert.deepEqual(realQueryLogWhere({ accountUserId: EVAL_USER }), { isEval: false, NOT: { userId: EVAL_USER } })
})

test('2. bad signature: 401, audit row "rejected", not served', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY, { key: randomBytes(24).toString('hex') }), BODY)
  assert.ok('response' in g)
  assert.equal(g.response.status, 401)
  assert.deepEqual(h.audits.map((a) => [a.outcome, a.reason]), [['rejected', 'bad-signature']])
})

test('3. body changed after signing: 401', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY), BODY.replace('150', '250'))
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'bad-signature')
})

test('4. timestamp 6 minutes old (or ahead): 401', async () => {
  const h = harness()
  const old = await h.gate(signed(BODY, { ts: NOW - 6 * 60_000 }), BODY)
  const ahead = await h.gate(signed(BODY, { ts: NOW + 6 * 60_000 }), BODY)
  const edge = await h.gate(signed(BODY, { ts: NOW - 4 * 60_000 }), BODY)
  assert.ok('response' in old && 'response' in ahead && 'eval' in edge)
  assert.deepEqual(h.audits.filter((a) => a.outcome === 'rejected').map((a) => a.reason), ['expired', 'expired'])
})

test('5. same nonce twice: the second is a replay, 401', async () => {
  const h = harness()
  const nonce = randomUUID()
  const first = await h.gate(signed(BODY, { nonce }), BODY)
  const second = await h.gate(signed(BODY, { nonce }), BODY)
  assert.ok('eval' in first)
  assert.ok('response' in second && second.response.status === 401)
  assert.equal(h.audits.at(-1)!.reason, 'replayed')
})

test('6. valid signature from a non-eval session: 401', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY), BODY, 'user-real-architect')
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'not-eval-account')
})

test('7. eval account with no signature: 401 (fails closed, never served as a normal request)', async () => {
  const h = harness()
  const g = await h.gate(headers({}), BODY)
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'missing-signature')
})

test('8. rate limits: the eval account is limited exactly like a user, before the eval check', async () => {
  setRateLimitStore(memoryStore())
  const run = async (user: string) => {
    const out: boolean[] = []
    for (let i = 0; i < 8; i++) out.push((await takeRateLimit(user, 'rag-answer', NOW + i)).allowed)
    return out
  }
  assert.deepEqual(await run(EVAL_USER), await run('user-real-architect'))
  assert.equal((await run('user-third')).filter(Boolean).length, 6)
  setRateLimitStore(null)
  // The route checks the normal limit first, then the eval gate.
  const src = readFileSync(new URL('../../app/api/nas/bylaws/answer/route.ts', import.meta.url), 'utf8')
  assert.ok(src.indexOf("rateLimitResponse(rlClaims.userId, 'rag-answer')") < src.indexOf('gateEvalTraffic('), 'rate limit before the eval gate')
})

test('9. key rotation: the old key works until its end (capped at 24 h), then 401', async () => {
  const until = NOW + 60 * 60_000
  const cfg = config({ keys: [{ key: KEY, until: null }, { key: OLD_KEY, until }] })
  const h = harness(cfg)
  const within = await h.gate(signed(BODY, { key: OLD_KEY }), BODY)
  assert.ok('eval' in within, 'old key accepted inside the window')
  const later = NOW + 2 * 60 * 60_000
  const after = await h.gate(signed(BODY, { key: OLD_KEY, ts: later }), BODY, EVAL_USER, 'bylaws_tab', later)
  assert.ok('response' in after && after.response.status === 401)
  const env = evalConfigFromEnv({ EVAL_SIGNING_KEY: KEY, EVAL_SIGNING_KEY_PREVIOUS: OLD_KEY, EVAL_SIGNING_KEY_PREVIOUS_UNTIL: '2027-06-01T00:00:00Z', EVAL_SIGNING_KEY_ROTATED_AT: new Date(NOW).toISOString(), EVAL_ACCOUNT_USER_ID: EVAL_USER }, NOW)
  assert.equal(env.keys[1]!.until, NOW + 24 * 60 * 60_000, 'a far end is capped at rotation + 24 h')
  assert.equal(evalConfigFromEnv({ EVAL_SIGNING_KEY_PREVIOUS: OLD_KEY }, NOW).keys.length, 0, 'an old key without an end is never accepted')
})

// RT-B-04: the cap must be fixed at rotation + 24 h. gate.ts rebuilds the
// config on every request with the request's clock, so a cap based on "now"
// slides forward forever.
const ROTATION_ENV = (rotatedAt: number | null, until = '2099-01-01T00:00:00Z') => ({
  EVAL_SIGNING_KEY: KEY,
  EVAL_SIGNING_KEY_PREVIOUS: OLD_KEY,
  EVAL_SIGNING_KEY_PREVIOUS_UNTIL: until,
  ...(rotatedAt === null ? {} : { EVAL_SIGNING_KEY_ROTATED_AT: new Date(rotatedAt).toISOString() }),
  EVAL_ACCOUNT_USER_ID: EVAL_USER,
  EVAL_OWNER_AGE_RECIPIENT: OWNER.recipient,
})

test('9b. RT-B-04: far UNTIL + clock moved 25 h past rotation gives 401 (fixed cap, not sliding)', async () => {
  const env = ROTATION_ENV(NOW)
  const atRotation = await harness(evalConfigFromEnv(env, NOW)).gate(signed(BODY, { key: OLD_KEY }), BODY)
  assert.ok('eval' in atRotation, 'old key accepted right after rotation')
  const h23 = NOW + 23 * 60 * 60_000
  const inside = await harness(evalConfigFromEnv(env, h23)).gate(signed(BODY, { key: OLD_KEY, ts: h23 }), BODY, EVAL_USER, 'bylaws_tab', h23)
  assert.ok('eval' in inside, 'old key accepted 23 h after rotation')
  const h25 = NOW + 25 * 60 * 60_000
  const cfg25 = evalConfigFromEnv(env, h25)
  assert.equal(cfg25.keys.find((k) => k.key === OLD_KEY)?.until ?? null, NOW + 24 * 60 * 60_000, 'cap stays at rotation + 24 h when built later')
  const after = await harness(cfg25).gate(signed(BODY, { key: OLD_KEY, ts: h25 }), BODY, EVAL_USER, 'bylaws_tab', h25)
  assert.ok('response' in after && after.response.status === 401, 'old key refused 25 h after rotation')
  const current = await harness(cfg25).gate(signed(BODY, { key: KEY, ts: h25 }), BODY, EVAL_USER, 'bylaws_tab', h25)
  assert.ok('eval' in current, 'the current key still works')
})

test('9c. RT-B-04: old key without a valid rotation time, or with a future one, is never accepted', () => {
  const oldKeys = (cfg: EvalConfig) => cfg.keys.filter((k) => k.key === OLD_KEY).length
  assert.equal(oldKeys(evalConfigFromEnv(ROTATION_ENV(null), NOW)), 0, 'no ROTATED_AT: old key refused')
  assert.equal(oldKeys(evalConfigFromEnv({ ...ROTATION_ENV(NOW), EVAL_SIGNING_KEY_ROTATED_AT: 'soon' }, NOW)), 0, 'unparseable ROTATED_AT: old key refused')
  const future = NOW + 10 * 24 * 60 * 60_000
  assert.equal(oldKeys(evalConfigFromEnv(ROTATION_ENV(future), NOW)), 0, 'ROTATED_AT in the future cannot push the cap forward')
  const honest = evalConfigFromEnv(ROTATION_ENV(NOW - 60 * 60_000, new Date(NOW + 60 * 60_000).toISOString()), NOW)
  assert.equal(honest.keys.find((k) => k.key === OLD_KEY)?.until, NOW + 60 * 60_000, 'an UNTIL inside the window is kept')
})

test('10. NAS documents outside the eval list: flagged, and the audit row is an alert', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY), BODY)
  assert.ok('eval' in g && g.eval)
  assert.deepEqual(g.eval.outsideScope(['/MON-PROD/doc-a.pdf', '/Private/salaries.xlsx']), ['/Private/salaries.xlsx'])
  await g.eval.finish({ responseBytes: 10, answerText: '', docIds: ['/Private/salaries.xlsx#0'], alert: 'nas-out-of-scope' })
  assert.equal(h.audits[0]!.outcome, 'scope_alert')
  assert.deepEqual(evalConfigFromEnv({}).nasAllowedPaths, null, 'no list configured: nothing is allowed')
  assert.deepEqual(config({ nasAllowedPaths: null }).nasAllowedPaths, null)
})

test('11. partial eval headers: 401 even from a normal user', async () => {
  const h = harness()
  const g = await h.gate(headers({ 'X-Forge-Eval-Run': 'r1' }), BODY, 'user-real-architect')
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'partial-headers')
})

test('12. nothing configured: a signed request is rejected, not served', async () => {
  const h = harness(config({ keys: [], accountUserId: null }))
  const g = await h.gate(signed(BODY), BODY)
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'not-configured')
})

test('13. chat route: verified eval traffic is not served there yet (fails closed)', async () => {
  const h = harness()
  const g = await h.gate(signed(BODY), BODY, EVAL_USER, 'chat_docs')
  assert.ok('response' in g && g.response.status === 401)
  assert.equal(h.audits[0]!.reason, 'route-not-enabled')
})

test('14. a normal request: no eval headers, not the eval account -> normal, no audit, no nonce lookup', async () => {
  const h = harness()
  const g = await h.gate(headers({ cookie: 'session=x' }), BODY, 'user-real-architect')
  assert.ok('eval' in g && g.eval === null)
  assert.equal(h.audits.length, 0)
  assert.equal(h.nonceCalls(), 0)
})
