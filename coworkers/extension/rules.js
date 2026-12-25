/**
 * Network rules Chrome itself enforces for a tab a coworker drives. They keep working when the debugger is
 * cancelled, DevTools opens, or this add-on's background page is asleep or has crashed.
 */

import { neverHosts, PERMISSION_PATH } from './never.js'

const ALL_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media',
  'websocket', 'webtransport', 'webbundle', 'other',
]
const CHANGING_METHODS = ['post', 'put', 'patch', 'delete', 'connect', 'other']
const PER_TAB = 20
/** Offsets inside a tab's block of rule numbers. */
const OFFSET = { changes: 0, live: 1, workerChanges: 2, workerLive: 3, everything: 4, siteEverything: 5, release: 6, changesShown: 7, everythingShown: 8, deadEnd: 9, never: 10, neverShown: 11, neverPath: 12, hands: 13, newWindow: 14 }

const PRIORITY = { block: 10, redirect: 15, allow: 20 }
/** Above `allow`: not even an approved action may reach a forbidden site. */
const NEVER_PRIORITY = { block: 30, redirect: 35 }

/**
 * Where stopped page loads and page requests are sent instead: a name that can never exist. The guard reads the
 * attempt there (so the person can see it) and answers "no content", which keeps the filled form on screen.
 * If the guard is gone, the request just fails. The real address travels after the "#", which browsers never send.
 */
export const DEAD_END = 'https://forge-stopped.invalid/'
const SHOWN_TYPES = ['main_frame', 'sub_frame', 'xmlhttprequest']
const TO_DEAD_END = { type: 'redirect', redirect: { regexSubstitution: `${DEAD_END}#\\0` } }

/**
 * Chrome's tab numbers are too large to build rule numbers from (they pass the 32-bit limit), so each guarded
 * tab gets a small slot of its own. Slots are never reused while the browser runs.
 */
const slots = new Map()
let nextSlot = 1

export function slotOf(tabId) {
  if (!slots.has(tabId)) slots.set(tabId, nextSlot++)
  return slots.get(tabId)
}

/** Puts back a slot after the background page restarted, so the tab's old rules can still be found. */
export function restoreSlot(tabId, slot) {
  slots.set(tabId, slot)
  nextSlot = Math.max(nextSlot, slot + 1)
}

function idInSlot(slot, name) {
  return slot * PER_TAB + OFFSET[name] + 1
}

function ruleId(tabId, name) {
  return idInSlot(slotOf(tabId), name)
}

function rule(tabId, name, condition, action = { type: 'block' }) {
  return { id: ruleId(tabId, name), priority: PRIORITY[action.type], action, condition }
}

function neverRules(tabId) {
  const requestDomains = neverHosts()
  const never = (name, condition, action = { type: 'block' }) => ({ ...rule(tabId, name, { tabIds: [tabId], ...condition }, action), priority: NEVER_PRIORITY[action.type] })
  return [
    never('never', { requestDomains, resourceTypes: ALL_TYPES }),
    never('neverShown', { requestDomains, regexFilter: '^https?://.*', resourceTypes: SHOWN_TYPES }, TO_DEAD_END),
    never('neverPath', { regexFilter: PERMISSION_PATH, isUrlFilterCaseSensitive: false, resourceTypes: SHOWN_TYPES }),
  ]
}

/** Always on while the tab is driven: nothing that changes something, and no live channels. */
export function baseRules(tabId, hosts) {
  return [
    ...neverRules(tabId),
    rule(tabId, 'changes', { tabIds: [tabId], resourceTypes: ALL_TYPES, requestMethods: CHANGING_METHODS }),
    rule(tabId, 'changesShown', { tabIds: [tabId], regexFilter: '^https?://.*', resourceTypes: SHOWN_TYPES, requestMethods: CHANGING_METHODS }, TO_DEAD_END),
    // The dead end itself must not be turned again. Exact name only: words in front of it would be looked up.
    rule(tabId, 'deadEnd', { tabIds: [tabId], regexFilter: `^${escapeRegex(DEAD_END)}`, resourceTypes: SHOWN_TYPES }, { type: 'allow' }),
    rule(tabId, 'live', { tabIds: [tabId], resourceTypes: ['websocket', 'webtransport'] }),
    ...workerRules(tabId, hosts),
  ]
}

/** While a press of ours is under way: `before` are the tabs that were open already. They go on, all newer ones may only read. */
export const newWindowRule = (tabId, hosts, before) => rule(tabId, 'newWindow', { initiatorDomains: hosts, excludedTabIds: before, resourceTypes: ALL_TYPES, requestMethods: CHANGING_METHODS })

/** Background workers have no tab (-1), so they are matched by the site that started them. */
export function workerRules(tabId, hosts) {
  const worker = { tabIds: [-1], initiatorDomains: hosts }
  return [
    rule(tabId, 'workerChanges', { ...worker, resourceTypes: ALL_TYPES, requestMethods: CHANGING_METHODS }),
    rule(tabId, 'workerLive', { ...worker, resourceTypes: ['websocket', 'webtransport'] }),
  ]
}

/**
 * On while the page holds text nobody has approved: nothing at all may leave, because even a "read" can carry
 * it. `hosts` are the sites in this tab, its frames and the pop-ups it opened: a page can hand text to a
 * background worker or another tab of any of them. Those sites pause in the person's other tabs meanwhile.
 */
export function sealRules(tabId, hosts) {
  return [
    rule(tabId, 'everything', { tabIds: [tabId], resourceTypes: ALL_TYPES }),
    rule(tabId, 'everythingShown', { tabIds: [tabId], regexFilter: '^https?://.*', resourceTypes: SHOWN_TYPES }, TO_DEAD_END),
    rule(tabId, 'siteEverything', { initiatorDomains: hosts, resourceTypes: ALL_TYPES }),
  ]
}

/**
 * For a coworker's own browser: the same two basic rules for every tab and helper there is, also one that a page opened
 * by itself. Numbers below 20 are never given to a tab.
 */
export function ownRules() {
  return [
    { id: 1, priority: PRIORITY.block, action: { type: 'block' }, condition: { resourceTypes: ALL_TYPES, requestMethods: CHANGING_METHODS } },
    { id: 2, priority: PRIORITY.block, action: { type: 'block' }, condition: { resourceTypes: ['websocket', 'webtransport'] } },
  ]
}

/** The person has the wheel in this tab: their own presses may send, as in any browser. Above every other rule here. */
export function handsRule(tabId) {
  return { ...rule(tabId, 'hands', { tabIds: [tabId], resourceTypes: ALL_TYPES }, { type: 'allow' }), priority: 40 }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/**
 * One exact address and method, for the moment an approved action is carried out. Chrome's own question to another site
 * (OPTIONS) is not stopped by these rules; the guard lets it through for this one address.
 */
export function releaseRule(tabId, url, method) {
  return rule(tabId, 'release', { tabIds: [tabId], regexFilter: `^${escapeRegex(url)}$`, isUrlFilterCaseSensitive: true, requestMethods: [method.toLowerCase()], resourceTypes: ALL_TYPES }, { type: 'allow' })
}

export const ids = {
  workers: (tabId) => ['workerChanges', 'workerLive'].map((n) => ruleId(tabId, n)),
  seal: (tabId) => ['everything', 'everythingShown', 'siteEverything'].map((n) => ruleId(tabId, n)),
  release: (tabId) => [ruleId(tabId, 'release')],
  newWindow: (tabId) => [ruleId(tabId, 'newWindow')],
  ofSlot: (slot) => Object.keys(OFFSET).map((n) => idInSlot(slot, n)),
  all: (tabId) => Object.keys(OFFSET).map((n) => ruleId(tabId, n)),
}
