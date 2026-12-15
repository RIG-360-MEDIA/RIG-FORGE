/**
 * The runner side of the I-10 signed eval request (plan 03 I-10, ST0.08.02;
 * the server side is lib/eval-traffic/verify.ts in PR #42). The format is
 * pinned by tests/unit/eval-sign.test.ts so the two cannot drift:
 *
 *   X-Forge-Eval-Run    run id
 *   X-Forge-Eval-Ts     unix seconds
 *   X-Forge-Eval-Nonce  random, single use
 *   X-Forge-Eval-Sig    hex HMAC-SHA256(EVAL_SIGNING_KEY, run_id|timestamp|sha256(body)|nonce)
 *
 * The key is read by the caller from the environment (forge-mon secret
 * EVAL_SIGNING_KEY) and never written anywhere.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'

export const EVAL_HEADERS = {
  run: 'X-Forge-Eval-Run',
  ts: 'X-Forge-Eval-Ts',
  nonce: 'X-Forge-Eval-Nonce',
  sig: 'X-Forge-Eval-Sig',
} as const

const sha256Hex = (data: string) => createHash('sha256').update(data).digest('hex')

export function signEvalRequest(key: string, runId: string, timestamp: string, body: string, nonce: string): string {
  return createHmac('sha256', key).update(`${runId}|${timestamp}|${sha256Hex(body)}|${nonce}`).digest('hex')
}

const SAFE = /^[A-Za-z0-9._:-]{1,128}$/

/** A header signer for one run: fresh nonce and timestamp per request body. */
export function evalSigner(key: string, runId: string, now: () => number = Date.now, nonce: () => string = () => randomBytes(16).toString('hex')) {
  if (!key || key.length < 16) throw new Error('eval signing key missing or too short')
  if (!SAFE.test(runId)) throw new Error('run id must match [A-Za-z0-9._:-]{1,128}')
  return (body: string): Record<string, string> => {
    const ts = String(Math.floor(now() / 1000)), n = nonce()
    return { [EVAL_HEADERS.run]: runId, [EVAL_HEADERS.ts]: ts, [EVAL_HEADERS.nonce]: n, [EVAL_HEADERS.sig]: signEvalRequest(key, runId, ts, body, n) }
  }
}
