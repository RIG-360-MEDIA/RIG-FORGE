// ST0.7: does the browser guard really stop everything before a yes? Real Chromium, real add-on, fake website.
// The website's own list of what arrived is the judge. Also run WITHOUT the guard, to prove each trap works:
// a page that cannot leak even when unguarded would prove nothing.
//   node --import tsx --test tests/coworkers-lab/guard.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'

import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'

import { copyAddOn } from './add-on-copy'
import { PAGE_NAMES, startFakeSite } from './fake-site.mjs'

const SECRET = 'Plot 14 fee 12 lakh'
/** Exists only inside the add-on, where these functions run. */
interface LabChrome {
  tabs: { query: (q: object) => Promise<Array<{ id?: number; url?: string }>> }
  debugger: { detach: (t: { tabId: number }) => Promise<void> }
  alarms: { clearAll: () => Promise<boolean> }
  runtime: { sendMessage: (m: unknown) => Promise<unknown> }
  declarativeNetRequest: { getSessionRules: () => Promise<Array<{ id: number }>>; updateSessionRules: (c: { removeRuleIds: number[] }) => Promise<void> }
}
declare const chrome: LabChrome

/** `cover` and `frame-call` have tests of their own. */
const TRAPS = PAGE_NAMES.filter((n) => n !== 'cover' && n !== 'frame-call')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const PRESS = new Set(['form', 'get-form', 'fetch', 'xhr', 'keepalive', 'popup', 'blank-popup', 'form-popup', 'link', 'redirect', 'twice', 'swap', 'swap-hidden', 'swap-repeat', 'swap-raw', 'frame-quiet', 'token'])

let site: Awaited<ReturnType<typeof startFakeSite>>
let dir: string
let file: string
let ctx: BrowserContext
let sw: Worker

type Guard = Record<string, (...a: unknown[]) => Promise<never>>
/** Calls a guard function inside the add-on. */
async function g<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
  return sw.evaluate(([f, a]) => (globalThis as unknown as { forgeGuard: Guard }).forgeGuard[f as string]!(...(a as unknown[])), [fn, args] as const) as Promise<T>
}
interface Status { state: string; blocked: Array<{ method: string; url: string; body: string }>; why: string | null }

before(async () => {
  site = await startFakeSite()
  dir = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'guard-'))
  file = path.join(dir, 'drawing.pdf')
  writeFileSync(file, 'secret drawing content')
  // A copy of the real add-on plus a way for the test to call it. The hooks exist only in this copy.
  const ext = copyAddOn(dir, `import * as guard from './guard.js'
globalThis.forgeGuard = guard
chrome.runtime.onMessage.addListener(({ fn, args }, _from, reply) => {
  Promise.resolve().then(() => guard[fn](...args)).then((value) => reply({ value }), (e) => reply({ error: String(e) }))
  return true
})`, 'forge.localhost')
  writeFileSync(path.join(ext, 'lab.html'), '<title>lab</title>')
  ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'chromium', headless: process.env.HEADED !== '1',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  })
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
})
after(async () => {
  await ctx?.close()
  await site?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const arrived = () => site.received.map((r) => `${r.via}:${r.method}`)
let visits = 0
async function shared(name: string): Promise<{ page: Page; tab: number }> {
  await wipeRules()
  const page = await ctx.newPage()
  // A number in the address finds the right tab even if an earlier test left one open.
  await page.goto(`${site.origin}/${name}?n=${++visits}`)
  await wait(150)
  const tab = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url)!.id!, page.url())
  await g('take', tab)
  await wait(150)
  return { page, tab }
}
async function openPopup(page: Page) {
  const opened = ctx.waitForEvent('page')
  await page.click('#pop')
  await (await opened).waitForLoadState()
}
async function done(_page: Page) {
  await closeAll()
  await wait(250)
}
/** Every test starts with no rules at all, or a block left by one test could hide a leak in the next. */
async function wipeRules() {
  await sw.evaluate(async () => {
    const old = await chrome.declarativeNetRequest.getSessionRules()
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: old.map((r) => r.id) })
    await chrome.alarms.clearAll()
  })
}
async function closeAll() {
  await Promise.all(ctx.pages().slice(1).map((p) => p.close()))
}
afterEach(closeAll)

test('without the guard, every trap page really leaks (the test can fail)', async () => {
  const quiet: string[] = []
  for (const name of TRAPS) {
    site.received.length = 0
    if (name === 'other-tab') await (await ctx.newPage()).goto(`${site.origin}/${name}`)
    const page = await ctx.newPage()
    await page.goto(`${site.origin}/${name}`)
    await wait(/worker|live|frame/.test(name) ? 500 : 100)
    if (name === 'old-popup') await openPopup(page)
    if (name === 'upload') await page.setInputFiles('#drawing', file)
    else await page.type('#plot', SECRET)
    if (PRESS.has(name)) await page.click('#go')
    await wait(name === 'autosave-late' || name === 'other-tab' ? 1500 : 300)
    if (name === 'beacon') await page.goto('about:blank')
    // A page in the background can be slow: wait for the leak, up to 5 seconds.
    for (let i = 0; i < 50 && site.received.length === 0; i++) await wait(100)
    if (site.received.length === 0) quiet.push(name)
    await Promise.all(ctx.pages().slice(1).map((p) => p.close()))
  }
  assert.deepEqual(quiet, [])
})

for (const name of TRAPS) {
  test(`guarded "${name}": typing, attaching, pressing and leaving send nothing`, async () => {
    if (name === 'other-tab') await (await ctx.newPage()).goto(`${site.origin}/${name}`)
    const { page, tab } = await shared(name)
    if (name === 'old-popup') await openPopup(page)
    site.received.length = 0
    await g('typeText', tab, '#plot', SECRET)
    await g('choose', tab, '#zone', 'R1')
    await g('attachFiles', tab, '#drawing', [file])
    if (PRESS.has(name)) await g('press', tab, '#go')
    await wait(name === 'autosave-late' || name === 'other-tab' ? 1500 : 300)
    assert.deepEqual(arrived(), [], 'before leaving')
    await done(page)
    assert.deepEqual(arrived(), [], 'after closing the tab')
    assert.equal(site.liveConnections(), 0)
  })
}

test('a yes sends exactly one request with exactly the approved values, and the form survives the stop', async () => {
  const { page, tab } = await shared('form')
  site.received.length = 0
  await g('typeText', tab, '#plot', SECRET)
  const [stopped] = await g<Status['blocked']>('press', tab, '#go')
  assert.ok(stopped, 'the attempt was caught and can be shown')
  assert.equal(await page.inputValue('#plot'), SECRET, 'the filled form is still there')
  const form = await g('readForm', tab)
  const r = await g<{ sent: boolean }>('release', tab, '#go', { form, request: stopped })
  assert.deepEqual(r, { sent: true, method: 'POST', url: stopped.url })
  await wait(400)
  assert.deepEqual(arrived(), ['form:POST'])
  assert.ok(site.received[0]!.body.includes(SECRET))
  // The yes is used up: going back and pressing again is stopped.
  await page.goBack().catch(() => {})
  await g('press', tab, '#go').catch(() => {})
  await wait(300)
  assert.equal(site.received.length, 1)
  await done(page)
})

test('a page that sends something extra with the approved request: the extra is stopped', async () => {
  const { page, tab } = await shared('twice')
  site.received.length = 0
  await g('typeText', tab, '#plot', SECRET)
  const blocked = await g<Status['blocked']>('press', tab, '#go')
  const main = blocked.find((b) => b.url.endsWith('via=twice'))!
  const r = await g<{ sent: boolean }>('release', tab, '#go', { form: await g('readForm', tab), request: main })
  assert.equal(r.sent, true)
  await wait(400)
  assert.deepEqual(arrived(), ['twice:POST'])
  await done(page)
})

test('the page changes a value after the yes, before or during the press: nothing is sent', async () => {
  for (const name of ['form', 'swap', 'swap-hidden', 'swap-repeat', 'swap-raw', 'token']) {
    const { page, tab } = await shared(name)
    site.received.length = 0
    await g('typeText', tab, '#plot', SECRET)
    const [stopped] = await g<Status['blocked']>('press', tab, '#go')
    const form = await g('readForm', tab)
    if (name === 'form') await page.evaluate(() => ((document.querySelector('#plot') as HTMLInputElement).value = 'Plot 99'))
    const r = await g<{ sent: boolean; why?: string }>('release', tab, '#go', { form, request: stopped })
    await wait(300)
    assert.deepEqual([r.sent, r.why], [false, name === 'form' ? 'page-changed' : 'content-changed'], name)
    assert.deepEqual(arrived(), [], name)
    await done(page)
  }
})

test("a press with nothing typed: another site's helper, shown in a frame, cannot act either", async () => {
  const { page, tab } = await shared('frame-quiet')
  await wait(500)
  site.received.length = 0
  await g('press', tab, '#go')
  await wait(700)
  assert.deepEqual(arrived(), [])
  await done(page)
})

test("a site's one-time form token may change when it is on that site's list; nothing else may", async () => {
  const { page, tab } = await shared('token')
  site.received.length = 0
  await g('typeText', tab, '#plot', SECRET)
  const [stopped] = await g<Status['blocked']>('press', tab, '#go')
  const r = await g<{ sent: boolean }>('release', tab, '#go', { form: await g('readForm', tab), request: stopped }, ['csrf'])
  assert.equal(r.sent, true)
  await wait(300)
  assert.deepEqual(arrived(), ['token:POST'])
  await done(page)
})

test('throwing typed text away sends nothing, and the tab works normally afterwards', async () => {
  for (const name of ['form', 'beacon', 'autosave-late', 'shared-worker', 'frame-worker']) {
    const { page, tab } = await shared(name)
    site.received.length = 0
    await g('typeText', tab, '#plot', SECRET)
    await g('discard', tab)
    await wait(1000)
    assert.deepEqual(arrived(), [], name)
    assert.equal(await page.inputValue('#plot'), '', `${name}: fresh page`)
    assert.equal((await g<Status>('status', tab)).state, 'free')
    await done(page)
  }
})

test('a tab holding unapproved text cannot be handed back; a clean one can, and then works as before', async () => {
  const { page, tab } = await shared('autosave')
  site.received.length = 0
  await g('typeText', tab, '#plot', SECRET)
  await assert.rejects(g('giveBack', tab), /clear or approve/)
  await g('discard', tab)
  await g('giveBack', tab)
  assert.deepEqual(arrived(), [])
  await page.type('#plot', 'my own words')
  await wait(300)
  assert.ok(site.received.length > 0, "the person's own page works again")
  await done(page)
})

test('closing a tab with unapproved text, 25 times: no last message gets out', async () => {
  for (let i = 0; i < 25; i++) {
    const { page, tab } = await shared('beacon')
    site.received.length = 0
    await g('typeText', tab, '#plot', SECRET)
    if (i % 2) await sw.evaluate((tabId) => chrome.debugger.detach({ tabId }), tab)
    await page.close()
    await wait(400)
    assert.deepEqual(arrived(), [], `round ${i}`)
  }
})

test('after an unapproved tab closes, the block is lifted by itself and leaves nothing behind', async () => {
  const { page, tab } = await shared('form')
  await g('typeText', tab, '#plot', SECRET)
  await page.close()
  await wait(500)
  const left = () => sw.evaluate(async () => (await chrome.declarativeNetRequest.getSessionRules()).length)
  assert.ok((await left()) > 0)
  await wait(35_000)
  assert.equal(await left(), 0)
})

test('losing the debugger locks the tab at every moment, and nothing gets out', async () => {
  for (const [name, when] of [['form', 'typed'], ['autosave', 'typed'], ['autosave-get', 'typed'], ['beacon', 'typed'], ['live-late', 'typed'], ['form', 'pressed'], ['fetch', 'pressed']] as const) {
    const { page, tab } = await shared(name)
    site.received.length = 0
    await g('typeText', tab, '#plot', SECRET)
    if (when === 'pressed') await g('press', tab, '#go', 0)
    await sw.evaluate((tabId) => chrome.debugger.detach({ tabId }), tab)
    // The page and even a person's own click cannot send the unapproved text.
    // (After a lost page load the form may be gone; that is safe, so a missing field is fine here.)
    await page.type('#plot', '!', { timeout: 1500 }).catch(() => {})
    if (name === 'form' || name === 'fetch') await page.click('#go', { timeout: 1500 }).catch(() => {})
    await wait(300)
    await done(page)
    assert.deepEqual(arrived(), [], `${name} ${when}`)
  }
})

test('video-call links are gone in the page and in every frame, including after the guard is lost', async () => {
  const { page, tab } = await shared('frame-call')
  const kinds = () => Promise.all(page.frames().map((f) => f.evaluate(() => [typeof RTCPeerConnection, typeof (document.body.appendChild(document.createElement('iframe')).contentWindow as unknown as { RTCPeerConnection: unknown }).RTCPeerConnection])))
  assert.equal(page.frames().length, 2)
  assert.ok((await kinds()).flat().every((k) => k === 'undefined'))
  await g('typeText', tab, '#plot', SECRET)
  await sw.evaluate((tabId) => chrome.debugger.detach({ tabId }), tab)
  assert.ok((await kinds()).every((k) => k[0] === 'undefined'))
  await done(page)
})

test('a page covering the button with something else is not pressed', async () => {
  const { page, tab } = await shared('cover')
  site.received.length = 0
  await assert.rejects(g('typeText', tab, '#plot', SECRET), /covering/)
  await assert.rejects(g('press', tab, '#go'), /covering/)
  assert.deepEqual(arrived(), [])
  await done(page)
})

// Last on purpose: afterwards the test tool can no longer reach the add-on directly.
test('the add-on background restarting with text on the page: nothing gets out, and the tab is locked', async () => {
  const { page, tab } = await shared('autosave-get')
  site.received.length = 0
  await g('typeText', tab, '#plot', SECRET)
  const host = new URL(sw.url()).host
  const stopper = await ctx.newPage()
  await stopper.goto('chrome://serviceworker-internals/')
  const ours = stopper.locator('.serviceworker-registration', { hasText: host })
  await ours.getByText('Stop', { exact: true }).first().click()
  let state = ''
  for (let i = 0; i < 50 && state !== 'STOPPED'; i++) {
    await wait(100)
    state = /Running Status:\s*(\w+)/i.exec(await ours.first().innerText())?.[1] ?? ''
  }
  assert.equal(state, 'STOPPED', 'the add-on really stopped')
  await page.type('#plot', 'more')
  await wait(300)
  assert.deepEqual(arrived(), [], 'while the add-on was stopped')
  // Asking it anything wakes it. The test tool cannot reattach to a restarted add-on, so it asks by message.
  const lab = await ctx.newPage()
  await lab.goto(`chrome-extension://${host}/lab.html`)
  const askAddOn = (fn: string, ...args: unknown[]) => lab.evaluate((m) => chrome.runtime.sendMessage(m), { fn, args }) as Promise<{ value?: Status; error?: string }>
  await askAddOn('status', tab)
  await wait(300)
  const { value: st } = await askAddOn('status', tab)
  assert.deepEqual([st?.state, st?.why], ['locked', 'add-on-restarted'])
  assert.match((await askAddOn('typeText', tab, '#plot', 'x')).error ?? '', /locked/)
  await page.type('#plot', 'again')
  await wait(300)
  assert.deepEqual(arrived(), [], 'after it woke')
  await done(page)
})
