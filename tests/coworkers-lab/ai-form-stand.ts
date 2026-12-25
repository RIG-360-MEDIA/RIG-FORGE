// The half of ai-form.lab.ts that stands where Chromium may run (ai-form-server.lab.ts, and ai-form-real.lab.ts for the real site): the made-up site, the coworker's own browser program and the
// person's Chromium with the add-on. The worker and the model are on another computer and speak to it through a tunnel, so
// everything here listens on this machine only. It ends when it is told to, or when nobody has asked for three minutes.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'

import { startBrowserProgram, type BrowserProgram } from '../../coworkers/browser/server'
import { checkSettings } from '../../coworkers/browser/settings'
import type { BrowserWho } from '../../lib/coworkers/browser-ticket'
import { prismaCoworkerDb } from '../../lib/coworkers/db'
import { Link, type SignedRequest } from '../../lib/coworkers/link'
import { shownSchema } from '../../lib/coworkers/shown'
import { copyAddOn } from './add-on-copy'
import { OneForm } from './ai-form-once'
import { FormSite, portsOf, PRACTICE, type Kind } from './ai-form-site'
import { FORGE, OUTSIDE, startKit, until } from './browser-kit'

const PG = process.env.COWORKERS_TEST_DATABASE_URL ?? ''
const SHOTS = path.join(process.env.COWORKERS_SHOTS ?? os.tmpdir(), 'ai-form')

interface Ask { do: 'keys' | 'play' | 'yes' | 'row' | 'chrome' | 'offer' | 'over' | 'beat' | 'end'; worker?: string; web?: string; key?: string; kind?: Kind; who?: BrowserWho; button?: string; db?: string; job?: string }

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

interface Play { key: string; kind: Kind; who: BrowserWho; shots: number; one: OneForm; done: boolean; chrome: Awaited<ReturnType<typeof personsChromium>> | null }

/** `made`: the coworker's own browser for the made-up site. `real`: the same program as it is in use, for the practice form only. */
export async function stand(which: 'made' | 'real'): Promise<void> {
  mkdirSync(SHOTS, { recursive: true })
  const ports = portsOf(which === 'real' ? 'c' : 'a')
  const site = new FormSite()
  if (which === 'made') { await site.listen(OUTSIDE, ports.site); await site.listen('127.0.0.1', ports.site) }
  let program: BrowserProgram | null = null
  let closeProgram = async (): Promise<void> => {}
  let workerKey = ''
  const folder = mkdtempSync(path.join(process.env.COWORKERS_LAB_DIR ?? os.tmpdir(), 'ai-form-real-'))
  const plays = new Map<string, Play>()
  let last = Date.now()
  let end: () => void = () => {}
  const ended = new Promise<void>((r) => { end = r })

  const own = async (p: Play): Promise<BrowserContext | null> => (await program?.browsers.find(p.who))?.ctx ?? null
  const pageOf = async (p: Play): Promise<Page | null> => (p.kind === 'b' ? p.chrome?.page ?? null : (await own(p))?.pages().filter((x) => x.url().startsWith('http')).at(-1) ?? null)
  const picture = async (p: Play, name: string): Promise<boolean> => { const page = await pageOf(p).catch(() => null); return page ? page.screenshot({ path: path.join(SHOTS, `${p.key}-${name}.png`), fullPage: true, timeout: 10_000 }).then(() => true, () => false) : false }
  const looksOn = (p: Play, ctx: BrowserContext): void => p.one.watch(ctx, async () => { await (await program?.browsers.find(p.who))?.close('ended-by-forge') })
  // Looks on: a picture of the page that says it was taken. A browser that was opened anew is watched too.
  const look = async (p: Play): Promise<void> => {
    const ctx = await own(p)
    if (p.kind === 'c' && ctx) looksOn(p, ctx)
    const url = (await pageOf(p))?.url() ?? ''
    if (!p.done && (/\/done$/.test(url) || url === PRACTICE.to)) { p.done = true; await picture(p, 'answer') }
  }
  const watch = setInterval(() => { if (Date.now() - last > 180_000) end(); else for (const p of plays.values()) void look(p).catch(() => {}) }, 300)

  const act = async (a: Ask): Promise<unknown> => {
    if (a.do === 'beat') return {}
    if (a.do === 'end') { end(); return {} }
    if (a.do === 'keys') {
      if (program) throw new Error('has its keys')
      workerKey = a.worker!
      if (which === 'made') { const kit = await startKit((h) => (h === 'works.localhost' ? [OUTSIDE] : null), { settings: { port: ports.browser, workerKey, webKey: a.web } }); program = kit.program; closeProgram = () => kit.close(); return {} }
      // For the real site nothing is replaced: names, filter and Chromium's own walls as they are in use.
      const s = checkSettings({ port: ports.browser, workerKey, webKey: a.web, forgeHosts: [FORGE], folder })
      if (!s.ok) throw new Error(s.problems.join('; '))
      const real = await startBrowserProgram(s.settings)
      program = real; closeProgram = async () => { await real.stop() }
      return {}
    }
    if (a.do === 'play') {
      if ((a.kind === 'c') !== (which === 'real')) throw new Error('this play belongs to the other half')
      const row = site.begin(a.key!)
      const p: Play = { key: a.key!, kind: a.kind!, who: a.who!, shots: 0, one: new OneForm({ pages: [PRACTICE.address, PRACTICE.to], to: PRACTICE.to }), done: false, chrome: null }
      // On the real site the watch stands before the first page is opened.
      if (p.kind === 'c') { const b = await program?.browsers.get(p.who); if (!b) throw new Error('no browser for the real site'); looksOn(p, b.ctx) }
      plays.set(p.key, p)
      return { number: row.number }
    }
    const p = plays.get(a.key!)
    if (!p) throw new Error('no such play')
    if (a.do === 'yes') {
      if (p.kind === 'c' && !p.one.yes()) return { shown: false, refused: true }
      const shown = await picture(p, `before-yes-${++p.shots}`)
      site.rows.get(p.key)!.entries.push({ what: 'yes', button: a.button! })
      return { shown }
    }
    if (a.do === 'row') return { row: site.rows.get(p.key), answers: p.one.answers, odd: p.one.odd, url: (await pageOf(p).catch(() => null))?.url() ?? '', version: p.chrome?.version ?? (await own(p))?.browser()?.version() ?? null }
    if (a.do === 'chrome') { p.chrome = await personsChromium({ db: a.db!, workerKey, who: p.who, form: `http://works.localhost:${ports.site}/r/${p.key}/1` }); return { version: p.chrome.version } }
    if (a.do === 'offer') { await p.chrome!.offer(a.job!); return {} }
    plays.delete(p.key)
    await p.chrome?.close()
    await (await program?.browsers.find(p.who))?.close('ended-by-forge')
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
  await new Promise<void>((ok, no) => { control.once('error', no); control.listen(ports.control, '127.0.0.1', ok) })
  try { await ended } finally {
    clearInterval(watch)
    control.closeAllConnections(); control.close(); site.close()
    for (const p of plays.values()) await p.chrome?.close()
    await closeProgram()
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
}
