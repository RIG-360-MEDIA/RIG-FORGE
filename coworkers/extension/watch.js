/**
 * Learning by watching. The person starts it in this add-on's own window, for the one tab in front of them, and ends it
 * there. It notes which things they pressed and which boxes they filled. What they typed is never read. No step leaves
 * this computer until they press Finish. It stops by itself after half an hour, or when the tab is closed.
 * When they want, they also say why. Only that sound goes to Forge at once, to become text; it is kept nowhere.
 */
import { hearWhy, sendShown } from './link.js'
import { isNever } from './never.js'

const LONGEST_MS = 30 * 60_000
const MAX_STEPS = 300

const now = async () => (await chrome.storage.session.get('watch')).watch ?? null
let turn = Promise.resolve()
/** One change at a time, or two quick presses could overwrite each other. */
const change = (fn) => (turn = turn.catch(() => {}).then(async () => { const w = await now(); const next = w && fn(w); if (next) await chrome.storage.session.set({ watch: next }) }))

/** Runs inside the page, apart from its own scripts. Only real presses by the person count. */
function listen() {
  if (globalThis.forgeWatching) { globalThis.forgeWatching = true; return }
  globalThis.forgeWatching = true
  const tell = (how, e) => { if (globalThis.forgeWatching !== true) return; const what = nameOf(e); if (what) chrome.runtime.sendMessage({ watch: { how, what, where: document.title.slice(0, 200) } }).catch(() => {}) }
  const secret = (e) => e.type === 'password' || /one-time-code|password|^cc-|\bcc-/.test(e.autocomplete ?? '') || /\b(otp|cvv|cvc|m?pin(?!\s*code)|pass\s?code|pass\s?word|card (no|number)|aadhaar)\b/i.test(`${e.name} ${e.id} ${e.placeholder ?? ''} ${nameOf(e)}`)
  const clean = (t) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
  function nameOf(e) {
    const label = e.labels?.[0]?.cloneNode(true)
    label?.querySelectorAll('input,select,textarea,button,option').forEach((x) => x.remove())
    const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.innerText).join(' ')
    const own = clean(by) || clean(e.getAttribute('aria-label')) || clean(label?.textContent) || clean(e.placeholder)
    if (own) return own
    // The words inside a box are what someone typed: never used as its name.
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable) return ['submit', 'button', 'reset'].includes(e.type) ? clean(e.value) : clean(e.title) || clean(e.name) || 'a box'
    return clean(e.innerText) || clean(e.title) || clean(e.querySelector('img[alt]')?.alt)
  }
  document.addEventListener('click', (ev) => {
    if (!ev.isTrusted) return
    const from = ev.composedPath()[0]
    const e = from instanceof Element ? from.closest('button,a[href],summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],input[type=submit],input[type=button],input[type=reset],input[type=image]') : null
    if (e) tell('press', e)
  }, true)
  document.addEventListener('change', (ev) => {
    const e = ev.composedPath()[0]
    if (!ev.isTrusted || !(e instanceof Element) || secret(e)) return
    if (e.type === 'checkbox') tell(e.checked ? 'tick' : 'untick', e)
    else if (e.type === 'radio' || e.tagName === 'SELECT') tell('choose', e)
    else tell('fill', e)
  }, true)
  const written = new WeakSet()
  document.addEventListener('input', (ev) => {
    const e = ev.composedPath()[0]
    if (ev.isTrusted && e instanceof HTMLElement && e.isContentEditable && !written.has(e)) { written.add(e); tell('fill', e) }
  }, true)
}

const inject = (tabId) => chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func: listen }).catch(() => {})
/** The address without what comes after "?": that part often holds names and numbers of one job. */
const placeOf = (url) => { const u = new URL(url); return u.host + u.pathname.replace(/[^/]*\d[^/]*/g, '…') }
const mark = (tabId, on) => chrome.action.setBadgeText({ text: on ? 'REC' : '' }).then(() => chrome.action.setBadgeBackgroundColor({ color: '#b3261e' })).catch(() => {})
const add = (step) => change((w) => (w.steps.length >= MAX_STEPS ? null : { ...w, steps: [...w.steps, { ...step, at: Date.now() }] }))

// ---- saying why ----
const VOICE = 'voice.html'
const WAIT_FOR_WORDS_MS = 15_000
const LONGEST_SOUND = 900_000
/** Phrases that are still becoming text. */
const hearing = new Set()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** The reason stands before everything done since the person began to say it. */
const placed = (steps, one) => { const i = steps.findIndex((s, n) => n > 0 && s.at >= one.at); return i < 0 ? [...steps, one] : [...steps.slice(0, i), one, ...steps.slice(i)] }
async function heard({ began, sound }) {
  if (typeof sound !== 'string' || sound.length > LONGEST_SOUND || !Number.isFinite(began)) return
  const text = (await hearWhy(sound))?.text
  if (typeof text === 'string' && text !== '') await change((w) => (w.steps.length >= MAX_STEPS ? null : { ...w, steps: placed(w.steps, { how: 'said', what: text.slice(0, 1_000), where: '', at: began }) }))
}
const ears = async () => { if (!(await chrome.offscreen.hasDocument())) await chrome.offscreen.createDocument({ url: VOICE, reasons: ['USER_MEDIA'], justification: 'You say why while you show how you do something.' }) }
async function hush() {
  if (!(await chrome.offscreen.hasDocument())) return
  // The last phrase first, then the ear is gone.
  await Promise.race([chrome.runtime.sendMessage({ voice: 'stop' }).catch(() => {}), wait(3_000)])
  await chrome.offscreen.closeDocument().catch(() => {})
}

export async function watching() {
  const w = await now()
  return w ? { place: w.place, steps: w.steps.length, voice: await chrome.offscreen.hasDocument() } : null
}
export async function begin(why = false) {
  const [tab] = (await chrome.tabs.query({ active: true, lastFocusedWindow: true })).concat(await chrome.tabs.query({ active: true })).filter((t) => t.url && !t.url.startsWith(chrome.runtime.getURL('')))
  if (!tab || isNever(tab.url)) throw new Error('never-here')
  await chrome.storage.session.set({ watch: { tabId: tab.id, place: new URL(tab.url).host, since: Date.now(), steps: [{ how: 'open', what: '', where: placeOf(tab.url), at: Date.now() }] } })
  await chrome.alarms.create('forge-watch', { delayInMinutes: LONGEST_MS / 60_000 })
  await inject(tab.id)
  await mark(tab.id, true)
  // Without a microphone it watches all the same.
  if (why) await ears().catch(() => {})
}
/** Kept here until Forge has it, so a lost connection loses nothing. */
export async function end(keep) {
  await hush()
  if (keep) await Promise.race([Promise.all(hearing), wait(WAIT_FOR_WORDS_MS)])
  await turn.catch(() => {})
  const w = await now()
  if (w && keep) {
    if (w.steps.length < 2) { await clear(); throw new Error('nothing-shown') }
    if (!(await sendShown({ place: w.place, steps: w.steps.map(({ how, what, where }) => ({ how, what, where })) }))?.kept) throw new Error('full')
  }
  await clear()
}
async function clear() {
  const w = await now()
  await chrome.storage.session.remove('watch')
  await chrome.alarms.clear('forge-watch')
  if (w) {
    await mark(w.tabId, false)
    // Stops listening on the open page.
    await chrome.scripting.executeScript({ target: { tabId: w.tabId }, func: () => { globalThis.forgeWatching = 'ended' } }).catch(() => {})
  }
}

chrome.runtime.onMessage.addListener((m, from) => {
  if (from.id !== chrome.runtime.id || !m.watch || !from.tab) return
  const { how, what, where } = m.watch
  void change((w) => (w.tabId !== from.tab.id || isNever(from.url ?? '') || w.steps.length >= MAX_STEPS ? null : { ...w, steps: [...w.steps, { how: String(how), what: String(what).slice(0, 300), where: String(where).slice(0, 300), at: Date.now() }] }))
})
// Only the add-on's own ear may say what was said.
chrome.runtime.onMessage.addListener((m, from) => {
  if (from.id !== chrome.runtime.id || from.tab || from.url !== chrome.runtime.getURL(VOICE)) return
  if (m.noVoice) void hush()
  if (!m.said) return
  const one = heard(m.said).catch(() => {})
  hearing.add(one)
  void one.finally(() => hearing.delete(one))
})
// As soon as the new page is there, so a quick press on it is not missed.
chrome.webNavigation.onCommitted.addListener(async ({ tabId, frameId, url }) => {
  const w = await now()
  if (!w || frameId !== 0 || w.tabId !== tabId || isNever(url)) return
  await Promise.all([add({ how: 'open', what: '', where: placeOf(url) }), inject(tabId)])
})
/** Watching ends, but what was noted waits here for Finish or Throw away. Closing the browser throws it away. */
async function rest() {
  const w = await now()
  if (!w) return
  await mark(w.tabId, false)
  await hush()
  await change((x) => ({ ...x, tabId: -1 }))
}
chrome.tabs.onRemoved.addListener(async (tabId) => { if ((await now())?.tabId === tabId) await rest() })
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === 'forge-watch') void rest() })
