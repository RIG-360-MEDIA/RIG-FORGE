/**
 * The live picture and the person's own mouse and keys, for the coworker's own browser. Only the browser program can call
 * this. A picture is made when someone asks for one and kept nowhere here.
 */
import { cornerOf, forHands, framesOf, lookIn } from './guard.js'
import { secretBoxes } from './page-code.js'
import { giveWheel, handsOf, takeWheel } from './site.js'

const { send, adopt, stateOf } = forHands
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
      await ready(kid)
      t.kidsOpen = (t.kidsOpen ?? new Set()).add(kid)
    }
    return kid
  }
  return tab
}

/** While the person drives: a page that wants a file asks them, and a file the site gives in a window of its own is kept. */
async function ready(tab) {
  await send(tab, 'Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {})
  await send(tab, 'Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response', resourceType: 'Document' }] }).catch(() => {})
}
const ownerOf = (tab) => stateOf(tab) ?? [...owners].map(stateOf).find((t) => t?.kids?.includes(tab))
/** Tabs whose person has the wheel. */
const owners = new Set()
chrome.debugger.onEvent.addListener((from, method, p) => {
  if (method !== 'Page.fileChooserOpened' || p.backendNodeId === undefined) return
  const t = ownerOf(from.tabId)
  if (t?.state === 'hands') t.wants = { at: { tabId: from.tabId, ...(from.sessionId ? { sessionId: from.sessionId } : {}) }, node: p.backendNodeId, many: p.mode === 'selectMultiple', parts: [], files: [] }
})
chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId }) => {
  if (owners.has(sourceTabId) && stateOf(sourceTabId)?.state === 'hands') setTimeout(() => void front(sourceTabId).catch(() => {}), 0)
})

/** Windows whose answer passed us: a file among these was taken. */
const answered = new Set()
chrome.debugger.onEvent.addListener((from, method, p) => { if (method === 'Fetch.requestPaused' && p.responseStatusCode !== undefined) answered.add(from.tabId) })
chrome.tabs.onRemoved.addListener((tab) => setTimeout(() => answered.delete(tab), 1_000))
/** A file in a window of its own may come before we can take it. Then it is asked for once more, in a window that is ready for it. */
chrome.webNavigation.onErrorOccurred.addListener(({ tabId, frameId, url }) => {
  const owner = [...owners].find((o) => stateOf(o)?.state === 'hands' && stateOf(o).kids?.includes(tabId))
  if (owner === undefined || frameId !== 0 || !/^https?:/.test(url) || answered.has(tabId)) return
  answered.add(tabId)
  void askAgain(owner, url).catch(() => {})
})
async function askAgain(owner, url) {
  const { id } = await chrome.tabs.create({ url: 'about:blank', active: false })
  let page = false
  try {
    await adopt(stateOf(owner), id)
    await front(owner)
    page = !(await send(id, 'Page.navigate', { url })).errorText
  } finally {
    // The file is taken, or it cannot be had: nobody needs this window.
    if (!page) await chrome.tabs.remove(id)
  }
}

const MOST_FILE = 20 * 1024 * 1024
/** One part of a file from the person's own computer, for the box they pressed. The last part of the last file puts all in. */
async function fromPerson(t, e) {
  const w = t.wants
  if (!w) throw stop('no-box-waits-for-a-file')
  if (e.cancel === true) { t.wants = null; return }
  if (e.part === 0) w.parts = []
  if (w.parts.length !== e.part || typeof e.data !== 'string') throw stop('file-parts-lost')
  w.parts.push(e.data)
  if ([...w.files.flatMap((f) => f.parts), ...w.parts].reduce((n, p) => n + p.length * 0.75, 0) > MOST_FILE) { t.wants = null; throw stop('file-too-big') }
  if (e.part + 1 < e.parts) return
  w.files.push({ name: String(e.name).slice(0, 200), type: String(e.type ?? '').slice(0, 100), parts: w.parts })
  w.parts = []
  if (e.more === true && w.many) return
  t.wants = null
  const { object } = await send(w.at, 'DOM.resolveNode', { backendNodeId: w.node }).catch(() => { throw stop('page-moved') })
  await send(w.at, 'Runtime.callFunctionOn', {
    objectId: object.objectId, arguments: [{ value: w.files }],
    functionDeclaration: `function (files) { const d = new DataTransfer(); for (const f of files) d.items.add(new File(f.parts.map((p) => Uint8Array.from(atob(p), (c) => c.charCodeAt(0))), f.name, { type: f.type }));
      this.files = d.files; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })) }`,
  })
}

/**
 * Chromium itself says when a watched page looks different, and goes on after our nod: taken over from UI-TARS-desktop
 * (apps/ui-tars/src/renderer/src/pages/remote/cast/canvas.tsx, 3ac2cb8, Page.startScreencast). There the page of the person
 * talks to Chromium itself. Here it never does: these pictures go only to the person who drives, and for everybody else
 * they only say that a new one is due, which is then taken with its secrets covered.
 */
const casts = new Map()
const NOD_MS = 90
const UNWATCHED_MS = 12_000
const AGAIN_MS = 200
const rest = (ms) => new Promise((r) => { setTimeout(r, ms) })
chrome.debugger.onEvent.addListener((from, method, p) => {
  if (method !== 'Page.screencastFrame' || from.sessionId) return
  const c = casts.get(from.tabId)
  setTimeout(() => void send(from.tabId, 'Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => {}), NOD_MS)
  // Taking a picture makes Chromium draw the page once more: the same again is no change.
  if (!c || p.data === c.data) return
  c.no += 1
  c.data = p.data
  for (const w of c.wake.splice(0)) w()
})
chrome.tabs.onRemoved.addListener((tab) => casts.delete(tab))
async function castOf(tab) {
  const had = casts.get(tab)
  if (had) { had.asked = Date.now(); return had }
  const c = { no: 0, data: null, asked: Date.now(), wake: [] }
  casts.set(tab, c)
  await send(tab, 'Page.startScreencast', { format: 'jpeg', quality: 45, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }).catch(() => casts.delete(tab))
  return c
}
// Nobody looks any more: it costs nothing then.
setInterval(() => {
  for (const [tab, c] of casts) if (Date.now() - c.asked > UNWATCHED_MS) { casts.delete(tab); void send(tab, 'Page.stopScreencast').catch(() => {}) }
}, 3_000)

async function aboutOf(job) {
  const h = await handsOf({ job })
  if (h.tab === null || h.state === 'locked') return { about: { open: false } }
  const tab = await front(h.tab)
  const person = h.byHand || h.state === 'hands'
  const asks = stateOf(h.tab)?.asks ?? null
  const { title = '', url = '' } = await chrome.tabs.get(tab)
  return { tab, person, about: { open: true, title: title.slice(0, 200), address: url.slice(0, 2000), hands: person ? 'person' : 'coworker', asks, ...(person ? filesOf(stateOf(h.tab)) : {}) } }
}

/**
 * One small picture of the page as it is now. With the mark of the last one it waits, at most `wait`, until something is
 * different, and says `same` when nothing was.
 */
export async function picture({ job, after = null, wait = 0 }) {
  const end = Date.now() + Math.min(10_000, wait)
  for (;;) {
    const { tab, person, about } = await aboutOf(job)
    if (tab === undefined) return about
    const cast = wait > 0 ? await castOf(tab) : null
    const mark = cast && JSON.stringify([tab, cast.no, about])
    if (mark !== null && mark === after) {
      if (Date.now() >= end) return { ...about, mark, same: true }
      await Promise.race([new Promise((r) => { cast.wake.push(r) }), rest(Math.min(AGAIN_MS, Math.max(1, end - Date.now())))])
      continue
    }
    // Seen by Chromium the moment it was drawn, and only the person who drives gets it: nothing has to be covered.
    const drawn = person && cast?.data && !about.asks ? cast.data : null
    return { ...(drawn ? { ...about, picture: drawn } : await taken(tab, person, about)), ...(mark === null ? {} : { mark }) }
  }
}
async function taken(tab, person, about) {
  // A page with an open box stands still and cannot be drawn: the box itself is shown instead.
  if (about.asks) return about
  const shot = async () => (await send(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 45, optimizeForSpeed: true })).data
  if (person) return { ...about, picture: await shot() }
  // Where a secret stands before and after the picture is taken, so one that moves is covered too.
  const before = await secretPlaces(tab)
  const data = await shot()
  const places = [...before, ...(await secretPlaces(tab))]
  return { ...about, picture: places.length > 0 ? await cover(data, places) : data }
}

/** What the page of the person says about files: one is wanted, and what the site gave so far. The bytes stay here. */
const filesOf = (t) => ({ ...(t?.wants ? { wantsFile: { many: t.wants.many } } : {}), ...(t?.files?.length > 0 ? { got: t.files.map((f) => ({ name: f.name, kept: !f.why })).slice(-20) } : {}) })

/** The page for the coworker itself, secrets covered as in the live picture. Never while the person has the wheel. */
export async function shotOf(tab) {
  const before = await secretPlaces(tab)
  const { data } = await send(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 70 })
  const places = [...before, ...(await secretPlaces(tab))]
  return places.length > 0 ? cover(data, places, 0.7) : data
}

/** Every filled secret field in the window, frames too. When a part cannot be asked, it is covered whole. */
async function secretPlaces(tab) {
  const out = []
  for (const f of await framesOf(tab)) {
    let corner = { x: 0, y: 0 }
    try { corner = await cornerOf(tab, f) } catch { continue /* a frame that is not on the page */ }
    const found = await lookIn(tab, f, `(${secretBoxes.toString()})()`).catch(() => [{ x: 0, y: 0, width: 5_000, height: 5_000 }])
    out.push(...found.map((r) => ({ ...r, x: r.x + corner.x, y: r.y + corner.y })))
  }
  return out
}

async function cover(data, places, quality = 0.45) {
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }))
  const canvas = new OffscreenCanvas(picture.width, picture.height)
  const draw = canvas.getContext('2d')
  draw.drawImage(picture, 0, 0)
  draw.fillStyle = '#333'
  for (const r of places) draw.fillRect(Math.floor(r.x) - 2, Math.floor(r.y) - 2, Math.ceil(r.width) + 4, Math.ceil(r.height) + 4)
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer())
  let text = ''
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768))
  return btoa(text)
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
    } else if (e.kind === 'file') await fromPerson(stateOf(h.tab), e)
    else if (e.kind === 'text') await send(tab, 'Input.insertText', { text: String(e.text).slice(0, 20_000) })
    else if (e.kind === 'answer') { const t = stateOf(h.tab); if (t.asks) { t.asks = null; await send(t.asksAt, 'Page.handleJavaScriptDialog', { accept: e.yes === true, promptText: typeof e.text === 'string' ? e.text.slice(0, 2_000) : undefined }) } }
    else throw stop('bad-input')
  }
  return { ok: true }
}

export async function state({ job }) {
  const h = await handsOf({ job })
  if (h.tab === null || h.state === 'locked') return { open: false }
  // Where the window is now, not where the coworker last read it.
  const { url = '' } = await chrome.tabs.get(await front(h.tab))
  return { open: true, hands: h.byHand || h.state === 'hands' ? 'person' : 'coworker', address: url.slice(0, 2000) }
}

export async function take(args) {
  const out = await takeWheel(args)
  const h = await handsOf(args)
  // Not waited for: a page that is still loading answers this only when it is there.
  if (h.tab !== null) { owners.add(h.tab); void send(h.tab, 'Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {}) }
  return out
}

/** The coworker may go on. Windows the person's sign-in opened are closed: the coworker works in one. */
export async function give({ job }) {
  const h = await handsOf({ job })
  if (h.tab === null) throw stop('no-page-open')
  const t = stateOf(h.tab)
  if (t?.asks) { t.asks = null; await send(t.asksAt, 'Page.handleJavaScriptDialog', { accept: false }).catch(() => {}) }
  for (const kid of t?.kids ?? []) await chrome.tabs.remove(kid).catch(() => {})
  if (t) { t.kids = []; t.kidsOpen = undefined; t.wants = null }
  owners.delete(h.tab)
  await send(h.tab, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {})
  await giveWheel({ job })
  const { url = '' } = await chrome.tabs.get(h.tab)
  return { address: url }
}
