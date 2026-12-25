// Moves the branch live back to an earlier released version and holds newer ones.
// Used by .github/workflows/way-back.yml only.
import { wayBackTo } from './decide.mjs'
import { HOLD, contains, fetchAll, git, liveNow, releases, report } from './lib.mjs'

fetchAll()
const live = liveNow()
const to = wayBackTo({ live, releases: releases(), asked: process.env.TO?.trim() ?? '', olderThanLive: (sha) => contains(live, sha) })
if (!to.sha) {
  report('', to.why)
  process.exit(1)
}
git('tag', '--force', HOLD, live)
git('push', '--force', 'origin', `refs/tags/${HOLD}`)
// Only this branch is ever moved back, and only if nobody moved it meanwhile.
git('push', `--force-with-lease=refs/heads/live:${live}`, 'origin', `${to.sha}:refs/heads/live`)
report(to.sha, `Live went back from ${live.slice(0, 8)} to ${to.sha.slice(0, 8)}. Newer versions are held until the hold is lifted.`)
