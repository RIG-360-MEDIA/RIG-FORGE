// Moves the branch live forward to a commit of main whose CI is green.
// Used by .github/workflows/release.yml only. Never forces.
import { execFileSync } from 'node:child_process'
import { mayGoLive } from './decide.mjs'
import { HOLD, commitOf, contains, fetchAll, git, isHeld, liveNow, report, stamp } from './lib.mjs'

/** Newest push run of CI on main that is green, or whether one commit's run is. */
function greenRuns() {
  const out = execFileSync('gh', ['run', 'list', '--workflow', 'CI', '--branch', 'main', '--event', 'push', '--limit', '30', '--json', 'headSha,conclusion'], { encoding: 'utf8' })
  return JSON.parse(out).filter((r) => r.conclusion === 'success').map((r) => r.headSha)
}

fetchAll()
const main = commitOf('refs/remotes/origin/main')
const green = greenRuns()
const tested = process.env.TESTED?.trim()
const target = tested || green.find((sha) => contains(main, sha)) || ''
const live = liveNow()
const lift = process.env.LIFT === 'true'
const verdict = mayGoLive({
  target, live, lift,
  onMain: target !== '' && contains(main, target),
  green: green.includes(target),
  held: isHeld(),
  liveInTarget: live !== '' && target !== '' && contains(target, live),
})
if (!verdict.go) {
  report('', verdict.why)
  process.exit(0)
}
const tag = stamp()
git('tag', tag, target)
git('push', 'origin', `${target}:refs/heads/live`, `refs/tags/${tag}`)
if (isHeld()) git('push', 'origin', `:refs/tags/${HOLD}`)
report(target, `Live is now ${target.slice(0, 8)} (${tag}).`)
