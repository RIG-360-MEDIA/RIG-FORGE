// Production-behind-main check (red-team RT-P0A-22). A forward deploy refused during a
// build is not retried; this scheduled check fails (GitHub notifies the owner) when
// production has served a commit other than main HEAD for longer than the grace period.
//
//   node scripts/ops/deploy-drift.mjs        (env: APP_URL, GITHUB_TOKEN, GITHUB_REPOSITORY,
//                                             DRIFT_GRACE_MINUTES default 90)
import { pathToFileURL } from 'node:url'

export function driftVerdict({ served, head, headAt, now, graceMinutes = 90 }) {
  if (!/^[0-9a-f]{7,40}$/.test(served ?? '')) return { ok: false, reason: 'production did not report its commit on /api/version' }
  if (head.startsWith(served)) return { ok: true, reason: `production serves main HEAD ${head.slice(0, 12)}` }
  const behindMin = Math.round((now - Date.parse(headAt)) / 60_000)
  if (behindMin < graceMinutes) return { ok: true, reason: `main HEAD ${head.slice(0, 12)} is ${behindMin} min old (deploy may be in progress)` }
  return { ok: false, reason: `production (${served.slice(0, 12)}) is behind main HEAD ${head.slice(0, 12)} for ${behindMin} min: a deploy was refused or failed; re-run the Deploy workflow once the build lock is released` }
}

async function main(env) {
  const r = await fetch(`${env.APP_URL}/api/version`, { signal: AbortSignal.timeout(90_000) })
  const served = r.ok ? String((await r.json())?.commit ?? '') : ''
  const gh = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/commits/main`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } })
  if (!gh.ok) throw new Error(`GitHub API answered ${gh.status}`)
  const c = await gh.json()
  const v = driftVerdict({ served, head: c.sha, headAt: c.commit.committer.date, now: Date.now(), graceMinutes: Number(env.DRIFT_GRACE_MINUTES ?? 90) })
  ;(v.ok ? console.log : console.error)(`deploy-drift: ${v.reason}`)
  return v.ok ? 0 : 1
}

// No top-level await: the unit tests load this file through tsx's CommonJS transform.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.env).then((code) => { process.exitCode = code }, (e) => {
    console.error(`deploy-drift: failed: ${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 2
  })
}
