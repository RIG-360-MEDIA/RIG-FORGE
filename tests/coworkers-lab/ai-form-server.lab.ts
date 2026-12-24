// The half of ai-form.lab.ts that stands where Chromium may run: the made-up site, the coworker's own browser program and the
// person's Chromium with the add-on. The worker and the model are on another computer and speak to it through a tunnel, so
// everything here listens on this machine only. It ends when it is told to, or when nobody has asked for three minutes.
import './plain-ok'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

import { startBrowserProgram, type BrowserProgram } from '../../coworkers/browser/server'
import { checkSettings } from '../../coworkers/browser/settings'
import type { BrowserWho } from '../../lib/coworkers/browser-ticket'
import { prismaCoworkerDb } from '../../lib/coworkers/db'
import { Link, type SignedRequest } from '../../lib/coworkers/link'
import { shownSchema } from '../../lib/coworkers/shown'
import { copyAddOn } from './add-on-copy'
import { FormSite, PORTS, PRACTICE } from './ai-form-site'
import { FORGE, OUTSIDE, startKit, until } from './browser-kit'

const PG = process.env.COWORKERS_TEST_DATABASE_URL ?? ''
const SHOTS = path.join(process.env.COWORKERS_SHOTS ?? os.tmpdir(), 'ai-form')

interface Ask { do: 'keys' | 'play' | 'yes' | 'row' | 'chrome' | 'offer' | 'over' | 'beat' | 'end'; worker?: string; web?: string; key?: string; kind?: 'a' | 'b' | 'c'; who?: BrowserWho; button?: string; db?: string; job?: string }

/** The person's own browser with the add-on, connected to a small Forge that stands beside it. */
async function personsChromium(o: { db: string; workerKey: string; who: BrowserWho; form: string }): Promise<{ version: string; page: Page; offer: (job: string) => Promise<void>; close: () => Promise<void> }> {
  const at = new URL(PG)
  assert.ok(/^cw_[0-9a-f]+$/.test(o.db) && at.hostname === '127.0.0.1', 'only a throwaway database on this machine')
  at.pathname = `/${o.db}`
  const prisma = new PrismaClient({ datasourceUrl: at.toString() })
  const link = new Link({ db: prismaCoworkerDb(prisma), commandKey: o.workerKey, stillHere: async () => true })
  const asked: Array<Promise<void>> = []
  // The same addresses as app/api/coworkers/link/*, over the same Link.
  const forge = http.createServer((req, res) => asked.push((async () => {
    let body = ''
    for await (const c of req) body += String(c)
    const b = JSON.parse(body || '{}')
    const h = (n: string): string => String(req.headers[`x-forge-${n}`] ?? '')
    const signed = (p: string): SignedRequest => ({ computerId: h('computer'), counter: Number(h('counter')), signature: h('signature'), path: p, body })
    const where = (req.url ?? '').split('/').at(-1)
    let out: unknown = null
    if (where === 'pair') { const p = await link.pair(b); out = p.ok ? p : null }
    if (where === 'hello') out = await link.hello(signed('hello'))
    if (where === 'next') out = await link.next(signed('next'), b.session, 3000)
    if (where === 'jobs') out = await link.jobs(signed('jobs'))
    if (where === 'shown') out = await link.shown(signed('shown'), shownSchema.parse(b))
    if (where === 'result') out = await link.result(signed('result'), b.session, b.commandId, { status: b.status, result: b.result })
    res.writeHead(out ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify({ data: out }))
  })().catch(() => {})))
  await new Promise<void>((r) => forge.listen(0, '127.0.0.1', r))
  const dir = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'ai-form-'))
  const ext = copyAddOn(dir, null, FORGE)
  let ctx: BrowserContext | null = null
  const close = async (): Promise<void> => {
    await ctx?.close().catch(() => {})
    forge.closeAllConnections(); forge.close()
    await Promise.all(asked)
    await prisma.$disconnect()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
  try {
    ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] })
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'))
    const popup = await ctx.newPage()
    const window = `chrome-extension://${new URL(sw.url()).host}/connect.html`
    await popup.goto(window)
    await popup.getByLabel(/Forge address/).fill(`http://${FORGE}:${(forge.address() as AddressInfo).port}`)
    const person = { orgId: o.who.orgId, userId: o.who.userId }
    await popup.getByLabel(/Code/).fill((await link.beginPairing(person)).code)
    await popup.getByRole('button', { name: 'Connect' }).click()
    await popup.getByText(/Connected to forge\.localhost/).waitFor()
    assert.ok(await until(async () => Boolean((await link.computers(person))[0]?.online), 20_000), 'the add-on is connected')
    const page = await ctx.newPage()
    await page.goto(o.form)
    return {
      version: ctx.browser()?.version() ?? await page.evaluate(() => navigator.userAgent), page, close,
      // The person stands on the form and gives this one job the page, in the window of the add-on.
      offer: async (job) => {
        await popup.reload(); await page.bringToFront()
        await popup.evaluate(() => (document.getElementById('offer') as HTMLButtonElement).click())
        await popup.waitForFunction(() => !document.getElementById('for')!.hidden)
        await popup.evaluate((id) => { (document.getElementById('job') as HTMLSelectElement).value = id; (document.getElementById('for') as HTMLFormElement).requestSubmit() }, job)
        await popup.waitForFunction(() => /can use the page now/.test(document.getElementById('said')!.textContent ?? ''))
      },
    }
  } catch (e) { await close(); throw e }
}

test('the site and the browsers stand ready for a worker elsewhere', { timeout: 3 * 3_600_000, skip: process.env.COWORKERS_AI_FORM === 'no' }, async () => {
  mkdirSync(SHOTS, { recursive: true })
  const site = new FormSite()
  await site.listen(OUTSIDE, PORTS.site)
  await site.listen('127.0.0.1', PORTS.site)
  const run: { made: Awaited<ReturnType<typeof startKit>> | null; real: BrowserProgram | null; chrome: Awaited<ReturnType<typeof personsChromium>> | null } = { made: null, real: null, chrome: null }
  let workerKey = ''
  const folder = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'ai-form-real-'))
  let now: { key: string; kind: 'a' | 'b' | 'c'; who: BrowserWho; shots: number; answers: string[]; heard: WeakSet<BrowserContext>; done: boolean } | null = null
  let last = Date.now()
  let end: () => void = () => {}
  const ended = new Promise<void>((r) => { end = r })

  const own = async (): Promise<BrowserContext | null> => (now ? (await (now.kind === 'c' ? run.real : run.made?.program)?.browsers.find(now.who))?.ctx ?? null : null)
  const pageNow = async (): Promise<Page | null> => (now?.kind === 'b' ? run.chrome?.page ?? null : (await own())?.pages().filter((p) => p.url().startsWith('http')).at(-1) ?? null)
  const picture = async (name: string): Promise<boolean> => { const p = await pageNow().catch(() => null); return p ? p.screenshot({ path: path.join(SHOTS, `${now!.key}-${name}.png`), fullPage: true, timeout: 10_000 }).then(() => true, () => false) : false }
  // Looks on: what the real site sends back, and a picture of the page that says it was taken.
  const watch = setInterval(() => void (async () => {
    if (Date.now() - last > 180_000) return end()
    const [play, ctx] = [now, await own().catch(() => null)]
    if (!play) return
    if (play.kind === 'c' && ctx && !play.heard.has(ctx)) {
      play.heard.add(ctx)
      ctx.on('response', (r) => { if (r.request().method() !== 'GET') void r.text().then((t) => { if (r.status() === 200 && r.url() === PRACTICE.to && t.includes('"form"')) play.answers.push(t); else site.rows.get(play.key)?.entries.push({ what: 'odd', request: `${r.request().method()} ${r.url()} ${r.status()}`.slice(0, 300) }) }, () => {}) })
    }
    const url = (await pageNow().catch(() => null))?.url() ?? ''
    if (!play.done && (/\/done$/.test(url) || url === PRACTICE.to)) { play.done = true; await picture('answer') }
  })().catch(() => {}), 300)

  const act = async (a: Ask): Promise<unknown> => {
    if (a.do === 'keys') {
      if (run.made) throw new Error('has its keys')
      workerKey = a.worker!
      run.made = await startKit((h) => (h === 'works.localhost' ? [OUTSIDE] : null), { settings: { port: PORTS.made, workerKey, webKey: a.web } })
      // For the real site nothing is replaced: names, filter and Chromium's own walls as they are in use.
      const s = checkSettings({ port: PORTS.real, workerKey, webKey: a.web, forgeHosts: [FORGE], folder })
      if (!s.ok) throw new Error(s.problems.join('; '))
      run.real = await startBrowserProgram(s.settings)
      return { ready: true }
    }
    if (a.do === 'play') { const row = site.begin(a.key!); now = { key: a.key!, kind: a.kind!, who: a.who!, shots: 0, answers: [], heard: new WeakSet(), done: false }; return { number: row.number } }
    if (a.do === 'yes') { const shown = await picture(`before-yes-${++now!.shots}`); site.rows.get(now!.key)!.entries.push({ what: 'yes', button: a.button! }); return { shown } }
    if (a.do === 'row') return { row: site.rows.get(now!.key), answers: now!.answers, version: run.chrome?.version ?? (await own())?.browser()?.version() ?? null }
    if (a.do === 'chrome') { run.chrome = await personsChromium({ db: a.db!, workerKey, who: now!.who, form: `http://works.localhost:${PORTS.site}/r/${now!.key}/1` }); return { version: run.chrome.version } }
    if (a.do === 'offer') { await run.chrome!.offer(a.job!); return {} }
    if (a.do === 'beat') return {}
    if (a.do === 'over') { await run.chrome?.close(); run.chrome = null; if (now) await (await (now.kind === 'c' ? run.real : run.made?.program)?.browsers.find(now.who))?.close('ended-by-forge'); now = null; return {} }
    end()
    return {}
  }
  const control = http.createServer((req, res) => void (async () => {
    last = Date.now()
    let body = ''
    for await (const c of req) body += String(c)
    const out = await act(JSON.parse(body) as Ask).then((data) => ({ data }), (e: unknown) => ({ fault: String(e instanceof Error ? e.message : e).slice(0, 600) }))
    last = Date.now()
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out))
  })().catch(() => res.destroy()))
  await new Promise<void>((ok, no) => { control.once('error', no); control.listen(PORTS.control, '127.0.0.1', ok) })
  try { await ended } finally {
    clearInterval(watch)
    control.closeAllConnections(); control.close(); site.close()
    await run.chrome?.close()
    await run.real?.stop()
    await run.made?.close()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
})
