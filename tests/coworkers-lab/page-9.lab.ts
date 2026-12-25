// The coworker's own browser on the page: watch, take over, type, answer what the website asks, give it back. The browser
// program is played at the edge of the page; the rest is the real page, server, worker and database.
//   node --import tsx --test tests/coworkers-lab/page-9.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import type { Page } from '@playwright/test'
import { z } from 'zod'

import { handsEvent, type HandsEvent } from '../../lib/coworkers/browser-view'
import { defineAction } from '../../lib/coworkers/tools'
import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const app = new PageApp(4391, '.next-suite-dev-page2')
app.more = [{ id: 'site', name: 'Websites', about: 'websites', actions: {
  open: defineAction({ risk: 'R', describe: 'Open a page.', args: z.strictObject({ address: z.string() }), summary: (a) => `Open ${a.address}`, run: async () => ({ result: { page: 'p1', text: 'Sign in' }, label: 'work', outsideText: true }) }),
} }]
before(async () => { if (!skip) await app.start() }, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { if (!skip) await app.stop() })

interface Far { open: boolean; hands: 'person' | 'coworker'; asks: { type: string; text: string } | null; passing: string | null; away: boolean; refuse: boolean; no: number; keep: boolean | null; signIn: boolean; views: number; events: HandsEvent[] }
/** A pretend browser program: it holds one page and does what the page of Forge asks. */
async function far(page: Page): Promise<Far> {
  const f: Far = { open: true, hands: 'coworker', asks: null, passing: null, away: false, refuse: false, no: 1, keep: null, signIn: false, views: 0, events: [] }
  const canvas = await app.browser.newContext({ viewport: { width: 1280, height: 800 } })
  const p = await canvas.newPage()
  await p.setContent('<body style="font:28px sans-serif;margin:60px;background:#f4f7fb"><h1>Tender portal</h1><p>User name</p><input style="font-size:28px"><p>Password</p><input style="font-size:28px"><p><button style="font-size:28px">Sign in</button></p>')
  const picture = (await p.screenshot({ type: 'jpeg', quality: 60 })).toString('base64')
  await canvas.close()
  await page.route('**/api/coworkers/browser/**', async (route) => {
    const what = new URL(route.request().url()).pathname.split('/browser/')[1]!
    const b = (route.request().postDataJSON() ?? {}) as { since?: number; do?: string; events?: unknown[]; keep?: boolean; keepSignIn?: boolean }
    const ok = (data: unknown) => route.fulfill({ json: { data, error: null } })
    const no = (error: string) => route.fulfill({ status: 409, json: { data: null, error } })
    if (f.away) return no('own-browser-away')
    if (what === 'sign-ins') return ok({ possible: true, signIns: [] })
    if (what === 'state') return ok(f.open ? { open: true, address: 'https://tenders.example/sign-in', hands: f.hands } : { open: false })
    if (what === 'view') { f.views++; return ok({ line: `line-${f.views}`, mode: 'drive', width: 1280, height: 800, everyMs: 250 }) }
    if (what === 'live') return ok(f.open ? { open: true, no: f.no, ...(b.since === f.no ? {} : { picture }), title: 'Tender portal', address: 'https://tenders.example/sign-in', hands: f.hands, asks: f.asks, passing: f.passing } : { open: false, no: f.no })
    if (what === 'hands' && b.do === 'take') { if (b.keep !== undefined) { f.keep = b.keep; f.passing = null } if (!f.passing) f.hands = 'person'; return f.passing ? no(f.passing) : ok({ ok: true }) }
    if (what === 'hands' && b.do === 'give') { f.hands = 'coworker'; f.signIn = b.keepSignIn === true; return ok({ ok: true, signIn: f.signIn ? 'kept' : undefined }) }
    if (f.refuse) return no('line-ended')
    f.events.push(...z.array(handsEvent).parse(b.events)); if (b.events!.some((e) => (e as HandsEvent).kind === 'answer')) f.asks = null
    return ok({ ok: true })
  })
  return f
}
const typed = (f: Far): string => f.events.map((e) => (e.kind === 'text' ? e.text : e.kind === 'key' && e.type === 'down' ? e.text ?? '' : '')).join('')
const until = async (what: string, good: () => boolean): Promise<void> => { for (let i = 0; i < 100; i++) { if (good()) return; await new Promise((r) => setTimeout(r, 100)) } assert.fail(what) }

test('the person looks on, takes the browser, types a password, answers the website and gives it back', { skip, timeout: 400_000 }, async () => {
  app.play = ({ turn }) => (turn === 0 ? { use: [['site.open', { address: 'https://tenders.example/sign-in' }]] } : turn === 1 ? { use: [['person.help', { what: 'Sign in to the tender portal' }]] } : 'I am in and see 14 tenders.')
  const { page } = await app.signIn('asha')
  const f = await far(page)
  await app.begin(page, 'Look at our tenders on https://tenders.example/sign-in', 'Browser')
  await page.getByText(/Its browser is open/).waitFor()
  await page.getByRole('img', { name: 'What the coworker sees on tenders.example' }).waitFor()
  await app.shot(page, '140-its-browser', { at: page.getByRole('button', { name: 'Take over' }) })
  await page.getByRole('button', { name: 'Take over' }).click()
  const drive = page.getByRole('dialog', { name: 'You have the browser' })
  await drive.waitFor()
  const field = drive.getByLabel(/^The website\./)
  const box = (await field.boundingBox())!
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2)
  await page.keyboard.type('Pass-word 7')
  await page.keyboard.press('Enter')
  await until('all of it arrived in order', () => typed(f) === 'Pass-word 7\r')
  const press = f.events.find((e) => e.kind === 'mouse' && e.type === 'down') as { x: number; y: number }
  assert.ok(Math.abs(press.x - 320) <= 2 && Math.abs(press.y - 400) <= 2, JSON.stringify(press))
  await app.shot(page, '141-you-have-it')
  assert.ok(!(await page.content()).includes('Pass-word 7'), 'the password stands nowhere on the page')
  assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes('Pass-word')), false)

  f.asks = { type: 'confirm', text: 'Leave the old session?' }
  const asks = drive.getByRole('alertdialog', { name: 'The website asks' })
  await asks.getByText('Leave the old session?').waitFor()
  await app.shot(page, '142-the-website-asks')
  await asks.getByRole('button', { name: 'Cancel' }).click()
  await asks.waitFor({ state: 'detached' })
  assert.deepEqual(f.events.at(-1), { kind: 'answer', yes: false })

  await page.keyboard.press('F6')
  await drive.getByLabel(/^Stay signed in to tenders\.example/).check()
  await drive.getByRole('button', { name: 'Give it back' }).click()
  await drive.waitFor({ state: 'detached' })
  assert.deepEqual([f.hands, f.signIn], ['coworker', true])
  await page.getByText('The sign-in is kept for 30 days.').waitFor()
  await page.getByRole('button', { name: 'I did it' }).click()
  await page.getByLabel('Conversation').getByText('I am in and see 14 tenders.').waitFor()
  const kept = JSON.stringify([await app.t.q(`SELECT * FROM "CoworkerAction"`), await app.t.q(`SELECT * FROM "CoworkerMessage"`)], (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))
  assert.ok(!kept.includes('Pass-word') && !app.log.includes('Pass-word'), 'the password is stored and logged nowhere')
  assert.deepEqual(app.problems, [])
})

test('typed text of the coworker, a browser that does not answer, and a page that was closed', { skip, timeout: 400_000 }, async () => {
  app.play = ({ turn }) => (turn === 0 ? { use: [['site.open', { address: 'https://tenders.example/sign-in' }]] } : { use: [['person.help', { what: 'Type the code from your phone' }]] })
  const { page } = await app.signIn('asha')
  const f = await far(page)
  f.passing = 'typed-text-waiting'
  await app.begin(page, 'Hand in on https://tenders.example/sign-in', 'Browser')
  await page.getByRole('button', { name: 'Take over' }).click()
  const own = page.getByRole('alertdialog', { name: 'Text of the coworker' })
  await own.waitFor()
  await app.shot(page, '143-its-own-text')
  await own.getByRole('button', { name: 'Throw it away' }).click()
  await own.waitFor({ state: 'detached' })
  assert.deepEqual([f.keep, f.hands], [false, 'person'])
  f.away = true
  await page.getByRole('alert').getByText('does not answer just now').waitFor()
  await app.shot(page, '144-no-answer')
  f.away = false
  f.open = false
  await page.getByRole('dialog', { name: 'You have the browser' }).waitFor({ state: 'detached' })
  await page.getByText('The page was closed in the meantime.', { exact: false }).waitFor()
  await app.shot(page, '145-closed-meanwhile')
  assert.deepEqual(app.problems, [])
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
