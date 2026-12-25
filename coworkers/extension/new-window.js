/**
 * A page may send from a window of its own: it opens one, and posts a form into it by a script. That window is no tab of ours,
 * so no rule of the guarded tab holds there. While a press of ours is under way, and until every window it opened is gone,
 * nothing that changes something leaves this site in any tab that was not open before. The person's other tabs go on.
 */
import { ask, send } from './ask.js'
import { ids, newWindowRule } from './rules.js'

/** A press lets a page open windows for about five seconds. */
const LASTS_MS = 6_000
const BLOCKED = 'net::ERR_BLOCKED_BY_CLIENT'
/** tabId -> { until, born: windows it opened, told: what to do with a send that was stopped there, timer } */
const pressed = new Map()

/** Before every press of ours. `told` hears the address of a send that was stopped in a new window. */
export async function shutNewWindows(tabId, hosts, told) {
  const p = pressed.get(tabId) ?? { born: new Set(), told, timer: 0, until: 0 }
  clearTimeout(p.timer)
  p.until = Date.now() + LASTS_MS
  pressed.set(tabId, p)
  const before = (await chrome.tabs.query({})).map((t) => t.id).filter((id) => id !== undefined && !p.born.has(id))
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids.newWindow(tabId), addRules: [newWindowRule(tabId, hosts, before)] })
  p.timer = setTimeout(() => void look(tabId, p), LASTS_MS)
}

async function look(tabId, p) {
  for (const id of p.born) if (!(await chrome.tabs.get(id).catch(() => null))) p.born.delete(id)
  if (pressed.get(tabId) !== p || Date.now() < p.until) return
  if (p.born.size > 0) { p.timer = setTimeout(() => void look(tabId, p), 500); return }
  pressed.delete(tabId)
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids.newWindow(tabId) })
}

/** This window came from that tab. It is closed soon, and until then it counts as new, also for the next press. */
export const isBornBy = (tabId, by) => pressed.get(by)?.born.add(tabId)
/** Is something a press of ours began perhaps still on its way? */
export const windowsMayCome = (tabId) => pressed.has(tabId)
/** Before a tab is given back: what our last press began has ended. */
export async function windowsAreGone(tabId, most = 10_000) {
  for (const end = Date.now() + most; pressed.has(tabId) && Date.now() < end;) await new Promise((r) => setTimeout(r, 100))
}

chrome.webNavigation.onErrorOccurred.addListener(({ tabId, frameId, url, error }) => {
  if (frameId !== 0 || error !== BLOCKED || !/^https?:/.test(url)) return
  for (const p of pressed.values()) if (p.born.has(tabId)) p.told(url)
})

/**
 * In the page's own world, for the time of one press: a form that would go into another window goes into this one, where it is
 * stopped, shown and, after a yes, sent. A page that gets round this still meets the rule above.
 */
function sameWindow() {
  const w = this.defaultView, forms = w.HTMLFormElement.prototype, { submit, requestSubmit } = forms
  const here = (f, b) => { if (f?.target) f.setAttribute('target', '_self'); b?.removeAttribute?.('formtarget') }
  const mine = { submit() { here(this); return submit.call(this) }, requestSubmit(...a) { here(this, a[0]); return requestSubmit.apply(this, a) } }
  const last = (e) => here(e.target, e.submitter)
  Object.assign(forms, mine)
  for (const early of [true, false]) w.addEventListener('submit', last, early)
  return () => {
    if (forms.submit === mine.submit) forms.submit = submit
    if (forms.requestSubmit === mine.requestSubmit) forms.requestSubmit = requestSubmit
    for (const early of [true, false]) w.removeEventListener('submit', last, early)
  }
}

/** tabId -> takes it out of the page again. Never two on top of each other: the page is left as it was. */
const kept = new Map()
/** A script may send a moment after the press. */
const KEEP_MS = 5_000
async function letGo(tabId, only) {
  const undo = kept.get(tabId)
  if (!undo || (only && undo !== only)) return
  kept.delete(tabId)
  await undo()
}

/** Puts it in the part of the page that is pressed. */
export async function keepInWindow(tabId, frame, world) {
  await letGo(tabId)
  const call = (objectId, code) => ask(frame.at, 'Runtime.callFunctionOn', { objectId, functionDeclaration: code })
  try {
    const { executionContextId } = await ask(frame.at, 'Page.createIsolatedWorld', { frameId: frame.id, worldName: world })
    const { result } = await ask(frame.at, 'Runtime.evaluate', { expression: 'document', contextId: executionContextId })
    const { node } = await ask(frame.at, 'DOM.describeNode', { objectId: result.objectId })
    const { object } = await ask(frame.at, 'DOM.resolveNode', { backendNodeId: node.backendNodeId })
    const undo = (await call(object.objectId, sameWindow.toString())).result
    const back = () => send(frame.at, 'Runtime.callFunctionOn', { objectId: undo.objectId, functionDeclaration: 'function () { this() }' }).catch(() => {})
    kept.set(tabId, back)
    setTimeout(() => void letGo(tabId, back), KEEP_MS)
  } catch { /* the page moved on: then the rule alone stands */ }
}
