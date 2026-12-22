/**
 * The browser guard (system 9.6). A request that changes something is stopped at once, never held, because
 * Chrome lets held requests continue when the debugger is removed. After a yes, the page is read again and the
 * action is done afresh; only the one approved request may pass.
 *
 *   free -> sealed (typed text not approved) -> releasing (one approved request) -> free
 *   any  -> locked (guard lost: the tab can do nothing until a person takes it back)
 */
import { isNever } from './never.js'
import { baseRules, DEAD_END, ids, releaseRule, restoreSlot, sealRules, slotOf, workerRules } from './rules.js'

const PROTOCOL = '1.3'
const RELEASE_MS = 8_000
const SLOW_PRESS_MS = 1_000
const DISCARD_SETTLE_MS = 1_000
const LINGER = 'forge-linger-'

/** tabId -> { host, state, typed: string[], blocked: object[], release: object|null } */
const tabs = new Map()

const rules = (change) => chrome.declarativeNetRequest.updateSessionRules(change)
/** `at` is a tab number, or { tabId, sessionId } for a frame that runs in its own process. */
const send = (at, method, params = {}) => chrome.debugger.sendCommand(typeof at === 'number' ? { tabId: at } : at, method, params)

/** Video-call links do not go through web requests, so no network rule can stop them. Removed before page scripts run. */
const NO_CALLS = `for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport']) { try { delete globalThis[n]; Object.defineProperty(globalThis, n, { value: undefined, writable: false, configurable: false }) } catch {} }`

/** Early connections ("preconnect") can carry text in a website name. Off while any tab is shared. */
async function earlyConnections(allowed) {
  const setting = chrome.privacy.network.networkPredictionEnabled
  if (allowed) await setting.clear({})
  else await setting.set({ value: false })
}

async function watch(at) {
  await send(at, 'Page.enable')
  await send(at, 'Page.addScriptToEvaluateOnNewDocument', { source: NO_CALLS, runImmediately: true })
  await send(at, 'Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] })
  await send(at, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] })
}

/** Every site that could be handed text by this page: its own, its frames' and its pop-ups'. */
async function hostsAround(tabId) {
  const hosts = new Set(need(tabId).hosts)
  for (const frame of (await chrome.webNavigation.getAllFrames({ tabId })) ?? []) addHost(hosts, frame.url)
  for (const other of await chrome.tabs.query({})) if (other.openerTabId === tabId) addHost(hosts, other.url ?? other.pendingUrl ?? '')
  return [...hosts]
}

function addHost(hosts, url) {
  try { hosts.add(hostOf(url)) } catch { /* about:blank and the like have no site of their own */ }
}

async function save() {
  // Survives the background page being put to sleep. Holds no typed text.
  await chrome.storage.session.set({ guarded: [...tabs].map(([tabId, t]) => ({ tabId, hosts: t.hosts, slot: slotOf(tabId) })) })
}

function hostOf(url) {
  if (isNever(url)) throw new Error('this page cannot be used')
  return new URL(url).hostname
}

/** Starts guarding a tab. Rules go in first; the reload closes live channels opened before. */
export async function take(tabId) {
  await ready
  const tab = await chrome.tabs.get(tabId)
  await attach(tabId, hostOf(tab.url ?? ''))
  const loaded = nextLoad(tabId)
  await send(tabId, 'Page.reload')
  await loaded
}

/** A new tab, guarded before the site is asked for anything. It stays behind the tab the person is using. */
export async function openNew(url) {
  await ready
  const host = hostOf(url)
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  try {
    await attach(tab.id, host)
    await open(tab.id, url)
  } catch (e) {
    await chrome.tabs.remove(tab.id).catch(() => {})
    throw e
  }
  return tab.id
}

async function attach(tabId, host) {
  tabs.set(tabId, { hosts: [host], state: 'free', typed: [], blocked: [], release: null })
  await save()
  await rules({ removeRuleIds: ids.all(tabId), addRules: baseRules(tabId, [host]) })
  await chrome.debugger.attach({ tabId }, PROTOCOL)
  await send(tabId, 'Network.enable')
  await send(tabId, 'Network.setBypassServiceWorker', { bypass: true })
  await send(tabId, 'Runtime.enable')
  await earlyConnections(false)
  await watch(tabId)
}

/** Hands the tab back to the person: rules off. Refused while unapproved text is on the page. */
export async function giveBack(tabId) {
  const t = need(tabId)
  if (t.state !== 'free') throw new Error('clear or approve the typed text first')
  await chrome.debugger.detach({ tabId }).catch(() => {})
  tabs.delete(tabId)
  await clear(tabId)
}

function need(tabId) {
  const t = tabs.get(tabId)
  if (!t) throw new Error('this tab is not shared')
  return t
}

function active(tabId) {
  const t = need(tabId)
  if (t.state === 'locked') throw new Error('guard lost: tab locked')
  return t
}

async function lock(tabId, why) {
  const t = tabs.get(tabId)
  if (!t || t.state === 'locked') return
  t.state = 'locked'
  t.release = null
  t.lockedWhy = why
  await rules({ removeRuleIds: ids.release(tabId).concat(ids.seal(tabId)), addRules: sealRules(tabId, t.hosts) })
}

/** Nothing may leave from here on. Called BEFORE the first key is pressed. */
async function seal(tabId) {
  const t = active(tabId)
  if (t.state === 'sealed') return
  t.hosts = await hostsAround(tabId)
  await save()
  await rules({ removeRuleIds: ids.seal(tabId), addRules: sealRules(tabId, t.hosts) })
  t.state = 'sealed'
}

export async function typeText(tabId, selector, text) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(text)
  await focus(tabId, selector)
  await send(tabId, 'Input.insertText', { text })
}

/** A choice, tick or attached file is content too, so it seals the page like typing does. */
export async function choose(tabId, selector, value) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(String(value))
  await inPage(tabId, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})) })()`)
}

/** Puts one value in one field, whatever kind it is. Text is typed; the rest is chosen. */
export async function setField(tabId, selector, value) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(String(value))
  const how = await inPage(tabId, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e || e.disabled || e.readOnly) return 'no';
    const v = ${JSON.stringify(String(value))}, told = () => { e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})) };
    if (e.type === 'checkbox' || e.type === 'radio') return e.checked === (v === 'yes') ? 'done' : 'click';
    if (e.tagName === 'SELECT') { const o = [...e.options].find((x) => x.text.trim() === v) ?? [...e.options].find((x) => x.value === v); if (!o || o.disabled) return 'no'; e.value = o.value; told(); return 'done' }
    if (['date','time','month','week','datetime-local','number','color','range'].includes(e.type)) { e.value = v; if (e.value !== v) return 'no'; told(); return 'done' }
    e.value = ''; return 'type' })()`)
  if (how === 'no') throw new Error('this value does not fit this field')
  if (how === 'click') await click(tabId, selector)
  if (how === 'type') { await focus(tabId, selector); await send(tabId, 'Input.insertText', { text: String(value) }) }
}

/** Runs a read-only look at the page, in a world the page's scripts cannot touch. For this add-on's own code only. */
export async function lookAt(tabId, expression) {
  active(tabId)
  return inPage(tabId, expression)
}

/** Closes a tab this add-on opened. Text nobody approved goes first, while everything is still shut. */
export async function close(tabId) {
  const t = tabs.get(tabId)
  if (t && t.state === 'sealed') await discard(tabId, false).catch(() => {})
  await chrome.tabs.remove(tabId).catch(() => {})
}

export async function attachFiles(tabId, selector, files) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(...files)
  await inPage(tabId, '1')
  const { root } = await send(tabId, 'DOM.getDocument')
  const { nodeId } = await send(tabId, 'DOM.querySelector', { nodeId: root.nodeId, selector })
  await send(tabId, 'DOM.setFileInputFiles', { nodeId, files })
}

/** Presses something. Whatever it tries to send is stopped and returned as what needs a yes. */
export async function press(tabId, selector, waitMs = 400) {
  const t = active(tabId)
  const from = t.blocked.length
  await click(tabId, selector)
  // A slow PC may need longer before the attempt shows; once one shows, others may follow.
  for (let waited = 0; waited < SLOW_PRESS_MS && t.blocked.length === from; waited += 50) await new Promise((r) => setTimeout(r, 50))
  await new Promise((r) => setTimeout(r, waitMs))
  return t.blocked.slice(from)
}

/** What the person is asked to approve: the site, the address, and every visible value on the page. */
export async function readForm(tabId) {
  active(tabId)
  return inPage(
    tabId,
    `(() => { const out = []; for (const e of document.querySelectorAll('input,textarea,select')) { if (e.type === 'hidden' || e.type === 'submit' || e.type === 'button') continue;
      out.push({ name: e.name || e.id, value: e.type === 'checkbox' || e.type === 'radio' ? String(e.checked) : e.type === 'file' ? [...e.files].map((f) => f.name + ':' + f.size).join() : e.value }) }
      return { url: location.href, fields: out } })()`,
  )
}

/**
 * Carries out one approved press. `approved` is what the person saw: { form, request: { method, url, body } },
 * where `request` is the attempt that was stopped. The page is read again first, and the new request must carry
 * the same content; only fields named in `mayChange` (a site's one-time form token) may differ. One request
 * passes; then shut.
 */
export async function release(tabId, selector, approved, mayChange = []) {
  const t = active(tabId)
  if (t.release) return { sent: false, why: 'already-releasing' }
  const now = await readForm(tabId)
  if (JSON.stringify(now) !== JSON.stringify(approved.form)) return { sent: false, why: 'page-changed' }
  const { method, url, body = '' } = approved.request
  const done = new Promise((resolve) => {
    t.release = { method, url, body, mayChange, used: false, resolve }
    setTimeout(() => resolve({ sent: false, why: 'nothing-was-sent' }), RELEASE_MS)
  })
  t.state = 'releasing'
  // Everything else stays shut; only this exact address and method can get past the rules.
  await rules({ removeRuleIds: ids.release(tabId), addRules: [releaseRule(tabId, url, method)] })
  await click(tabId, selector)
  const result = await done
  const current = tabs.get(tabId)
  if (!current || current.state === 'locked') return result.sent ? result : { sent: false, why: 'guard-lost' }
  t.release = null
  if (result.sent) {
    t.typed = []
    t.state = 'free'
  } else {
    await rules({ removeRuleIds: ids.release(tabId) })
    t.state = 'sealed'
  }
  return result
}

/** Throws the typed text away by leaving the page while everything is still shut. */
export async function discard(tabId, comeBack = true) {
  const t = active(tabId)
  const { url } = await chrome.tabs.get(tabId)
  const blank = nextLoad(tabId)
  await send(tabId, 'Page.navigate', { url: 'about:blank' })
  await blank
  // The page's goodbye messages and its helpers finish while everything is still shut.
  await new Promise((r) => setTimeout(r, DISCARD_SETTLE_MS))
  t.typed = []
  t.state = 'free'
  await rules({ removeRuleIds: ids.seal(tabId) })
  if (comeBack) await open(tabId, url)
}

export async function open(tabId, url) {
  const t = active(tabId)
  if (t.state !== 'free') throw new Error('clear or approve the typed text first')
  const host = hostOf(url)
  t.hosts = [host]
  await rules({ removeRuleIds: ids.all(tabId), addRules: baseRules(tabId, [host]) })
  await save()
  const loaded = nextLoad(tabId)
  await send(tabId, 'Page.navigate', { url })
  await loaded
}

export function status(tabId) {
  const t = tabs.get(tabId)
  return t ? { state: t.state, blocked: t.blocked, why: t.lockedWhy ?? null } : null
}

// ---- requests ----

/** The request's content as text. Attached files appear by name only: Chrome does not hand over their bytes. */
function bodyOf(request) {
  const entries = request.postDataEntries
  if (!entries) return request.postData ?? ''
  return entries.map((e) => (e.bytes ? new TextDecoder().decode(Uint8Array.from(atob(e.bytes), (c) => c.charCodeAt(0))) : '[file]')).join('')
}

/**
 * [name, value] for every field in order, repeats included. Null when any part cannot be read with certainty:
 * then only exactly the same content may go out.
 */
function fieldsOf(body) {
  const boundary = /^--([^\r\n]+)\r?\n/.exec(body)?.[1]
  if (boundary) {
    const parts = body.split(`--${boundary}`)
    if (parts[0] !== '' || !/^--\s*$/.test(parts.at(-1))) return null
    const out = parts.slice(1, -1).map((part) => /^\r?\nContent-Disposition: form-data; name="([^"\r\n]*)"([\s\S]*)$/i.exec(part)?.slice(1, 3))
    return out.every(Boolean) ? out : null
  }
  if (/^[^=&\s{}]+=[^&]*(&[^=&]+=[^&]*)*$/.test(body)) return [...new URLSearchParams(body)]
  return null
}

function changedFields(before, after) {
  if (before === after) return []
  // A form with files gets a new random divider each time, which is not a change.
  const a = fieldsOf(before)
  const b = fieldsOf(after)
  if (!a || !b || a.length !== b.length) return ['(content)']
  return a.flatMap(([name, value], i) => (b[i][0] !== name ? ['(content)'] : b[i][1] !== value ? [name] : []))
}

/** The attempt as the page made it, even when Chrome already turned it to the dead end. */
function attempt(p) {
  const { method, url, urlFragment = '' } = p.request
  const turned = url.startsWith(DEAD_END)
  return { method, url: turned ? urlFragment.slice(1) : url, turned, type: p.resourceType, body: bodyOf(p.request) }
}

async function onPaused(at, p) {
  const { tabId } = at
  const t = tabs.get(tabId)
  const a = attempt(p)
  const r = t?.release
  if (r && !r.used && !a.turned && a.method === r.method && a.url === r.url) {
    r.used = true
    const changed = changedFields(r.body, a.body).filter((f) => !r.mayChange.includes(f))
    if (changed.length > 0) {
      await rules({ removeRuleIds: ids.release(tabId) })
      await stop(at, p)
      r.resolve({ sent: false, why: 'content-changed', changed })
      return
    }
    // The way out closes before the request goes; the page may load its answer, so the full stop ends too.
    await rules({ removeRuleIds: ids.release(tabId).concat(ids.seal(tabId)) })
    await send(at, 'Fetch.continueRequest', { requestId: p.requestId })
    r.resolve({ sent: true, method: a.method, url: a.url })
    return
  }
  // Before sending JSON, Chrome asks the dead end "may this page send to you?". Yes, so the real attempt arrives here
  // with its content and can be shown. It goes no further: this address does not exist.
  if (a.turned && a.method === 'OPTIONS') {
    await send(at, 'Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204, responseHeaders: preflightYes(p.request.headers) })
    return
  }
  const changes = !['GET', 'HEAD', 'OPTIONS'].includes(a.method)
  if (t && t.state === 'free' && !a.turned && !changes) {
    // A site shown in a frame may start its own background helper: shut that before its first script runs.
    if (p.resourceType === 'Document') await noteHost(tabId, a.url)
    await send(at, 'Fetch.continueRequest', { requestId: p.requestId })
    return
  }
  // Just after a yes the answer page may load, before `release` has finished; the full stop is already off.
  if (r?.used && !a.turned && !changes) {
    await send(at, 'Fetch.continueRequest', { requestId: p.requestId })
    return
  }
  if (t) t.blocked.push({ method: a.method, url: a.url, type: a.type, body: a.body })
  await stop(at, p)
}

/** Every site shown in the tab gets the always-on rules for background helpers too. */
async function noteHost(tabId, url) {
  const t = tabs.get(tabId)
  const hosts = new Set(t.hosts)
  addHost(hosts, url)
  if (hosts.size === t.hosts.length) return
  t.hosts = [...hosts]
  await rules({ removeRuleIds: ids.workers(tabId), addRules: workerRules(tabId, t.hosts) })
  await save()
}

function preflightYes(headers) {
  const asked = (name) => Object.entries(headers).find(([n]) => n.toLowerCase() === name)?.[1] ?? ''
  return [
    ['access-control-allow-origin', asked('origin') || 'null'], ['access-control-allow-credentials', 'true'],
    ['access-control-allow-methods', asked('access-control-request-method')], ['access-control-allow-headers', asked('access-control-request-headers')],
  ].filter(([, value]) => value !== '').map(([name, value]) => ({ name, value }))
}

async function stop(at, p) {
  // "No content" keeps the filled form on screen; a failed page load would replace it with an error page.
  if (p.resourceType === 'Document') await send(at, 'Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204 })
  else await send(at, 'Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' })
}

const loads = new Map()
function nextLoad(tabId) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 15_000)
    loads.set(tabId, () => { clearTimeout(timer); loads.delete(tabId); resolve() })
  })
}

async function inPage(tabId, expression) {
  // An isolated world: the page's own scripts cannot change what we read.
  const { frameTree } = await send(tabId, 'Page.getFrameTree')
  // Checked before every single read, key and click: "back" can show an old page without any request.
  if (frameTree.frame.url !== 'about:blank' && isNever(frameTree.frame.url)) {
    await lock(tabId, 'forbidden-page')
    throw new Error('this page cannot be used')
  }
  const { executionContextId } = await send(tabId, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'forge-guard' })
  const { result, exceptionDetails } = await send(tabId, 'Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true })
  if (exceptionDetails) throw new Error(`page read failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
  return result.value
}

async function box(tabId, selector) {
  const b = await inPage(tabId, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, covered: !(top && (top === e || e.contains(top) || top.contains(e))) } })()`)
  if (!b) throw new Error('not found on the page')
  if (b.covered) throw new Error('something is covering it')
  return b
}

async function click(tabId, selector) {
  const { x, y } = await box(tabId, selector)
  for (const type of ['mousePressed', 'mouseReleased']) await send(tabId, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
}

async function focus(tabId, selector) {
  await click(tabId, selector)
}

const goneFrames = new Set()

/**
 * A failed check locks the tab, except when the thing being checked no longer exists: a frame that closed, or a
 * request the page itself cancelled. Neither can send anything any more.
 */
async function lockUnlessGone(at, why, error) {
  if (/Invalid InterceptionId/.test(String(error))) return
  await new Promise((r) => setTimeout(r, 200))
  if (at.sessionId && goneFrames.has(at.sessionId)) return
  await lock(at.tabId, `${why}: ${String(error?.message ?? error).slice(0, 200)}`)
}

/** A frame in its own process gets the same watch before any of its scripts run. */
async function onFrame(tabId, { sessionId }) {
  const at = { tabId, sessionId }
  await watch(at)
  await send(at, 'Runtime.runIfWaitingForDebugger')
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId === undefined) return
  const at = source.sessionId ? { tabId: source.tabId, sessionId: source.sessionId } : { tabId: source.tabId }
  if (method === 'Fetch.requestPaused') void onPaused(at, params).catch((e) => lockUnlessGone(at, 'request-check-failed', e))
  if (method === 'Target.attachedToTarget') void onFrame(source.tabId, params).catch((e) => lockUnlessGone({ tabId: source.tabId, sessionId: params.sessionId }, 'frame-check-failed', e))
  if (method === 'Target.detachedFromTarget') goneFrames.add(params.sessionId)
  if (method === 'Page.loadEventFired' && !source.sessionId) loads.get(source.tabId)?.()
})
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId !== undefined) void lock(source.tabId, `debugger-${reason}`)
})
// Remembers every site that was ever shown in the tab: one that has gone may still have a helper running.
chrome.webNavigation.onCommitted.addListener(({ tabId, url, frameId }) => {
  const t = tabs.get(tabId)
  if (!t) return
  if (frameId === 0 && /^https?:/.test(url) && isNever(url)) void lock(tabId, 'forbidden-page')
  void noteHost(tabId, url).catch((e) => lock(tabId, `site-rules-failed: ${String(e)}`))
})
/**
 * A closing page may still send a last message, a moment after its tab is gone. If it held text nobody approved,
 * the rules stay until the alarm; an alarm still fires if this background page is asleep by then.
 */
chrome.tabs.onRemoved.addListener((tabId) => {
  const t = tabs.get(tabId)
  if (!t) return
  tabs.delete(tabId)
  if (t.state === 'free') void clear(tabId)
  else void chrome.alarms.create(`${LINGER}${slotOf(tabId)}`, { delayInMinutes: 0.5 })
})
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name.startsWith(LINGER)) void rules({ removeRuleIds: ids.ofSlot(Number(name.slice(LINGER.length))) }).then(tidy)
})

async function clear(tabId) {
  await rules({ removeRuleIds: ids.all(tabId) })
  await tidy()
}

async function tidy() {
  if (tabs.size === 0) await earlyConnections(true)
  await save()
}

/** After this background page restarts it no longer knows what was typed, so every guarded tab is locked. */
async function recover() {
  const { guarded = [] } = await chrome.storage.session.get('guarded')
  for (const g of guarded) restoreSlot(g.tabId, g.slot)
  for (const g of guarded) {
    if (tabs.has(g.tabId)) continue
    tabs.set(g.tabId, { hosts: g.hosts, state: 'free', typed: [], blocked: [], release: null })
    await lock(g.tabId, 'add-on-restarted')
  }
}

const ready = recover()
