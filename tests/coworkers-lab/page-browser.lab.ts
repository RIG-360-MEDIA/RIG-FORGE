// The coworker's own browser from end to end: the real page, the real browser program, a pretend website. The person
// watches, takes over, signs in, gives it back; the coworker goes on, gets a file, fills in a form, asks, sends it; then
// ready steps are kept and used in the next job, still signed in; at the end the sign-in is removed.
//   node --import tsx --test tests/coworkers-lab/page-browser.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import path from 'node:path'
import { after, afterEach, before, test } from 'node:test'
import type { Page, Request } from '@playwright/test'

import { BrowserHands } from '../../lib/coworkers/browser-hands'
import { Recipes } from '../../lib/coworkers/browser-recipes'
import { SiteSignIns } from '../../lib/coworkers/browser-signins'
import type { CommandSender } from '../../lib/coworkers/link'
import { recipeTools } from '../../lib/coworkers/tools-recipes'
import { siteTools } from '../../lib/coworkers/tools-site'
import { skip } from '../integration/coworkers/harness'
import { FORGE, OUTSIDE, startKit, until, type Kit } from './browser-kit'
import { PASSWORD, startPortal, type Portal } from './browser-portal'
import { PageApp, type Asked, type Reply } from './page-app'

let kit: Kit
let portal: Portal
let app: PageApp
const noChrome = { send: async () => { throw new Error('this is not the way here') } } as unknown as CommandSender
before(async () => {
  if (skip) return
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null))
  const secret = randomBytes(32).toString('hex')
  const settings = { COWORKERS_BROWSER_URL: `http://127.0.0.1:${kit.program.port}`, COWORKERS_BROWSER_WEB_KEY: kit.keys.web, FIELD_ENCRYPTION_KEY: secret }
  app = new PageApp(4393, '.next-suite-dev-page-browser', settings, (db) => {
    const hands = new BrowserHands(kit.door, noChrome, new SiteSignIns({ db, secret }), db)
    return [...siteTools({ hands, db, forgeHosts: [FORGE] }), ...recipeTools({ hands, db, recipes: new Recipes({ db }), forgeHosts: [FORGE] })]
  })
  await app.start()
}, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (skip) return; await app?.stop(); await kit?.close(); portal?.close() })

const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
/** As a model does it: the newest page name and the number in front of a word. */
const pageIn = (a: Asked): string => [...a.all.matchAll(/"page":"([^"]+)"/g)].at(-1)?.[1] ?? 'none'
const numberOf = (a: Asked, name: string): number => Number([...a.all.matchAll(new RegExp(`\\[(\\d+)(?: button)?\\] ${name}`, 'g'))].at(-1)?.[1] ?? 1)
const press = (a: Asked, name: string): Reply => ({ use: [['site.press', { page: pageIn(a), n: numberOf(a, name), name }]] })
/** Each turn of the coworker, one after another. */
const inTurn = (turns: Array<(a: Asked) => Reply>) => (a: Asked): Reply => (a.who === 'browser' ? turns[a.turn]?.(a) ?? 'All done.' : 'Fine.')

const FORM = '<p>Signed in as: Asha Rao</p><form method=post action="/save?via=form"><label>Firm <input name=firm></label><button>Hand in</button></form>'
/** The browser of the newest job: each job has its own. */
const inside = async (): Promise<Page> => (await kit.program.browsers.find({ orgId: 'firm-a', userId: 'asha', jobId: kit.program.browsers.list().filter((b) => b.userId === 'asha').at(-1)!.family }))!.ctx.pages().filter((p) => p.url().startsWith('http')).at(-1)!
/** The person presses on the picture where a part of the website stands. */
async function pressIn(page: Page, selector: string): Promise<void> {
  const there = (await (await inside()).locator(selector).first().boundingBox())!
  const shown = (await page.getByRole('dialog', { name: 'You have the browser' }).getByLabel(/^The website\./).boundingBox())!
  await page.mouse.click(shown.x + ((there.x + there.width / 2) / 1280) * shown.width, shown.y + ((there.y + there.height / 2) / 800) * shown.height)
}
/** How long each request took while the person had the browser. Only the sort of each is kept, never what was typed. */
function clock(page: Page): { stop: () => Record<string, { n: number; middle: number; slowest: number }> } {
  const took: Record<string, number[]> = {}
  const heard = (r: Request): void => {
    const at = new URL(r.url()).pathname.split('/coworkers/browser/')[1]
    if (!at) return
    const kinds = at === 'hands' ? [...(r.postData() ?? '').matchAll(/"kind":"(\w+)","type":"(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`) : []
    const what = at !== 'hands' ? at : kinds.length === 0 ? 'hands other' : kinds.includes('mouse down') || kinds.includes('mouse up') ? 'hands press' : kinds.some((k) => k.startsWith('key')) ? 'hands type' : kinds.some((k) => k !== 'mouse move') ? 'hands press' : 'hands move'
    ;(took[what] ??= []).push(Math.round(r.timing().responseEnd))
  }
  page.on('requestfinished', heard)
  return { stop: () => { page.off('requestfinished', heard); return Object.fromEntries(Object.entries(took).map(([k, all]) => { const s = all.sort((a, b) => a - b); return [k, { n: s.length, middle: s[Math.floor(s.length / 2)]!, slowest: s.at(-1)! }] })) } }
}
const settingsOf = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('group', { name: 'Which settings' }).getByRole('button', { name: 'Devices' }).click()
}

test('sign in with your own hands, give it back, and the coworker goes on: a file, a form after a yes, ready steps', { skip, timeout: 600_000 }, async (t) => {
  portal.setPage('/form', FORM)
  app.play = inTurn([
    () => ({ use: [['site.open', { address: at('/login') }]] }),
    () => ({ use: [['person.help', { what: 'Please sign in to the tender site' }]] }),
    (a) => ({ use: [['site.look', { page: pageIn(a) }]] }),
    () => ({ use: [['site.open', { address: at('/tenders') }]] }),
    (a) => press(a, 'Bus stop 1'),
    (a) => press(a, 'Tender papers'),
    () => ({ use: [['recipe.save', { name: 'Open a tender', changing: { Tender: 'Bus stop 1' } }]] }),
    () => ({ use: [['site.open', { address: at('/form') }]] }),
    (a) => ({ use: [['site.type', { page: pageIn(a), values: { Firm: 'Rao & Sons' } }]] }),
    (a) => ({ use: [['site.send', { page: pageIn(a), n: numberOf(a, 'Hand in'), name: 'Hand in' }]] }),
  ])
  const { page, ctx } = await app.signIn('asha')
  await app.call({ ctx }, 'post', 'welcome', {})
  // The test server builds a route when it is first asked, and holds up all others meanwhile. A finished Forge does not.
  for (const at of ['view', 'live', 'hands', 'file', 'state']) assert.notEqual((await app.call({ ctx }, 'post', `browser/${at}`, {})).status, 200, `${at} takes nothing empty`)
  for (const at of ['sign-ins', 'recipes']) assert.equal((await app.call({ ctx }, 'get', `browser/${at}`)).status, 200)
  // When each request of the picture and the hands went and came back. Never what was in it.
  const began = Date.now(), times: string[] = []
  page.on('request', (r) => {
    const what = /\/browser\/(hands|live|view)/.exec(r.url())?.[1]
    if (!what) return
    const sent = Date.now()
    const note = (end: string): void => { times.push(`${what} ${sent - began}+${Date.now() - sent} ${end}`) }
    void r.response().then((x) => note(String(x?.status() ?? 'none')), () => note('lost'))
  })
  // The person names the pages. An address the coworker makes up by itself after reading something private would need a yes.
  // When each piece of the live picture reaches the page, for each long answer. The page itself reads it as always.
  await page.addInitScript(() => {
    const [ask, w] = [window.fetch.bind(window), window as unknown as { came: number[][] }]
    w.came = []
    window.fetch = async (...a: Parameters<typeof fetch>) => {
      const r = await ask(...a)
      if (!String(a[0]).includes('browser/stream') || !r.body) return r
      const [mine, theirs] = r.body.tee()
      const times: number[] = []
      w.came.push(times)
      void (async () => { const from = mine.getReader(); try { while (!(await from.read()).done) times.push(Date.now()) } catch { /* the page let it go */ } })()
      return new Response(theirs, { status: r.status, headers: r.headers })
    }
  })
  await app.begin(page, `Get the papers from ${at('/tenders')} and hand in the form ${at('/form')}`, 'Browser')

  // The question opens the picture by itself.
  const picture = page.getByRole('img', { name: /^What the coworker sees/ })
  await picture.waitFor()
  assert.match((await picture.getAttribute('src'))!, /^data:image\/jpeg;base64,/)
  await app.shot(page, 'b1-please-sign-in', { at: picture })
  await page.getByRole('button', { name: 'Take over' }).click()
  const mine = page.getByRole('dialog', { name: 'You have the browser' })
  await mine.waitFor()
  const timed = clock(page)
  const before = loadavg()[0]!
  await pressIn(page, 'input[name=user]')
  await page.keyboard.type('asha')
  await pressIn(page, 'input[name=password]')
  await page.keyboard.type(PASSWORD)
  await app.shot(page, 'b2-driving')
  await page.keyboard.press('Enter')
  // The test server of the page answers slowly on a busy computer. Slow is not lost.
  assert.ok(await until(async () => (await inside()).url().endsWith('/otp'), 60_000), `the site took the name and the password; now ${Date.now() - began}; ${times.slice(-60).join(' | ')}`)
  t.diagnostic(`picture and hands, sent+took: ${times.join(' | ')}`)
  await (await inside()).locator('input[name=otp]').waitFor()
  await pressIn(page, 'input[name=otp]')
  await page.keyboard.type(portal.codes())
  await page.keyboard.press('Enter')
  assert.ok(await until(async () => new URL((await inside()).url()).pathname === '/', 20_000), 'signed in')
  const box = (await mine.getByLabel(/^The website\./).boundingBox())!
  for (let i = 0; i < 60; i++) { await page.mouse.move(box.x + 40 + i * 8, box.y + 60 + (i % 9) * 20); await page.waitForTimeout(50) }
  const took = timed.stop()
  // On the built app nothing on the way may keep the pictures back: many pieces, spread over the time the person drives.
  const came = (await page.evaluate(() => (window as unknown as { came: number[][] }).came)).sort((a, b) => b.length - a.length)[0] ?? []
  const gaps = came.slice(1).map((x, i) => x - came[i]!).sort((a, b) => a - b)
  t.diagnostic(`live picture: ${came.length} pieces in one answer over ${came.length > 0 ? came.at(-1)! - came[0]! : 0} ms, middle gap ${gaps[Math.floor(gaps.length / 2)]} ms, longest ${gaps.at(-1)} ms`)
  assert.ok(came.length >= 5 && came.at(-1)! - came[0]! > 2000, `the pictures came all at once: ${JSON.stringify(came)}`)
  const shots = process.env.COWORKERS_SHOTS
  if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(path.join(shots, 'failed-times.txt'), JSON.stringify({ millisecondsPerRequest: took, load: [before, loadavg()[0]], processors: cpus().length }, null, 1)) }
  for (const [what, t] of Object.entries(took)) assert.ok(t.middle < 2000, `${what} takes ${t.middle} ms`)
  await mine.getByLabel(/^Stay signed in to tender\.localhost/).check()
  await mine.getByRole('button', { name: 'Give it back' }).click()
  await mine.waitFor({ state: 'detached' })
  await page.getByText(/The sign-in is kept for 30 days/).waitFor()
  portal.changes.length = 0
  await page.getByRole('button', { name: 'I did it', exact: true }).click()

  // The coworker goes on by itself, up to the one step that needs a yes. The card says where, as whom and what.
  const card = page.getByLabel('What will be done')
  await card.waitFor()
  for (const words of ['tender.localhost', 'Asha Rao', 'Rao & Sons']) await card.getByText(words).first().waitFor()
  assert.equal(portal.changes.length, 0, 'nothing was sent before the yes')
  await app.shot(page, 'b3-yes-to-a-form', { at: card })
  await page.getByRole('button', { name: 'Add this device' }).click()
  await page.getByRole('button', { name: 'Send it' }).click()
  await page.getByLabel('Conversation').getByText('All done.').waitFor()
  assert.deepEqual(portal.changes.map((c) => [c.path, c.body, c.user]), [['/save?via=form', 'firm=Rao+%26+Sons', 'asha']])
  const files = await app.t.q<{ name: string }>(`SELECT "name" FROM "CoworkerFile"`)
  assert.deepEqual(files.map((f) => f.name), ['T-106 papers.pdf'], 'the file of the site is in the job')
  await app.shot(page, 'b4-done')
  const everything = JSON.stringify(await app.t.q(`SELECT "args","result" FROM "CoworkerAction"`)) + JSON.stringify(await app.t.q(`SELECT "text" FROM "CoworkerMessage"`)) + JSON.stringify(await app.t.q(`SELECT "locked" FROM "CoworkerSiteSignIn"`)) + app.log
  assert.equal(everything.includes(PASSWORD), false, 'the password stands nowhere')
  assert.deepEqual(app.problems, [])
})

test('the next job: still signed in with a new browser, the ready steps run after they were kept, and the sign-in can be removed', { skip, timeout: 600_000 }, async () => {
  const { page, ctx } = await app.signIn('asha')
  const listed = (await app.call({ ctx }, 'get', 'browser/recipes')).data.recipes as Array<{ id: string; name: string; kept: boolean }>
  assert.deepEqual(listed.map((r) => [r.name, r.kept]), [['Open a tender', false]])
  await app.open(page)
  const steps = page.getByRole('region', { name: 'Steps on websites' })
  await page.getByRole('button', { name: 'Skills', exact: true }).click()
  // This window has a fingerprint reader of its own, so the one of before is forgotten.
  await app.t.q(`DELETE FROM "CoworkerPasskey"`)
  await steps.getByRole('button', { name: 'Keep: Open a tender' }).click()
  await steps.getByRole('button', { name: 'Remove: Open a tender' }).waitFor()
  await app.shot(page, 'b5-ready-steps', { at: steps })

  // What the page heard each time it asked whether a browser is open: yes or no, nothing else.
  const heard: string[] = []
  page.on('response', (r) => {
    if (!r.url().includes('/browser/state')) return
    void r.json().then((x: { data?: { open?: boolean } }) => {
      heard.push(x.data?.open ? 'open' : 'closed')
      if (process.env.COWORKERS_SHOTS) writeFileSync(path.join(process.env.COWORKERS_SHOTS, 'failed-heard.txt'), heard.join(', '))
    }, () => {})
  })
  // The browser of before is gone, as after a night.
  await kit.program.browsers.tidy(Date.now() + 5 * 3_600_000)
  const seen = (a: Asked): Reply => (/Welcome, asha/.test(a.all) && /Tender T-103/.test(a.all) ? 'It is there, and signed in.' : `It is not there: ${a.last.slice(0, 300)}`)
  app.play = inTurn([
    () => ({ use: [['site.open', { address: at('/') }]] }),
    (a) => ({ use: [['recipe.run', { recipe: /"recipe":"([^"]+)"/.exec(a.all)?.[1] ?? 'none', values: { Tender: 'Water tank 1' } }]] }),
    // A step that waited for a yes may count as one turn more.
    seen, seen,
  ])
  await app.begin(page, `Open the tender Water tank 1 on ${at('/')}`, 'Browser')
  // After a signed-in page was read, what is filled in may only leave with a yes. The card names the steps, not a number.
  const card = page.getByLabel('What will be done')
  for (const words of ['tender.localhost', 'Open a tender', 'Water tank 1']) await card.getByText(words).first().waitFor()
  await app.shot(page, 'b9-yes-to-ready-steps', { at: card })
  // Watching without taking over, as long as the job is open.
  await page.getByRole('button', { name: 'Watch', exact: true }).click()
  await page.getByRole('img', { name: /^What the coworker sees/ }).waitFor()
  await app.shot(page, 'b6-watching')
  await page.getByRole('button', { name: 'Add this device' }).click()
  await page.getByRole('button', { name: 'Do it', exact: true }).click()
  await page.getByLabel('Conversation').getByText('It is there, and signed in.').waitFor()

  await settingsOf(page)
  const kept = page.getByRole('region', { name: 'Websites you are signed in to' })
  await kept.getByText('tender.localhost').waitFor()
  await app.shot(page, 'b7-sign-ins', { at: kept })
  await kept.getByRole('button', { name: /^Remove the sign-in for tender\.localhost/ }).click()
  await kept.getByText(/^Removed\./).waitFor()
  assert.deepEqual(await app.t.q(`SELECT "site" FROM "CoworkerSiteSignIn"`), [])
  assert.deepEqual(app.problems, [])
})

test('the browser program is away: the page says so, and the question can still be answered', { skip, timeout: 400_000 }, async () => {
  app.play = inTurn([
    () => ({ use: [['site.open', { address: at('/login') }]] }),
    () => ({ use: [['person.help', { what: 'Please sign in again' }]] }),
    () => 'I go on without it.',
  ])
  const { page } = await app.signIn('asha')
  await app.begin(page, 'Look once more', 'Browser')
  await page.getByRole('img', { name: /^What the coworker sees/ }).waitFor()
  await kit.program.stop()
  await page.getByText(/browser does not answer just now/).first().waitFor()
  await app.shot(page, 'b8-away')
  await page.getByRole('button', { name: 'I did it', exact: true }).click()
  await page.getByLabel('Conversation').getByText('I go on without it.').waitFor()
})
