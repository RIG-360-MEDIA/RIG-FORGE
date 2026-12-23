// Starts the guard inside a coworker's own browser. Only the browser program can reach this, through Chromium's own pipe:
// nothing on a page can. The rules here hold for the whole browser, also for a tab nobody opened on purpose.
import './guard.js'
import { DOERS } from './doers.js'
import { ownRules } from './rules.js'

const LONGEST_MS = 80_000
const started = Promise.all([
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ownRules().map((r) => r.id), addRules: ownRules() }),
  chrome.privacy.network.networkPredictionEnabled.set({ value: false }),
  chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: 'disable_non_proxied_udp' }),
])

/** Same answers as over the link: done, surely not done, or not sure. */
async function perform(what, args, hasEffect) {
  await started
  const doer = Object.hasOwn(DOERS, what) ? DOERS[what] : null
  if (!doer) return { status: 'failed', result: { why: 'not-known-here' } }
  try {
    const late = new Promise((_, no) => setTimeout(() => no(new Error('took-too-long')), LONGEST_MS))
    return { status: 'done', result: (await Promise.race([doer(args), late])) ?? null }
  } catch (e) {
    return { status: e.notDone || !hasEffect ? 'failed' : 'unsure', result: { why: String(e.message).slice(0, 100) } }
  }
}
globalThis.forgeOwn = { perform, ready: () => started.then(() => true) }
