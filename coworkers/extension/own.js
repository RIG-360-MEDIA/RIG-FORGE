// Starts the guard inside a coworker's own browser. Only the browser program can reach this, through Chromium's own pipe:
// nothing on a page can. The rules here hold for the whole browser, also for a tab nobody opened on purpose.
import { behindFilter, closeWindowsAfter } from './guard.js'
import { DOERS } from './doers.js'
import { ownRules } from './rules.js'
import { forget, holdFor } from './site.js'
import * as wheel from './wheel.js'

const LONGEST_MS = 75_000
closeWindowsAfter(1_000)
behindFilter()
holdFor(2 * 60 * 60_000)
const started = Promise.all([
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ownRules().map((r) => r.id), addRules: ownRules() }),
  chrome.privacy.network.networkPredictionEnabled.set({ value: false }),
  chrome.privacy.network.webRTCIPHandlingPolicy.set({ value: 'disable_non_proxied_udp' }),
])

/** job -> the coworker's step under way, and job -> how far the person's wish to take over has come. */
const running = new Map()
/** job -> ends its step under way, and the jobs that are over. A job that is taken up again is not. */
const cut = new Map()
const over = new Set()
const passing = new Map()
const LONGEST_WAIT_MS = 30_000
const ANSWER_MS = 2 * 60_000
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * The person wants the wheel. From this moment no new step of the coworker begins. One that is under way may end first, for
 * at most half a minute, so nothing is left half done; meanwhile the page can say what it waits for.
 */
async function take(args) {
  const { job } = args
  const mine = { state: 'waiting', since: Date.now() }
  passing.set(job, mine)
  const pass = (async () => {
    await Promise.race([running.get(job) ?? null, wait(LONGEST_WAIT_MS)])
    if (passing.get(job) !== mine) return { waiting: false }
    try { await wheel.take(args); passing.delete(job); return { waiting: false } } catch (e) {
      // Typed text needs the person's word first. The coworker stays out until then.
      if (e.message === 'typed-text-waiting') mine.state = 'typed-text-waiting'; else passing.delete(job)
      throw e
    }
  })()
  pass.catch(() => {})
  return Promise.race([pass, wait(1_500).then(() => ({ waiting: true }))])
}
const passingOf = (job) => {
  const p = passing.get(job)
  // Nobody answered, and the window was perhaps closed: the coworker is not kept out for ever.
  if (p?.state === 'typed-text-waiting' && Date.now() - p.since > ANSWER_MS) { passing.delete(job); return null }
  return p?.state ?? null
}
const give = (args) => { passing.delete(args.job); return wheel.give(args) }
const told = (doer) => async (args) => ({ ...(await doer(args)), passing: passingOf(args.job) })

/** The job is over: its page closes now, whatever it was doing. */
async function close({ job }) {
  over.add(job)
  passing.delete(job)
  cut.get(job)?.(new Error('job-ended'))
  await forget(job)
  return { closed: true }
}

async function perform(what, args, hasEffect, job) {
  await started
  over.delete(job)
  if (passingOf(job)) return { status: 'failed', result: { why: 'person-is-using-it' } }
  const work = step(what, args, hasEffect, job)
  running.set(job, work)
  try { return await work } finally { if (running.get(job) === work) running.delete(job) }
}

/** Same answers as over the link: done, surely not done, or not sure. */
async function step(what, args, hasEffect, job) {
  const doer = Object.hasOwn(DOERS, what) ? DOERS[what] : null
  if (!doer) return { status: 'failed', result: { why: 'not-known-here' } }
  try {
    const late = new Promise((_, no) => setTimeout(() => no(new Error('took-too-long')), LONGEST_MS))
    const ended = new Promise((_, no) => { cut.set(job, no) })
    const work = Promise.resolve(doer(args))
    // A page that was still on its way when the job ended closes too.
    work.catch(() => {}).then(() => (over.has(job) ? forget(job) : null))
    return { status: 'done', result: (await Promise.race([work, late, ended])) ?? null }
  } catch (e) {
    // A page that no longer answers would hold up every later command of this job.
    if (e.message === 'took-too-long') await forget(job)
    return { status: e.notDone || !hasEffect ? 'failed' : 'unsure', result: { why: String(e.message).slice(0, 100) } }
  }
}
/** The live picture and the person's hands. Not a coworker's command: it never stands in line behind one. */
async function hands(what, args) {
  await started
  const doer = { picture: told(wheel.picture), input: wheel.input, take, give, close, state: told(wheel.state) }[what]
  try { return { ok: true, result: await doer(args) } } catch (e) { return { ok: false, why: String(e.message).slice(0, 100) } }
}
globalThis.forgeOwn = { perform, hands, ready: () => started.then(() => true) }
