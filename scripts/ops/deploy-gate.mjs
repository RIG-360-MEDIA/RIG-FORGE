// The production deploy gate (plan ST0.02.04 HOW d-f, 06 LG-3). .github/workflows/deploy.yml
// only runs `node scripts/ops/deploy-gate.mjs`; every decision is here, behind injected
// I/O, so tests/unit/deploy-gate.test.ts drives every path (red-team RT-P0A-01/-02/-04/-05).
//
// Modes (deployPlan):
//   refuse       not main; a rollback input that is not a full 40-hex SHA; the hook is set
//                but the read-only DB secret is not (fail closed, RT-P0A-01); a rollback
//                with no hook to call.                               exit 2, alert
//   skip         neither secret set (before OWN-21): Render auto-deploy still on.  exit 0
//   report-only  DB secret set, hook not: deploy-check runs and reports (a refusal while
//                Render auto-deploys is worth a red run).        exit = deploy-check's
//   forward      both set: wait for every required CI job to be green on this commit
//                (RT-P0A-05), skip if main has moved on (the newer run deploys), run
//                deploy-check --require-lock-table, then call the hook for this commit.
//   rollback     ROLLBACK_SHA set: verified by rollback-verify.mjs (served per post-deploy
//                history on main, pair from origin/main); skips CI, lock and reindex
//                waits; always alerted (owner approves afterwards, LG-3). A rollback whose
//                alert cannot be sent still deploys, but the job then fails (exit 3) so
//                GitHub notifies the owner.
// The hook URL is a credential: it is never printed.
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import { decideDeploy } from './deploy-decision.mjs'
import { isFullSha, verifyRollback, readJudgedFromMain, isOnMain, recomputeCodeTreeHash, POST_DEPLOY_PATH } from './rollback-verify.mjs'

export const REQUIRED_CHECKS = ['check', 'services', 'build', 'migrations', 'security']
const POLL_MS = 30_000

export function deployPlan({ ref, hookSet, dbUrlSet, rollbackSha }) {
  if (ref !== 'refs/heads/main') return { mode: 'refuse', code: 2, reason: `deploys run only from main (this run: ${String(ref).slice(0, 80)})` }
  if (rollbackSha) {
    if (!isFullSha(rollbackSha)) return { mode: 'refuse', code: 2, reason: 'rollback_sha must be a full 40-character lowercase hex commit SHA' }
    if (!hookSet) return { mode: 'refuse', code: 2, reason: 'rollback requested but RENDER_DEPLOY_HOOK is not set (OWN-21); use the Render dashboard rollback' }
    return { mode: 'rollback', code: 0, reason: `rollback requested to ${rollbackSha}` }
  }
  if (hookSet && !dbUrlSet) return { mode: 'refuse', code: 2, reason: 'RENDER_DEPLOY_HOOK is set but DEPLOY_CHECK_DATABASE_URL is not: deploy-check cannot run, so nothing is deployed (fail closed)' }
  if (!hookSet && !dbUrlSet) return { mode: 'skip', code: 0, reason: 'RENDER_DEPLOY_HOOK and DEPLOY_CHECK_DATABASE_URL not set yet (OWN-21): Render auto-deploy is still on; nothing checked or triggered here' }
  if (!hookSet) return { mode: 'report-only', code: 0, reason: 'RENDER_DEPLOY_HOOK not set (OWN-21): deploy-check reports only; Render auto-deploy is still on' }
  return { mode: 'forward', code: 0, reason: 'forward deploy: CI wait, deploy-check, then the deploy hook' }
}

/** @param {Array<Record<string, any>>} checkRuns GitHub check runs for one commit */
export function ciVerdict(checkRuns, required = REQUIRED_CHECKS) {
  const latest = new Map()
  for (const r of checkRuns ?? []) {
    if (r?.app?.slug !== 'github-actions' || !required.includes(r.name)) continue
    const prev = latest.get(r.name)
    if (!prev || Number(r.id) > Number(prev.id)) latest.set(r.name, r)
  }
  const missing = required.filter((n) => !latest.has(n) || latest.get(n).status !== 'completed')
  const failed = required.filter((n) => latest.get(n)?.status === 'completed' && latest.get(n).conclusion !== 'success')
  if (failed.length) return { state: 'failure', failed, missing }
  if (missing.length) return { state: 'pending', failed, missing }
  return { state: 'success', failed, missing }
}

const short = (s) => String(s).slice(0, 12)

export async function runGate(env, io) {
  const sha = env.GITHUB_SHA
  const rollbackSha = env.ROLLBACK_SHA ?? ''
  const plan = deployPlan({ ref: env.GITHUB_REF, hookSet: !!env.RENDER_DEPLOY_HOOK, dbUrlSet: !!env.DEPLOY_CHECK_DATABASE_URL, rollbackSha })
  io.log(`deploy-gate: ${plan.reason}`)

  if (plan.mode === 'refuse') {
    await io.alert({ title: 'deploy: refused (configuration)', body: `${plan.reason}\ncommit ${short(sha)}` })
    return plan.code
  }
  if (plan.mode === 'skip') return 0
  if (plan.mode === 'report-only') return io.runDeployCheck([])

  if (plan.mode === 'rollback') {
    const facts = await io.rollbackFacts(rollbackSha)
    const d = decideDeploy({ now: Date.now(), rollback: verifyRollback(facts) })
    for (const l of d.lines) (d.ok ? io.log : io.error)(l)
    if (!d.ok) {
      await io.alert({ title: `deploy: rollback to ${short(rollbackSha)} REFUSED`, body: d.lines.join('\n') })
      return 1
    }
    try {
      await io.triggerHook(rollbackSha)
    } catch (e) {
      await io.alert({ title: `deploy: rollback to ${short(rollbackSha)} FAILED to trigger`, body: e instanceof Error ? e.message : String(e) })
      return 1
    }
    io.log(`deploy-gate: rollback deploy triggered for ${rollbackSha}`)
    const sent = await io.alert({ title: `deploy: ROLLBACK to ${short(rollbackSha)} (owner approval needed)`, body: `${d.lines.join('\n')}\nRollback-class deploy (06 LG-3): approve or reverse it.` })
    if (!sent) { io.error('deploy-gate: rollback deployed but no alert could be sent; failing the job so GitHub notifies the owner'); return 3 }
    return 0
  }

  // forward
  const polls = Math.max(0, Math.ceil((Number(env.CI_WAIT_MINUTES ?? 45) * 60_000) / POLL_MS))
  let v = { state: 'pending', missing: REQUIRED_CHECKS, failed: [] }
  for (let i = 0; i <= polls; i++) {
    v = ciVerdict(await io.checkRuns(sha))
    if (v.state !== 'pending') break
    if (i < polls) { io.log(`deploy-gate: waiting for CI on ${short(sha)}: ${v.missing.join(', ')}`); await io.sleep(POLL_MS) }
  }
  if (v.state !== 'success') {
    io.error(`deploy-gate: REFUSE - CI on ${short(sha)} is ${v.state} (${[...v.failed, ...v.missing].join(', ')}); forward deploys need every required job green`)
    return 1
  }
  const head = await io.mainHead()
  if (head !== sha) {
    io.log(`deploy-gate: main has moved on to ${short(head)}; this commit is not deployed (the newer run deploys main)`)
    return 0
  }
  const code = await io.runDeployCheck(['--require-lock-table'])
  if (code !== 0) {
    await io.alert({ title: `deploy: forward deploy of ${short(sha)} refused by deploy-check`, body: `deploy-check exited ${code} (reindex or build running, or the lock table is unreadable). Production stays on the previous commit; the drift check alerts if it stays behind main.` })
    return code
  }
  try {
    await io.triggerHook(sha)
  } catch (e) {
    await io.alert({ title: `deploy: hook call failed for ${short(sha)}`, body: e instanceof Error ? e.message : String(e) })
    return 1
  }
  io.log(`deploy-gate: deploy triggered for ${sha}`)
  return 0
}

/**
 * The live config_hash from GET /api/config-status, read as the eval account (OWN-19): the
 * route accepts only an admin session or the eval account, never a shared secret (#31,
 * judge-31 R1). EVAL_SESSION_TOKEN is the eval account's forge-token cookie (same
 * convention as scripts/ops/forge_probes.py). No session, a refusal or a malformed body
 * gives null, so the rollback class refuses (fail closed). The token is never printed.
 */
export async function readLiveConfigHash(env, fetchImpl = fetch) {
  const token = env.EVAL_SESSION_TOKEN?.trim()
  if (!token || !env.APP_URL) return null
  try {
    const r = await fetchImpl(`${env.APP_URL.replace(/\/$/, '')}/api/config-status`, { headers: { cookie: `forge-token=${token}` }, signal: AbortSignal.timeout(60_000) })
    if (!r.ok) return null
    const hash = (await r.json())?.config_hash
    return typeof hash === 'string' ? hash : null
  } catch { return null }
}

// ---------------------------------------------------------------- real I/O
function realIo(env) {
  const repo = env.GITHUB_REPOSITORY
  const runUrl = `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID ?? ''}`
  const gh = async (p, init = {}) => {
    const r = await fetch(`${env.GITHUB_API_URL ?? 'https://api.github.com'}${p}`, {
      ...init, headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(init.headers ?? {}) },
    })
    if (!r.ok) throw new Error(`GitHub API ${init.method ?? 'GET'} ${p.split('?')[0]} -> ${r.status}`)
    return r.json()
  }
  const summary = (s) => { if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, s + '\n') }
  return {
    log: (s) => { console.log(s); summary(s) },
    error: (s) => { console.error(s); summary(s) },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    checkRuns: async (sha) => (await gh(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`)).check_runs ?? [],
    mainHead: async () => (await gh(`/repos/${repo}/git/ref/heads/main`)).object?.sha,
    runDeployCheck: async (args) => spawnSync(process.execPath, ['scripts/deploy-check.mjs', ...args], { stdio: 'inherit', env: process.env }).status ?? 2,
    rollbackFacts: async (sha) => {
      let runs = []
      try {
        runs = (await gh(`/repos/${repo}/actions/workflows/${POST_DEPLOY_PATH.split('/').pop()}/runs?branch=main&status=success&head_sha=${sha}&per_page=100`)).workflow_runs ?? []
      } catch (e) { console.error(`deploy-gate: served-history lookup failed: ${e instanceof Error ? e.message : e}`) }
      const configHash = await readLiveConfigHash(env)
      return { sha, repo, runs, onMain: isOnMain(sha), judgedText: readJudgedFromMain(), codeTreeHash: recomputeCodeTreeHash(sha), configHash }
    },
    triggerHook: async (sha) => {
      const hook = env.RENDER_DEPLOY_HOOK
      const u = new URL(hook)
      u.searchParams.set('ref', sha)
      const r = await fetch(u, { method: 'POST', signal: AbortSignal.timeout(60_000) })
      if (!r.ok) throw new Error(`deploy hook answered HTTP ${r.status}`)
    },
    alert: async ({ title, body }) => {
      const text = `${body}\n\nrun: ${runUrl}`
      let sent = false
      try { await gh(`/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify({ title, body: text }) }); sent = true } catch (e) {
        console.error(`deploy-gate: alert issue not created: ${e instanceof Error ? e.message : e}`)
      }
      if (env.DEPLOY_ALERT_TELEGRAM_TOKEN && env.DEPLOY_ALERT_TELEGRAM_CHAT) {
        try {
          const r = await fetch(`https://api.telegram.org/bot${env.DEPLOY_ALERT_TELEGRAM_TOKEN}/sendMessage`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: env.DEPLOY_ALERT_TELEGRAM_CHAT, text: `${title}\n${text}` }), signal: AbortSignal.timeout(20_000),
          })
          if (r.ok) sent = true; else console.error(`deploy-gate: Telegram alert answered HTTP ${r.status}`)
        } catch { console.error('deploy-gate: Telegram alert failed') }
      }
      console.log(`::warning::${title}`)
      return sent
    },
  }
}

// No top-level await: the unit tests load this file through tsx's CommonJS transform.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runGate(process.env, realIo(process.env)).then((code) => { process.exitCode = code }, (e) => {
    console.error(`deploy-gate: failed: ${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 2
  })
}
