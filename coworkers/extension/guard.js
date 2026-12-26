/**
 * The browser guard (system 9.6). A request that changes something is stopped at once, never held, because
 * Chrome lets held requests continue when the debugger is removed. After a yes, the page is read again and the
 * action is done afresh; only the one approved request may pass.
 *
 *   free -> sealed (typed text not approved) -> releasing (one approved request) -> free
 *   any  -> locked (guard lost: the tab can do nothing until a person takes it back)
 *   free -> hands (the person has the wheel: nothing of ours acts, their own presses are not stopped) -> free
 */
import { ask, frameGone, isSilent, send } from './ask.js'
import { onAnswer } from './files-in.js'
import { isNever } from './never.js'
import { isBornBy, keepInWindow, shutNewWindows, windowsAreGone, windowsMayCome } from './new-window.js'
import { keeper } from './page-code.js'
import { answered, answerIn, attempt, changedFields, landed, preflightYes } from './requests.js'
import { baseRules, DEAD_END, handsRule, ids, releaseRule, restoreSlot, sealRules, slotOf, workerRules } from './rules.js'
import { POSTAL, SECRET_AUTOCOMPLETE, SECRET_WORDS } from './secret.js'

const PROTOCOL = '1.3'
const RELEASE_MS = 8_000
/** How long the answer to what was sent may take: a page is waited for, and never cut off; a script's own request may stay quiet. */
const SENT_MS = 40_000
const HEARD_MS = 10_000
const SLOW_PRESS_MS = 1_000
const DISCARD_SETTLE_MS = 1_000
const LINGER = 'forge-linger-'
const WORLD = 'forge-guard'
const KEEP = `(${keeper.toString()})(${[SECRET_WORDS, POSTAL, SECRET_AUTOCOMPLETE].map((x) => JSON.stringify(x)).join(',')})`

/** Certain that nothing happened. */
const stopWith = (why) => Object.assign(new Error(why), { notDone: true })
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

/** tabId -> { host, state, typed: string[], blocked: object[], release: object|null } */
const tabs = new Map()
/** tabId -> sessions of the frames that run in their own process. */
const frameSessions = new Map()

const rules = (change) => chrome.declarativeNetRequest.updateSessionRules(change)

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
  await send(at, 'DOM.enable')
  // In our own world, before the page's first script. It tells us about the person's own press or key.
  await send(at, 'Runtime.enable')
  await send(at, 'Runtime.addBinding', { name: 'forgeByHand', executionContextName: WORLD })
  await send(at, 'Page.addScriptToEvaluateOnNewDocument', { source: KEEP, worldName: WORLD, runImmediately: true })
  // Page loads are looked at once more when they answer: a file is taken over here instead of landing on a disk.
  await send(at, 'Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }, { urlPattern: '*', requestStage: 'Response', resourceType: 'Document' }] })
  // Tells what became of a request the person agreed to. Nothing of what pages load is kept.
  await send(at, 'Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 })
  await send(at, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] })
}

/** Set in a coworker's own browser: all its traffic passes our filter, whose refusals are then known by name. */
let filtered = false
export const behindFilter = () => { filtered = true }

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

/** Starts guarding a tab. Rules go in first; the reload closes live channels opened before. `asItIs`: open-tab.js closes them. */
export async function take(tabId, asItIs = false) {
  await ready
  const tab = await chrome.tabs.get(tabId)
  await attach(tabId, hostOf(tab.url ?? ''))
  if (asItIs) return void (tabs.get(tabId).lasting = true)
  const loaded = nextLoad(tabId)
  await send(tabId, 'Page.reload')
  await loaded
}

/**
 * A new tab, guarded before the site is asked for anything. It stays behind the tab the person is using. `lasting`: a
 * coworker works in it for longer, so what the page opens by itself comes into this same tab.
 */
export async function openNew(url, lasting = false) {
  await ready
  const host = hostOf(url)
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
  try {
    await attach(tab.id, host)
    tabs.get(tab.id).lasting = lasting
    await open(tab.id, url)
  } catch (e) {
    await chrome.tabs.remove(tab.id).catch(() => {})
    throw e
  }
  return tab.id
}

async function attach(tabId, host) {
  tabs.set(tabId, { hosts: [host], state: 'free', typed: [], blocked: [], release: null, files: [], said: [], opened: [], byHand: false })
  await save()
  await rules({ removeRuleIds: ids.all(tabId), addRules: baseRules(tabId, [host]) })
  await chrome.debugger.attach({ tabId }, PROTOCOL)
  await send(tabId, 'Network.enable')
  await send(tabId, 'Network.setBypassServiceWorker', { bypass: true })
  await send(tabId, 'Runtime.enable')
  await earlyConnections(false)
  await watch(tabId)
  // It keeps this name on every page. While a page load waits for us nobody could be asked for it.
  tabs.get(tabId).mainFrame = (await send(tabId, 'Page.getFrameTree')).frameTree.frame.id
}

/** Hands the tab back to the person: rules off. Refused while unapproved text is on the page. */
export async function giveBack(tabId) {
  const t = need(tabId)
  if (t.state !== 'free') throw new Error('clear or approve the typed text first')
  await windowsAreGone(tabId)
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
  if (t.byHand || t.state === 'hands') throw stopWith('person-is-using-it')
  return t
}

/**
 * The person takes the wheel. The coworker can do nothing here from this moment. When it has typed something nobody
 * approved, the person says first what becomes of it: from then on the site can read it. `keep`: true, false, or not said.
 */
export async function toPerson(tabId, keep) {
  const t = need(tabId)
  if (t.state === 'locked') throw new Error('guard lost: tab locked')
  if (['sealed', 'releasing'].includes(t.state) && (keep === undefined || keep === null)) throw stopWith('typed-text-waiting')
  t.byHand = true
  if (t.state === 'sealed' || t.state === 'releasing') {
    if (!keep) await discard(tabId, true, true)
    t.typed = []
  }
  t.state = 'hands'
  await rules({ removeRuleIds: ids.all(tabId), addRules: [handsRule(tabId)] })
}

/** The coworker may go on. The guard is back before it can do anything, and what it knew of the page no longer counts. */
export async function toCoworker(tabId) {
  const t = need(tabId)
  if (!t.byHand && t.state !== 'hands') return
  const { url = '' } = await chrome.tabs.get(tabId)
  let host = null
  try { host = hostOf(url) } catch { /* a page we may not use: the next look says so */ }
  t.hosts = host ? [host] : t.hosts
  // What the person typed is their own and stays; it goes out only with a yes, like everything else.
  if (t.state === 'hands') { await rules({ removeRuleIds: ids.all(tabId), addRules: baseRules(tabId, t.hosts) }); t.state = 'free' }
  t.blocked = []
  t.byHand = false
  await save()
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

/** Shuts the page before a date is chosen in its calendar, as before any typing. */
export const shut = (tabId, said) => seal(tabId).then(() => active(tabId).typed.push(said))
export async function typeText(tabId, selector, text) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(text)
  await writeInto(tabId, selector, String(text))
}

/** A choice, tick or attached file is content too, so it seals the page like typing does. */
export async function choose(tabId, selector, value) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(String(value))
  await at(tabId, selector, `(() => { const e = ${elementOf(selector)}; e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})) })()`)
}

/** A value nobody else may see leave: only for words the gate has allowed to go to this site, such as words to search for. */
export const setOpenly = (tabId, selector, value) => setField(tabId, selector, value, true)

/** Puts one value in one field, whatever kind it is. Text is typed; the rest is chosen. */
export async function setField(tabId, selector, value, openly = false) {
  const t = active(tabId)
  if (!openly) {
    await seal(tabId)
    t.typed.push(String(value))
  }
  const how = await at(tabId, selector, `(() => { const e = ${elementOf(selector)}; if (!e || !e.isConnected || e.disabled || e.readOnly) return 'no';
    const v = ${JSON.stringify(String(value))}, told = () => { e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})) };
    if (e.type === 'checkbox' || e.type === 'radio') return e.checked === (v === 'yes') ? 'done' : 'click';
    if (e.tagName !== 'INPUT' && e.hasAttribute('aria-checked')) return e.getAttribute('aria-disabled') === 'true' ? 'no' : (e.getAttribute('aria-checked') === 'true') === (v === 'yes') ? 'done' : 'click';
    if (e.tagName === 'SELECT') { const o = [...e.options].find((x) => x.text.trim() === v) ?? [...e.options].find((x) => x.value === v); if (!o || o.disabled) return 'no'; e.value = o.value; told(); return 'done' }
    if (e.isContentEditable && !('value' in e)) return 'type';
    if (['date','time','month','week','datetime-local','number','color','range'].includes(e.type)) { const was = e.value; e.value = v; if (e.value !== v) { e.value = was; return 'no' } told(); return 'done' }
    return 'type' })()`)
  if (how === 'no') throw new Error('this value does not fit this field')
  if (how === 'click') await click(tabId, selector)
  if (how === 'type') await writeInto(tabId, selector, String(value))
}
/**
 * Written by the field itself, as when a person pastes. Chrome's own "type here" goes to where Chrome thinks the cursor is, and
 * that is wrong after a part from another site had it. What stood there is marked first and so replaced, never wiped behind the
 * page's back: the site hears of an emptied field too. From nanobrowser (Apache-2.0): probe/source.ts selectContents, tools/text.ts.
 */
async function writeInto(tabId, selector, text) {
  await click(tabId, selector)
  const written = await at(tabId, selector, `(() => { const e = ${elementOf(selector)}, v = ${JSON.stringify(text)};
    const here = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return !!a && (a === e || e.contains(a)) };
    if (!here()) e.focus({ preventScroll: true });
    if (!here()) return false;
    const has = () => ('value' in e ? e.value : e.innerText).trim() !== '';
    if ('value' in e) e.select(); else { const s = (e.getRootNode().getSelection?.() ?? getSelection()), r = document.createRange(); r.selectNodeContents(e); s.removeAllRanges(); s.addRange(r) }
    return v === '' ? !has() || document.execCommand('delete') : document.execCommand('insertText', false, v) })()`)
  if (!written) throw new Error('this field takes no text')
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

/** Puts a file, given as text parts, into a file field. `mark` stands in its date, so it can be told from any other. */
export async function fileInto(tabId, selector, { name, type, mark, parts }) {
  const t = active(tabId)
  await seal(tabId)
  t.typed.push(name)
  await at(tabId, selector, 'globalThis.forge.parts = []')
  for (const p of parts) await at(tabId, selector, `(() => { const b = atob(${JSON.stringify(p)}); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); globalThis.forge.parts.push(u) })()`)
  await at(tabId, selector, `(() => { const e = ${elementOf(selector)}; const d = new DataTransfer(); d.items.add(new File(globalThis.forge.parts, ${JSON.stringify(name)}, { type: ${JSON.stringify(type)}, lastModified: ${Number(mark)} })); globalThis.forge.parts = null;
    e.files = d.files; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})) })()`)
}

/** Tells the page that a list was changed, as a person's own choice does. */
const tell = (tabId, selector) => ourPress(tabId, selector, () => at(tabId, selector, `for (const k of ['input', 'change']) ${elementOf(selector)}.dispatchEvent(new Event(k, { bubbles: true }))`))
/** Around every press: what the page may do with it in another window. The tab itself has its rules already. */
async function ourPress(tabId, selector, go) {
  const t = active(tabId)
  await shutNewWindows(tabId, await hostsAround(tabId), (url) => { t.opened = t.opened.filter((u) => u !== url); t.blocked.push({ method: 'POST', url, type: 'Window', body: '' }) })
  await keepInWindow(tabId, typeof selector === 'string' ? await mainFrame(tabId) : selector.frame, WORLD)
  return go()
}
/** Presses something. Whatever it tries to send is stopped and returned as what needs a yes. */
export async function press(tabId, selector, waitMs = 400, quickMs = SLOW_PRESS_MS, list = false) {
  const t = active(tabId)
  const from = t.blocked.length
  await (list ? tell : click)(tabId, selector)
  // A slow PC may need longer before the attempt shows; once one shows, others may follow.
  for (let waited = 0; waited < quickMs && t.blocked.length === from; waited += 50) await new Promise((r) => setTimeout(r, 50))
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
export async function release(tabId, selector, approved, mayChange = [], list = false) {
  const t = active(tabId)
  if (t.release) return { sent: false, why: 'already-releasing' }
  // A caller that has compared the whole page itself says so with a null.
  if (approved.form !== null && JSON.stringify(await readForm(tabId)) !== JSON.stringify(approved.form)) return { sent: false, why: 'page-changed' }
  const { method, url, body = '' } = approved.request
  const before = t.state
  const done = new Promise((resolve) => {
    t.release = { method, url, body, mayChange, used: false, resolve }
    setTimeout(() => resolve({ sent: false, why: 'nothing-was-sent' }), RELEASE_MS)
  })
  t.state = 'releasing'
  // Everything else stays shut; only this exact address and method can get past the rules.
  await rules({ removeRuleIds: ids.release(tabId), addRules: [releaseRule(tabId, url, method)] })
  await (list ? tell : click)(tabId, selector).catch((e) => t.release?.resolve({ sent: false, why: e.message }))
  const result = await done
  const current = tabs.get(tabId)
  if (!current || current.state === 'locked') return result.sent ? result : { sent: false, why: 'guard-lost' }
  t.release = null
  if (result.sent) {
    t.typed = []
    t.state = 'free'
  } else {
    await rules({ removeRuleIds: ids.release(tabId) })
    t.state = before === 'free' ? 'free' : 'sealed'
    return result
  }
  // It has left the page. Whether it got to the site is another matter.
  const l = t.landing
  while (!l.end && Date.now() < l.until && tabs.get(tabId) === t) await new Promise((r) => setTimeout(r, 50))
  if (l.end?.lost) throw new Error(l.end.lost)
  if (!l.end) return { ...result, late: true }
  return l.end.why ? { sent: false, why: l.end.why } : result
}

/** Throws the typed text away by leaving the page while everything is still shut. */
export async function discard(tabId, comeBack = true, forPerson = false) {
  const t = forPerson ? need(tabId) : active(tabId)
  const { url } = await chrome.tabs.get(tabId)
  const blank = nextLoad(tabId)
  await send(tabId, 'Page.navigate', { url: 'about:blank' })
  await blank
  // The page's goodbye messages and its helpers finish while everything is still shut.
  await new Promise((r) => setTimeout(r, DISCARD_SETTLE_MS))
  t.typed = []
  t.state = 'free'
  await rules({ removeRuleIds: ids.seal(tabId) })
  if (comeBack) await open(tabId, url, forPerson)
}

export async function open(tabId, url, forPerson = false) {
  const t = forPerson ? need(tabId) : active(tabId)
  if (t.state !== 'free') throw new Error('clear or approve the typed text first')
  const host = hostOf(url)
  t.hosts = [host]
  await rules({ removeRuleIds: ids.all(tabId), addRules: baseRules(tabId, [host]) })
  await save()
  Object.assign(t, { answer: null, gaveUp: false })
  const loaded = nextLoad(tabId)
  // This call itself waits for the site, so it may not hold us up longer than the load may take.
  const went = send(tabId, 'Page.navigate', { url }).then((r) => { if (r.errorText && !t.gaveUp) t.answer = answered(r.errorText, t.answer) }, () => {})
  await Promise.race([went.then(() => loaded), loaded])
}

/** What the site answered when this page was asked for: { status } or { why } when no page came. Null: not known. */
export const answerOf = (tabId) => tabs.get(tabId)?.answer ?? null
/** A page that comes too late would take the place of the one the coworker works on. */
export async function giveUp(tabId) {
  const t = need(tabId)
  Object.assign(t, { gaveUp: true, answer: { why: 'page-too-slow' } })
  await send(tabId, 'Page.stopLoading')
}

export function status(tabId) {
  const t = tabs.get(tabId)
  return t ? { state: t.state, blocked: t.blocked, why: t.lockedWhy ?? null, byHand: t.byHand } : null
}

/** The sites this tab keeps shut while it holds text nobody approved. They are shut for every other tab too. */
export function shutSites(tabId) {
  const t = tabs.get(tabId)
  return t && t.state !== 'free' && t.state !== 'hands' ? t.hosts : []
}

/** What came by since the last time: files the site gave, messages it showed, windows it opened, tries that were stopped. */
export function takeNews(tabId) {
  const t = need(tabId)
  const { files, said, opened, blocked } = t
  Object.assign(t, { files: [], said: [], opened: [], blocked: [] })
  return { files, said, opened, blocked }
}

/** One page back, or false when there is none. */
export async function back(tabId) {
  const t = active(tabId)
  if (t.state !== 'free') await discard(tabId, true)
  const { currentIndex, entries } = await send(tabId, 'Page.getNavigationHistory')
  const to = entries.slice(0, currentIndex).reverse().find((e) => /^https?:/.test(e.url) && e.url !== entries[currentIndex].url)
  if (!to) return false
  if (isNever(to.url)) throw stopWith('page-not-allowed')
  t.answer = null
  const loaded = nextLoad(tabId, 8_000)
  await send(tabId, 'Page.navigateToHistoryEntry', { entryId: to.id })
  await loaded
  return true
}

// ---- requests ----

async function onPaused(at, p) {
  const { tabId } = at
  const t = tabs.get(tabId) ?? [...tabs.values()].find((x) => x.state === 'hands' && x.kids?.includes(tabId))
  const main = t && !at.sessionId && p.resourceType === 'Document' && !p.request.url.startsWith(DEAD_END) && p.frameId === t.mainFrame
  if (main && !t.gaveUp && (p.responseStatusCode !== undefined || p.responseErrorReason !== undefined)) t.answer = answerIn(p, t.answer, filtered)
  // From here until the site answers, no new page has come.
  const go = () => { if (main) Object.assign(t, { answer: { why: 'page-too-slow' }, gaveUp: false }); return send(at, 'Fetch.continueRequest', { requestId: p.requestId }) }
  if (p.responseStatusCode !== undefined || p.responseErrorReason !== undefined) { await onAnswer(at, p, t); return }
  if (t?.state === 'hands') { await go(); return }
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
    t.landing = { id: p.networkId, end: null, until: Date.now() + (main ? SENT_MS : HEARD_MS) }
    await go()
    r.resolve({ sent: true, method: a.method, url: a.url })
    return
  }
  if (r && !r.used && !a.turned && a.method === 'OPTIONS' && a.url === r.url) { await go(); return }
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
    await go()
    return
  }
  // Just after a yes the answer page may load, before `release` has finished; the full stop is already off.
  if (r?.used && !a.turned && !changes) {
    await go()
    return
  }
  if (t) t.blocked.push({ method: a.method, url: a.url, type: a.type, body: a.body })
  await stop(at, p)
}

/** Every site shown in the tab gets the always-on rules for background helpers too. */
async function noteHost(tabId, url) {
  const t = tabs.get(tabId)
  if (t.state === 'hands') return
  const hosts = new Set(t.hosts)
  addHost(hosts, url)
  if (hosts.size === t.hosts.length) return
  t.hosts = [...hosts]
  await rules({ removeRuleIds: ids.workers(tabId), addRules: workerRules(tabId, t.hosts) })
  await save()
}

async function stop(at, p) {
  // "No content" keeps the filled form on screen; a failed page load would replace it with an error page.
  if (p.resourceType === 'Document') await send(at, 'Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 204 })
  else await send(at, 'Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' })
}

const loads = new Map()
function nextLoad(tabId, most = 15_000) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, most)
    loads.set(tabId, () => { clearTimeout(timer); loads.delete(tabId); resolve() })
  })
}

async function inPage(tabId, expression) {
  return inFrame(await mainFrame(tabId), expression)
}

/** The page itself. Checked before every single read, key and click: "back" can show an old page without any request. */
async function mainFrame(tabId) {
  const { frameTree } = await send(tabId, 'Page.getFrameTree')
  // Chrome's own page about a site that is down, or that no safe line can be made to. Nobody forbade anything.
  if (frameTree.frame.url.startsWith('chrome-error:')) throw new Error('the site did not open')
  if (frameTree.frame.url !== 'about:blank' && isNever(frameTree.frame.url)) {
    await lock(tabId, 'forbidden-page')
    throw new Error('this page cannot be used')
  }
  return { at: { tabId }, id: frameTree.frame.id, url: frameTree.frame.url, parent: null }
}

/** An isolated world: the page's own scripts cannot change what we read, nor see that we do. */
async function inFrame(frame, expression) {
  const { executionContextId } = await ask(frame.at, 'Page.createIsolatedWorld', { frameId: frame.id, worldName: WORLD })
  const { result, exceptionDetails } = await ask(frame.at, 'Runtime.evaluate', { expression: `${KEEP};${expression}`, contextId: executionContextId, returnByValue: true, awaitPromise: true })
  if (exceptionDetails) throw new Error(`page read failed: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
  return result.value
}

/** Every frame in the tab, the page itself first. A frame of another site runs elsewhere and is asked there. */
export async function framesOf(tabId) {
  active(tabId)
  const out = []
  const add = (at, node) => { out.push({ at, id: node.frame.id, url: node.frame.url, parent: node.frame.parentId ?? null }); for (const c of node.childFrames ?? []) add(at, c) }
  const main = await mainFrame(tabId)
  add(main.at, (await send(tabId, 'Page.getFrameTree')).frameTree)
  for (const sessionId of frameSessions.get(tabId) ?? []) {
    const at = { tabId, sessionId }
    try { add(at, (await ask(at, 'Page.getFrameTree')).frameTree) } catch { /* it closed while we looked */ }
  }
  return out
}

/** Is a part of this page from another site hanging? Then what we read is not the whole page. */
export const partSilent = (tabId) => [...(frameSessions.get(tabId) ?? [])].some(isSilent)

/** Runs a read-only look in one frame. For this add-on's own code only. */
export async function lookIn(tabId, frame, expression) {
  active(tabId)
  await mainFrame(tabId)
  return inFrame(frame, expression)
}

/** Something on the page: by its place (a selector, in the page itself), or by its number of the last look, in its frame. */
const elementOf = (sel) => (typeof sel === 'string' ? `document.querySelector(${JSON.stringify(sel)})` : `globalThis.forge.items.get(${Number(sel.n)})`)
const sessionOf = (tabId, sel) => (typeof sel === 'string' ? tabId : sel.frame.at)
async function at(tabId, sel, expression) {
  const main = await mainFrame(tabId)
  return inFrame(typeof sel === 'string' ? main : sel.frame, expression)
}

async function box(tabId, selector) {
  const look = () => at(tabId, selector, `(async () => { let e = ${elementOf(selector)}; if (!e || !e.isConnected) return null; e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    await new Promise((r) => { setTimeout(r, 200); requestAnimationFrame(() => requestAnimationFrame(r)) });
    const big = (x) => { const r = x.getBoundingClientRect(); return r.width > 1 && r.height > 1 && x.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}) };
    if (!big(e) && e.labels?.length) e = [...e.labels].find(big) ?? e;
    // A link over two lines: its first line, not the empty middle between them.
    const r = [...e.getClientRects()].find((x) => x.width > 1 && x.height > 1) ?? e.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2; let top = document.elementFromPoint(x, y); while (top?.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(x, y); if (!inner || inner === top) break; top = inner }
    globalThis.forge.aim = e;
    return { x, y, covered: !(top && (top === e || e.contains(top) || top.contains(e) || e.getRootNode() !== document && e.getRootNode().host.contains(top))) } })()`)
  const check = (b) => {
    if (!b) throw typeof selector === 'string' ? new Error('not found on the page') : stopWith('page-moved: it is gone')
    if (b.covered) throw new Error('something is covering it')
    return b
  }
  let b = check(await look())
  if (typeof selector === 'string' || selector.frame.id === (await mainFrame(tabId)).id) return b
  // A part of the page that runs elsewhere hears a moment later where it stands after scrolling: wait until two looks agree.
  for (let last = null, i = 0; ; i++) {
    const corner = await cornerOf(tabId, selector.frame)
    const now = { x: b.x + corner.x, y: b.y + corner.y }
    if (last?.x === now.x && last.y === now.y) return now
    if (i === 8) throw stopWith('page-moved: it does not stand still')
    last = now
    await pause(150)
    b = check(await look())
  }
}

/**
 * Where a frame's own corner stands in the window. A frame that runs elsewhere does not say who holds it, so the other
 * parts are asked. Boxes are counted from the edge of everything that runs in one process.
 */
export async function cornerOf(tabId, frame) {
  const all = await framesOf(tabId)
  const runs = all.filter((f, i) => all.findIndex((o) => o.at.sessionId === f.at.sessionId) === i)
  let x = 0, y = 0
  for (let f = all.find((z) => z.id === frame.id), hops = 0; f && f.id !== all[0].id && hops < 10; hops++) {
    let up = null, owner = null
    for (const r of runs) {
      if (r.id === f.id) continue
      try { owner = await ask(r.at, 'DOM.getFrameOwner', { frameId: f.id }); up = r; break } catch { /* not held there */ }
    }
    if (!up) throw stopWith('page-moved: its frame is gone')
    const { model } = await ask(up.at, 'DOM.getBoxModel', { backendNodeId: owner.backendNodeId })
    x += model.content[0]; y += model.content[1]
    f = up
  }
  return { x, y }
}

/**
 * One guarded press. Just before it, every frame is told what may be hit. When the page moved in between and the press
 * lands on something else, it is swallowed there and nothing on the page hears of it.
 */
async function click(tabId, selector) { return ourPress(tabId, selector, () => clickAgain(tabId, selector)) }
async function clickAgain(tabId, selector) {
  // After scrolling, Chrome itself may for a moment still think a part from elsewhere stands at its old place.
  const again = selector.frame?.at.sessionId ? [300, 800, 1_600] : []
  for (let i = 0; ; i++) {
    const went = await clickOnce(tabId, selector)
    if (went === 'pressed') return
    if (went === 'half' || i >= again.length) throw stopWith('page-moved: something else stood there')
    await pause(again[i])
  }
}
/** 'missed': nothing on the page heard it. 'half': the right thing was pressed, but something else heard it too. */
async function clickOnce(tabId, selector) {
  // A place of the page instead of a thing: it is pressed exactly there.
  const { x, y } = selector.place ? (await at(tabId, selector, `void (globalThis.forge.aim = ${elementOf(selector)})`), selector.place) : await box(tabId, selector)
  const frames = await framesOf(tabId)
  const mine = typeof selector === 'string' ? frames[0].id : selector.frame.id
  const tell = (f, code) => inFrame(f, code).catch(() => null)
  await Promise.all(frames.map((f) => tell(f, `(() => { const f = globalThis.forge; f.missed = f.heard = false; f.expect = ${f.id === mine ? '{ el: f.aim, print: f.printOf(f.aim) }' : '{ el: null }'} })()`)))
  let told = []
  const t = need(tabId)
  t.ours = true
  try {
    for (const type of ['mousePressed', 'mouseReleased']) await send(tabId, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    await pause(30)
  } finally {
    t.ours = false
    told = await Promise.all(frames.map((f) => tell(f, `(() => { const f = globalThis.forge; f.expect = null; return { missed: f.missed, heard: f.heard } })()`)))
  }
  if (!told.some((t) => t?.missed)) return 'pressed'
  return told.some((t) => t?.heard) ? 'half' : 'missed'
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
  frameSessions.set(tabId, new Set([...(frameSessions.get(tabId) ?? []), sessionId]))
  await watch(at)
  await send(at, 'Runtime.runIfWaitingForDebugger')
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId === undefined) return
  const at = source.sessionId ? { tabId: source.tabId, sessionId: source.sessionId } : { tabId: source.tabId }
  if (method === 'Fetch.requestPaused') void onPaused(at, params).catch((e) => lockUnlessGone(at, 'request-check-failed', e))
  if (method === 'Target.attachedToTarget') void onFrame(source.tabId, params).catch((e) => lockUnlessGone({ tabId: source.tabId, sessionId: params.sessionId }, 'frame-check-failed', e))
  if (method === 'Target.detachedFromTarget') { goneFrames.add(params.sessionId); frameGone(params.sessionId); frameSessions.get(source.tabId)?.delete(params.sessionId) }
  if (method.startsWith('Network.')) {
    const l = tabs.get(source.tabId)?.landing
    if (l && !l.end && params.requestId === l.id) l.end = landed(method, params, filtered)
  }
  if (method === 'Page.javascriptDialogOpening') void onDialog(at, params).catch(() => {})
  if (method === 'Runtime.bindingCalled' && params.name === 'forgeByHand') void onHand(source.tabId)
  if (method === 'Page.loadEventFired' && !source.sessionId) loads.get(source.tabId)?.()
})
/**
 * The page asks "are you sure?". Saying yes sends nothing by itself: what follows is stopped like everything else, so the
 * person sees both. While the person has the wheel, they answer.
 */
async function onDialog(at, { type, message }) {
  const t = tabs.get(at.tabId)
  // While the person has the wheel, the box is shown to them and waits for their answer.
  if (t?.state === 'hands') { t.asks = { type, text: String(message).slice(0, 500) }; t.asksAt = at; return }
  if (!t) return
  t.said.push({ type, text: String(message).slice(0, 500) })
  await send(at, 'Page.handleJavaScriptDialog', { accept: type !== 'prompt' })
}

/** A real press or key of the person in a coworker's tab: they have the wheel at once, until they say they are done. */
async function onHand(tabId) {
  const t = tabs.get(tabId)
  // A part of the page that came under our own press takes it for the person's.
  if (!t?.lasting || t.ours || t.byHand || t.state === 'hands' || t.state === 'locked') return
  t.byHand = true
  // Text nobody approved stays shut in. Otherwise the person may use the page as their own.
  if (t.state === 'free') { t.state = 'hands'; await rules({ removeRuleIds: ids.all(tabId), addRules: [handsRule(tabId)] }) }
}

/** In a coworker's own browser a new window is held for a moment by the program around it. Closed in that moment, it would freeze the page that opened it. */
let popupWait = 0
export const closeWindowsAfter = (ms) => { popupWait = ms }

/** Only for wheel.js, which shows the page and passes on the person's own hands. */
const adopt = (t, tabId) => { t.kids = [...(t.kids ?? []).filter((k) => k !== tabId), tabId]; return rules({ removeRuleIds: ids.all(tabId), addRules: [handsRule(tabId)] }) }
export const forHands = { send, adopt, stateOf: (tabId) => tabs.get(tabId) }

/** What a page opens by itself does not get a window of its own: it is closed at once, and its address noted. */
async function onOpened(tabId, by, url) {
  const t = tabs.get(by)
  if (!t?.lasting || tabs.has(tabId)) return
  if (t.state === 'hands') { await adopt(t, tabId); return }
  isBornBy(tabId, by)
  t.opened.push(url || '')
  // It lives just long enough for Chrome to say that a send in it was stopped.
  await pause(Math.max(popupWait, 400))
  await chrome.tabs.remove(tabId).catch(() => {})
}
chrome.webNavigation.onCreatedNavigationTarget.addListener(({ sourceTabId, tabId, url }) => void onOpened(tabId, sourceTabId, url))
/**
 * An empty window a page opens is not told above. But Chrome also names an opener for a tab the person opens while they
 * watch the coworker's: that one has an address from the start, and it is theirs.
 */
const isEmpty = (tab) => ['', 'about:blank'].includes(tab.pendingUrl || tab.url || '')
chrome.tabs.onCreated.addListener((tab) => { if (tab.openerTabId !== undefined && isEmpty(tab)) void pause(150).then(() => onOpened(tab.id, tab.openerTabId, tab.pendingUrl ?? tab.url)).catch(() => {}) })

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId !== undefined) void lock(source.tabId, `debugger-${reason}`)
})
// Remembers every site that was ever shown in the tab: one that has gone may still have a helper running.
chrome.webNavigation.onCommitted.addListener(({ tabId, url, frameId }) => {
  const t = tabs.get(tabId)
  if (!t) return
  if (t.state === 'hands') return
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
  frameSessions.delete(tabId)
  if ((t.state === 'free' || t.state === 'hands') && !windowsMayCome(tabId)) void clear(tabId)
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
    tabs.set(g.tabId, { hosts: g.hosts, state: 'free', typed: [], blocked: [], release: null, files: [], said: [], opened: [], byHand: false })
    await lock(g.tabId, 'add-on-restarted')
  }
}

const ready = recover()
