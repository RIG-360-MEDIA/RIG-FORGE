// Starts the guard inside a coworker's own browser. Only the browser program can reach this, through Chromium's own pipe:
// nothing on a page can. The rules here hold for the whole browser, also for a tab nobody opened on purpose.
import { closeWindowsAfter } from './guard.js'
import { DOERS } from './doers.js'
import { ownRules } from './rules.js'
import { forget, holdFor } from './site.js'
import * as wheel from './wheel.js'

const LONGEST_MS = 75_000
closeWindowsAfter(1_000)
holdFor(2 * 60 * 60_000)
const started = Promise.all([
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ownRules().map((r) => r.id), addRules: ownRules() }),
  chrome.privacy.network.networkPredictionEnabled.set({ value: false }),
  chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: 'disable_non_proxied_udp' }),
])

/** Same answers as over the link: done, surely not done, or not sure. */
async function perform(what, args, hasEffect, job) {
  await started
  const doer = Object.hasOwn(DOERS, what) ? DOERS[what] : null
  if (!doer) return { status: 'failed', result: { why: 'not-known-here' } }
  try {
    const late = new Promise((_, no) => setTimeout(() => no(new Error('took-too-long')), LONGEST_MS))
    return { status: 'done', result: (await Promise.race([doer(args), late])) ?? null }
  } catch (e) {
    // A page that no longer answers would hold up every later command of this job.
    if (e.message === 'took-too-long') await forget(job)
    return { status: e.notDone || !hasEffect ? 'failed' : 'unsure', result: { why: String(e.message).slice(0, 100) } }
  }
}
/** The live picture and the person's hands. Not a coworker's command: it never stands in line behind one. */
async function hands(what, args) {
  await started
  const doer = { picture: wheel.picture, input: wheel.input, take: wheel.take, give: wheel.give, state: wheel.state }[what]
  try { return { ok: true, result: await doer(args) } } catch (e) { return { ok: false, why: String(e.message).slice(0, 100) } }
}
globalThis.forgeOwn = { perform, hands, ready: () => started.then(() => true) }
