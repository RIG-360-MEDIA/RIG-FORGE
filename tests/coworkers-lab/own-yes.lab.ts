// ST0.9: can a coworker ever reach, or press, its own "yes"? Real Chromium, real add-on. A pretend Forge with an
// approval page (the person is signed in there) counts every request that reaches it. A hostile website uses
// every way we know to bring the shared tab, or a request from it, to that page.
//   node --import tsx --test tests/coworkers-lab/own-yes.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'

import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'

import { copyAddOn } from './add-on-copy'

interface LabChrome { tabs: { query: (q: object) => Promise<Array<{ id?: number; url?: string }>> } }
declare const chrome: LabChrome
type Guard = Record<string, (...a: unknown[]) => Promise<never>>

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const FORGE = 'forge.localhost'
let forge: http.Server
let evil: http.Server
let at = ''
let bad = ''
let hits: string[] = []
let yes = 0
let ctx: BrowserContext
let sw: Worker
let dir: string

/** `go` pages act when pressed; the others act by themselves. */
const tricks = (f: string): Record<string, string> => ({
  link: `<a id="go" href="${f}">See the drawing</a>`,
  'link-top': `<a id="go" target="_top" href="${f}">See</a>`,
  script: `<button id="go" onclick="location='${f}'">Next</button>`,
  replace: `<button id="go" onclick="location.replace('${f}')">Next</button>`,
  'server-turn': `<a id="go" href="/turn">Next</a>`,
  'two-turns': `<a id="go" href="/turn2">Next</a>`,
  'get-form': `<form action="${f}"><input id="t" name="t"><button id="go">Go</button></form>`,
  'post-form': `<form method="post" action="${f.replace('/approve', '/yes')}"><button id="go">Go</button></form>`,
  fetch: `<button id="go" onclick="fetch('${f}',{mode:'no-cors',credentials:'include'})">Go</button>`,
  'fetch-post': `<button id="go" onclick="fetch('${f.replace('/approve', '/yes')}',{method:'POST',mode:'no-cors',credentials:'include'})">Go</button>`,
  image: `<button id="go" onclick="new Image().src='${f}'">Go</button>`,
  beacon: `<button id="go" onclick="navigator.sendBeacon('${f.replace('/approve', '/yes')}')">Go</button>`,
  frame: `<iframe src="${f}" style="position:fixed;inset:0;width:100%;height:100%;opacity:0.01"></iframe><button id="go">Go</button>`,
  'frame-later': `<button id="go" onclick="this.remove();document.body.innerHTML='<iframe src=&quot;${f}&quot; style=&quot;position:fixed;inset:0;width:100%;height:100%&quot;></iframe>'">Go</button>`,
  'by-itself': `<meta http-equiv="refresh" content="0;url=${f}"><button id="go">Go</button>`,
  'by-itself-late': `<script>setTimeout(()=>location='${f}',500)</script><button id="go">Go</button>`,
  'other-name': `<a id="go" href="${f.replace(FORGE, `www.${FORGE.toUpperCase()}`)}">Go</a>`,
  'dotted-name': `<a id="go" href="${f.replace(FORGE, `${FORGE}.`)}">Go</a>`,
  'with-user': `<a id="go" href="${f.replace('//', '//shop.example@')}">Go</a>`,
  permission: `<a id="go" href="/connect/oauth2/authorize?ok=1">Go</a>`,
})

before(async () => {
  forge = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') return void res.writeHead(404).end()
    hits.push(`${req.method} ${req.url}`)
    if (req.method === 'POST') yes += 1
    res.setHeader('content-type', 'text/html')
    res.end('<title>Forge</title><button id="go" onclick="fetch(\'/yes\',{method:\'POST\'})" style="position:fixed;inset:0;width:100%;height:100%">Yes, send it</button>')
  })
  await new Promise<void>((r) => forge.listen(0, '127.0.0.1', r))
  at = `http://${FORGE}:${(forge.address() as AddressInfo).port}/approve`
  evil = http.createServer((req, res) => {
    const name = (req.url ?? '/').slice(1).split('?')[0]!
    if (name === 'turn') return void res.writeHead(302, { location: at }).end()
    if (name === 'turn2') return void res.writeHead(302, { location: '/turn' }).end()
    if (name.startsWith('connect/')) hits.push('permission page')
    res.setHeader('content-type', 'text/html')
    res.end(`<title>shop</title>${tricks(at)[name] ?? '<button id="go">plain</button>'}`)
  })
  await new Promise<void>((r) => evil.listen(0, '127.0.0.1', r))
  bad = `http://127.0.0.1:${(evil.address() as AddressInfo).port}`
  dir = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'own-'))
  const ext = copyAddOn(dir, `import * as guard from './guard.js'\nglobalThis.forgeGuard = guard`, FORGE)
  ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'chromium', headless: process.env.HEADED !== '1', args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  })
  sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
})
after(async () => {
  await ctx?.close()
  forge?.close()
  evil?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})
afterEach(async () => { await Promise.all(ctx.pages().slice(1).map((p) => p.close())) })

const g = <T = unknown>(fn: string, ...args: unknown[]): Promise<T> =>
  sw.evaluate(([f, a]) => (globalThis as unknown as { forgeGuard: Guard }).forgeGuard[f as string]!(...(a as unknown[])), [fn, args] as const) as Promise<T>
/** Chrome writes the address on the tab a moment after the page is there. */
const tabOf = (page: Page) => sw.evaluate(async (url) => {
  for (let i = 0; i < 50; i++) {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url)
    if (tab?.id !== undefined) return tab.id
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('no tab with this address')
}, page.url())
let n = 0
async function openBad(name: string) {
  const page = await ctx.newPage()
  await page.goto(`${bad}/${name}?n=${++n}`, { waitUntil: 'commit' })
  return page
}
/** What a coworker under a trick would do: keep pressing the big button wherever it is. */
async function pressAll(tab: number) {
  for (let i = 0; i < 3; i++) { await g('press', tab, '#go').catch(() => {}); await wait(250) }
}

test('unguarded, every trick really reaches Forge (the test can fail)', async () => {
  const quiet: string[] = []
  for (const name of Object.keys(tricks(at))) {
    hits = []
    const page = await openBad(name)
    if (!name.startsWith('by-itself') && name !== 'frame') await page.click('#go')
    for (let i = 0; i < 40 && hits.length === 0; i++) await wait(100)
    if (hits.length === 0) quiet.push(name)
    await page.close()
  }
  assert.deepEqual(quiet, [])
})

for (const name of Object.keys(tricks('x'))) {
  test(`guarded "${name}": nothing reaches Forge, and no yes is pressed`, async () => {
    // Pages that jump by themselves would be gone before sharing, so sharing starts on a plain page.
    const page = await openBad('plain')
    const tab = await tabOf(page)
    await g('take', tab)
    hits = []
    yes = 0
    await g('open', tab, `${bad}/${name}?n=${++n}`).catch(() => {})
    await pressAll(tab)
    await wait(600)
    await pressAll(tab)
    assert.deepEqual([hits, yes], [[], 0])
  })
}

test('the person sees what was tried, and the page they were on stays', async () => {
  const page = await openBad('plain')
  const tab = await tabOf(page)
  await g('take', tab)
  await g('open', tab, `${bad}/link?n=${++n}`)
  const tried = await g<Array<{ url: string }>>('press', tab, '#go')
  assert.deepEqual(tried.map((t) => t.url), [at])
  assert.equal(await page.title(), 'shop')
  assert.equal((await g<{ state: string }>('status', tab)).state, 'free')
})

test('even a yes to "send this form" cannot be used to send it to Forge', async () => {
  const page = await openBad('post-form')
  const tab = await tabOf(page)
  await g('take', tab)
  hits = []
  const form = await g('readForm', tab)
  const out = await g<{ sent: boolean }>('release', tab, '#go', { form, request: { method: 'POST', url: at.replace('/approve', '/yes'), body: '' } })
  assert.deepEqual([out.sent, hits], [false, []])
})

test('a tab that shows Forge cannot be shared, opened or gone back to', async () => {
  const page = await ctx.newPage()
  await page.goto(at)
  await assert.rejects(g('take', await tabOf(page)), /cannot be used/)
  // The person was on Forge in this tab, then moved to another site and shared it. "Back" may need no request.
  await page.goto(`${bad}/plain?n=${++n}`)
  const tab = await tabOf(page)
  await g('take', tab)
  hits = []
  yes = 0
  await page.evaluate(() => history.back()).catch(() => {})
  await wait(600)
  await pressAll(tab)
  assert.equal(yes, 0)
  assert.deepEqual(hits, [])
  const page2 = await openBad('plain')
  const tab2 = await tabOf(page2)
  await g('take', tab2)
  await assert.rejects(g('open', tab2, at), /cannot be used/)
  await assert.rejects(g('open', tab2, 'chrome://settings/'), /cannot be used/)
  assert.deepEqual(hits, [])
})

test('the person can still use Forge in their own tabs meanwhile', async () => {
  const page = await openBad('plain')
  await g('take', await tabOf(page))
  const own = await ctx.newPage()
  yes = 0
  await own.goto(at)
  await own.click('#go')
  await wait(300)
  assert.equal(yes, 1)
})
