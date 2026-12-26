// The rules, without git or network, so they can be tested.

/**
 * May this commit go live? { go: true } or { go: false, why }.
 * f: { target, live, onMain, green, held, lift, liveInTarget }
 */
export function mayGoLive(f) {
  if (!f.target) return { go: false, why: 'There is no green commit on main to release.' }
  if (!f.onMain) return { go: false, why: 'This commit is not on main.' }
  if (!f.green) return { go: false, why: 'Not every check of this commit is green, so it does not go live.' }
  if (f.held && !f.lift) return { go: false, why: 'Held after a way back. Start Release by hand and tick "lift the hold".' }
  if (f.live && f.live === f.target) return { go: false, why: 'This version is live already.' }
  if (f.live && !f.liveInTarget) return { go: false, why: 'The live version is newer than this commit, so live is not moved back by a release.' }
  return { go: true }
}

/** Where a way back leads: the asked commit if it was live once, else the newest release that is not live now and older than it. */
export function wayBackTo({ live, releases, asked, olderThanLive }) {
  if (!live) return { sha: '', why: 'There is no live version yet.' }
  if (asked) {
    const hit = releases.find((r) => r.sha.startsWith(asked) && asked.length >= 7)
    return hit ? { sha: hit.sha } : { sha: '', why: 'That commit was never live. Choose one that was.' }
  }
  const at = releases.find((r) => r.sha !== live && olderThanLive(r.sha))
  return at ? { sha: at.sha } : { sha: '', why: 'No earlier released version is known.' }
}
