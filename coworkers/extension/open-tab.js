/**
 * The person offers the tab they are in: "Let a coworker help on this page". The coworker gets this one tab as it stands,
 * with what the person already filled in, under the same guard. The page is not loaded afresh, so whatever could still
 * carry text out on a line that was open before the guard came is closed first. Where that is not sure, it is refused.
 */
import * as guard from './guard.js'
import { isNever } from './never.js'

const OFFER_MS = 30 * 60_000
const stop = (why) => Object.assign(new Error(why), { notDone: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const offered = async () => (await chrome.storage.session.get('offered')).offered ?? null

/** Pressed in the add-on's own window, by the person alone. `job`: the one they picked there. No other one ever gets the page. */
export async function offer(job) {
  if (typeof job !== 'string' || job === '') throw new Error('no-job')
  const [tab] = (await chrome.tabs.query({ active: true, lastFocusedWindow: true })).concat(await chrome.tabs.query({ active: true })).filter((t) => t.url && !t.url.startsWith(chrome.runtime.getURL('')))
  if (!tab || !/^https?:/.test(tab.url) || isNever(tab.url)) throw new Error('never-here')
  await chrome.storage.session.set({ offered: { tabId: tab.id, job, until: Date.now() + OFFER_MS } })
}

/** Lines that no rule can close, and helpers that could hold one. A page with these is not taken as it stands. */
const HELD = ['RTCPeerConnection', 'WebTransport', 'Worker', 'SharedWorker']
const GROUP = 'forge-lines'

/** Every live thing of one kind in one part of the page, found by Chrome itself: the page cannot hide it. */
async function living(target, contextId, name) {
  const { result, exceptionDetails } = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { contextId, objectGroup: GROUP, expression: `globalThis.${name} ? (/\\{\\s*\\[native code\\]\\s*\\}$/.test(Function.prototype.toString.call(${name})) ? ${name}.prototype : 'changed') : null` })
  if (exceptionDetails || result.value === 'changed') throw stop('page-keeps-a-line-open')
  if (!result.objectId) return null
  return (await chrome.debugger.sendCommand(target, 'Runtime.queryObjects', { prototypeObjectId: result.objectId, objectGroup: GROUP })).objects.objectId
}
async function count(target, objectId, code) {
  if (!objectId) return 0
  const { result, exceptionDetails } = await chrome.debugger.sendCommand(target, 'Runtime.callFunctionOn', { objectId, functionDeclaration: code, returnByValue: true })
  if (exceptionDetails) throw stop('page-keeps-a-line-open')
  return result.value
}
const REAL = 'function () { return this.filter((x) => !Object.hasOwn(x, "constructor")).length }'
const CLOSE = 'function () { let open = 0; for (const s of this) { if (Object.hasOwn(s, "constructor")) continue; s.close(); if (s.readyState < 2) open++ } return open }'

/** The worlds of the page's own scripts, in the page and in its parts from the same site. */
async function worldsOf(tabId) {
  const target = { tabId }, worlds = new Set()
  const hear = (from, method, p) => { if (from.tabId === tabId && !from.sessionId && method === 'Runtime.executionContextCreated' && p.context.auxData?.isDefault) worlds.add(p.context.id) }
  chrome.debugger.onEvent.addListener(hear)
  try {
    await chrome.debugger.attach(target, '1.3')
    await chrome.debugger.sendCommand(target, 'Runtime.enable')
    await wait(100)
    if (worlds.size === 0) throw stop('page-moved')
    for (const id of worlds) for (const name of HELD) if ((await count(target, await living(target, id, name), REAL)) > 0) throw stop('page-keeps-a-line-open')
  } finally {
    chrome.debugger.onEvent.removeListener(hear)
    await chrome.debugger.detach(target).catch(() => {})
  }
  return worlds
}

let taking = Promise.resolve()
/** The offered tab, guarded. It is offered once, to one job: whoever takes it keeps it, and for anybody else it is gone. */
export function takeOffered(job, alone) {
  const mine = taking.then(() => takeNow(job, alone))
  taking = mine.catch(() => {})
  return mine
}
async function takeNow(job, alone) {
  const o = await offered()
  if (o && o.until > Date.now() && (!job || o.job !== job)) throw stop('page-is-for-another-job')
  const tab = o && o.until > Date.now() ? await chrome.tabs.get(o.tabId).catch(() => null) : null
  if (!tab?.url || isNever(tab.url)) throw stop('no-page-offered')
  if (guard.status(tab.id)) throw stop('site-busy-with-another-job')
  alone(tab.url)
  const worlds = await worldsOf(tab.id)
  await guard.take(tab.id, true)
  try {
    const target = { tabId: tab.id }
    // The rules are in place now: what is closed here cannot be opened again.
    for (const id of worlds) if ((await count(target, await living(target, id, 'WebSocket').catch(() => { throw stop('page-keeps-a-line-open') }), CLOSE)) > 0) throw stop('page-keeps-a-line-open')
    await chrome.debugger.sendCommand(target, 'Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {})
    // Parts that run elsewhere cannot be asked this way. They are loaded afresh, now under the guard.
    await wait(300)
    const far = (await guard.framesOf(tab.id)).filter((f) => f.at.sessionId)
    for (const f of far) await chrome.debugger.sendCommand(f.at, 'Runtime.evaluate', { expression: 'location.reload()' }).catch(() => { throw stop('page-keeps-a-line-open') })
    if (far.length > 0) await wait(1_000)
  } catch (e) {
    await guard.giveBack(tab.id).catch(() => {})
    throw e
  }
  await chrome.storage.session.remove('offered')
  return tab.id
}

/** The tab stays the person's. What a coworker typed and nobody agreed to is gone before the guard goes. */
export async function leave(tabId) {
  const t = guard.status(tabId)
  if (!t) return
  if (t.state === 'sealed') await guard.discard(tabId, true)
  if (guard.status(tabId)?.state === 'free') await guard.giveBack(tabId)
  else await guard.close(tabId)
}
