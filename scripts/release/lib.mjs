// Shared by move-live.mjs and way-back.mjs. Each release leaves a tag
// release-<UTC time>, so "the version before" is known without guessing.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

export const HOLD = 'release-hold'
export const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const quiet = (...a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' } }

export const fetchAll = () => git('fetch', '--force', '--tags', 'origin', '+refs/heads/*:refs/remotes/origin/*')
export const commitOf = (ref) => quiet('rev-parse', '--verify', `${ref}^{commit}`)
export const liveNow = () => commitOf('refs/remotes/origin/live')
export const isHeld = () => commitOf(`refs/tags/${HOLD}`) !== ''
export const contains = (newer, older) => { try { execFileSync('git', ['merge-base', '--is-ancestor', older, newer], { stdio: 'ignore' }); return true } catch { return false } }
/** Release tags, newest first: [{ tag, sha }]. */
export const releases = () => git('for-each-ref', '--sort=-refname', '--format=%(refname:short)', 'refs/tags/release-2*')
  .split('\n').filter(Boolean).map((tag) => ({ tag, sha: commitOf(`refs/tags/${tag}`) }))
export const stamp = (d = new Date()) => `release-${d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}`

export function report(sha, line) {
  console.log(line)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
}
