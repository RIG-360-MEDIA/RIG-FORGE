/**
 * The live picture and the person's own mouse and keys, for the coworker's own browser. Only the browser program can call
 * this. A picture is made when someone asks for one and kept nowhere here.
 */
import { forHands } from './guard.js'
import { giveWheel, handsOf, takeWheel } from './site.js'

const { send, stateOf } = forHands
const stop = (why) => Object.assign(new Error(why), { notDone: true })
const BUTTONS = ['left', 'middle', 'right', 'none']
const num = (v, most) => { const n = Number(v); if (!Number.isFinite(n) || n < -most || n > most) throw stop('bad-input'); return n }

/** The newest window of this job: while the person has the wheel, a sign-in may open one of its own. */
async function front(tab) {
  const t = stateOf(tab)
  for (const kid of [...(t?.kids ?? [])].reverse()) {
    try { await chrome.tabs.get(kid) } catch { continue }
    if (!t.kidsOpen?.has(kid)) {
      await chrome.debugger.attach({ tabId: kid }, '1.3').catch(() => {})
      await send(kid, 'Page.enable').catch(() => {})
      t.kidsOpen = (t.kidsOpen ?? new Set()).add(kid)
    }
    return kid
  }
  return tab
}

/** One small picture of the page as it is now. */
export async function picture({ job }) {
  const h = await handsOf({ job })
  if (h.tab === null || h.state === 'locked') return { open: false }
  const tab = await front(h.tab)
  const { data } = await send(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 45, optimizeForSpeed: true })
  const { title = '', url = '' } = await chrome.tabs.get(tab)
  return { open: true, picture: data, title: title.slice(0, 200), address: url.slice(0, 2000), hands: h.byHand || h.state === 'hands' ? 'person' : 'coworker', asks: stateOf(h.tab)?.asks ?? null }
}

/** Mouse, keys and text from the person. Only while they have the wheel: never mixed with what the coworker does. */
export async function input({ job, events }) {
  const h = await handsOf({ job })
  if (h.tab === null || h.state !== 'hands') throw stop('not-your-turn')
  const tab = await front(h.tab)
  for (const e of events) {
    if (e.kind === 'mouse') {
      const type = { move: 'mouseMoved', down: 'mousePressed', up: 'mouseReleased', wheel: 'mouseWheel' }[e.type]
      if (!type || !BUTTONS.includes(e.button ?? 'none')) throw stop('bad-input')
      await send(tab, 'Input.dispatchMouseEvent', {
        type, x: num(e.x, 10_000), y: num(e.y, 10_000), button: e.button ?? 'none', clickCount: num(e.clicks ?? 0, 3), modifiers: num(e.modifiers ?? 0, 15),
        ...(type === 'mouseWheel' ? { deltaX: num(e.dx ?? 0, 5_000), deltaY: num(e.dy ?? 0, 5_000) } : {}),
      })
    } else if (e.kind === 'key') {
      if (!['down', 'up'].includes(e.type)) throw stop('bad-input')
      const text = e.type === 'down' && typeof e.text === 'string' ? e.text.slice(0, 4) : undefined
      await send(tab, 'Input.dispatchKeyEvent', { type: e.type === 'up' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', key: String(e.key).slice(0, 40), code: String(e.code ?? '').slice(0, 40), windowsVirtualKeyCode: num(e.number ?? 0, 255), modifiers: num(e.modifiers ?? 0, 15), ...(text ? { text } : {}) })
    } else if (e.kind === 'text') await send(tab, 'Input.insertText', { text: String(e.text).slice(0, 20_000) })
    else if (e.kind === 'answer') { const t = stateOf(h.tab); if (t.asks) { t.asks = null; await send(t.asksAt, 'Page.handleJavaScriptDialog', { accept: e.yes === true, promptText: typeof e.text === 'string' ? e.text.slice(0, 2_000) : undefined }) } }
    else throw stop('bad-input')
  }
  return { ok: true }
}

export async function state({ job }) {
  const h = await handsOf({ job })
  return h.tab === null || h.state === 'locked' ? { open: false } : { open: true, hands: h.byHand || h.state === 'hands' ? 'person' : 'coworker', address: h.address ?? '' }
}

export async function take(args) {
  return takeWheel(args)
}

/** The coworker may go on. Windows the person's sign-in opened are closed: the coworker works in one. */
export async function give({ job }) {
  const h = await handsOf({ job })
  if (h.tab === null) throw stop('no-page-open')
  const t = stateOf(h.tab)
  for (const kid of t?.kids ?? []) await chrome.tabs.remove(kid).catch(() => {})
  if (t) { t.kids = []; t.kidsOpen = undefined }
  await giveWheel({ job })
  const { url = '' } = await chrome.tabs.get(h.tab)
  return { address: url }
}
