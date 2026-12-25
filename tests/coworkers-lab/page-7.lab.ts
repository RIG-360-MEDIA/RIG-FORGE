// A spoken talk on the page: a pretend voice at the microphone, a pretend speech program on this machine, and a voice
// that only notes what it would say. The real page, server, worker and database stand between them.
//   node --import tsx --test tests/coworkers-lab/page-7.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, afterEach, before, test } from 'node:test'
import type { Page } from '@playwright/test'

import { skip } from '../integration/coworkers/harness'
import { PageApp } from './page-app'

const settings: Record<string, string> = { COWORKERS_SPEECH_KEY: 'k'.repeat(32) }
const app = new PageApp(4391, '.next-suite-dev-page2', settings)
let words = ''
const speech = http.createServer((req, res) => { req.resume().on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: words })) }) })
before(async () => {
  if (skip) return
  await new Promise<void>((done) => speech.listen(0, '127.0.0.1', done))
  settings.COWORKERS_SPEECH_URL = `http://127.0.0.1:${(speech.address() as AddressInfo).port}`
  await app.start()
}, { timeout: 1_200_000 })
afterEach(async (ctx) => { if (!skip) await app.afterEach((ctx as unknown as { error?: unknown }).error) })
after(async () => { speech.close(); if (!skip) await app.stop() })

interface Pretend { loud: (on: boolean) => void; said: string[]; stops: number; slow: boolean }
/** The microphone gives a tone when somebody "speaks". The voice notes its text; `slow` makes it speak until it is stopped. */
const pretend = async (page: Page): Promise<void> => {
  await page.addInitScript('window.__name = (f) => f') // the test runner names functions with this; the page does not have it
  await page.addInitScript(() => {
  const p = { loud: (_on: boolean) => {}, said: [] as string[], stops: 0, slow: false }
  ;(window as unknown as { pretend: typeof p }).pretend = p
  navigator.mediaDevices.getUserMedia = async () => {
    const sound = new AudioContext()
    const [tone, level, out] = [sound.createOscillator(), sound.createGain(), sound.createMediaStreamDestination()]
    level.gain.value = 0
    tone.connect(level).connect(out)
    tone.start()
    p.loud = (on) => { level.gain.value = on ? 0.4 : 0 }
    return out.stream
  }
  class Utterance { voice: unknown = null; lang = ''; onend: (() => void) | null = null; onerror: ((e: { error: string }) => void) | null = null; onboundary: unknown = null; constructor(readonly text: string) {} }
  let now: { u: Utterance; t: number } | null = null
  const own = {
    getVoices: () => [{ lang: 'en-IN', localService: true, name: 'Pretend' }], addEventListener: () => {}, removeEventListener: () => {}, pause: () => {}, resume: () => {},
    speak: (u: Utterance) => { p.said.push(u.text); now = { u, t: window.setTimeout(() => { now = null; u.onend?.() }, p.slow ? 60_000 : 150) } },
    cancel: () => { if (now) { p.stops++; clearTimeout(now.t); const { u } = now; now = null; u.onerror?.({ error: 'canceled' }) } },
  }
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
  Object.defineProperty(window, 'speechSynthesis', { value: own })
}) }
const read = (page: Page) => page.evaluate(() => { const p = (window as unknown as { pretend: Pretend }).pretend; return { said: [...p.said], stops: p.stops } })
const loud = (page: Page, on: boolean) => page.evaluate((o) => (window as unknown as { pretend: Pretend }).pretend.loud(o), on)
const slow = (page: Page) => page.evaluate(() => { (window as unknown as { pretend: Pretend }).pretend.slow = true })
const speak = async (page: Page, text: string): Promise<void> => { words = text; await loud(page, true); await page.waitForTimeout(1500); await loud(page, false) }
const heard = (page: Page, text: string) => page.waitForFunction((x) => (window as unknown as { pretend: Pretend }).pretend.said.join(' ').includes(x), text)

test('a spoken talk: words go out, the answer is read aloud, and it is silent the moment the person speaks', { skip, timeout: 400_000 }, async () => {
  app.play = ({ last }) => (/cheaper/.test(last) ? 'The second door is cheaper.' : /never mind/i.test(last) ? 'Good.' : 'I am ready.')
  const { page } = await app.signIn('asha')
  await pretend(page)
  await app.begin(page, 'Compare two doors')
  const talk = page.getByLabel('Conversation')
  await talk.getByText('I am ready.').waitFor()
  await page.getByRole('button', { name: 'Talk', exact: true }).click()
  const spoken = page.getByRole('group', { name: 'Spoken talk' })
  await spoken.getByText('Listening').waitFor()
  await app.shot(page, '120-spoken-talk')
  await slow(page)
  await speak(page, 'Which one is cheaper?')
  await talk.getByText('Which one is cheaper?').waitFor()
  await heard(page, 'The second door is cheaper.')
  await spoken.getByText('Speaking').waitFor()
  await app.shot(page, '121-reads-aloud')
  const { stops } = await read(page)
  await speak(page, 'Never mind then, thank you')
  await talk.getByText('Never mind then, thank you').waitFor()
  assert.ok((await read(page)).stops > stops, 'the voice stopped')
  await spoken.getByRole('button').last().click()
  await page.getByRole('button', { name: 'Talk', exact: true }).waitFor()
  assert.deepEqual(app.problems, [])
})

test('a question is answered by voice; a spoken yes allows nothing', { skip, timeout: 400_000 }, async () => {
  app.look = { fit: 'fits', why: '' }
  app.play = ({ turn }) => (turn === 0 ? { use: [['person.ask', { questions: [{ question: 'Which building is it for?', choices: ['Lake House', 'Hill School'] }], why: 'The size depends on it.' }]] } : turn === 1 ? { use: [['mail.send', { to: ['sales@doors.example'], cc: [], subject: 'Doors for Lake House', text: 'Please send us an offer.', files: [] }]] } : 'It is sent.')
  const { page } = await app.signIn('asha')
  await pretend(page)
  await app.begin(page, 'Write to sales@doors.example and ask for an offer', 'Email and calendar')
  await page.getByRole('region', { name: 'Has a question' }).waitFor()
  await page.getByRole('button', { name: 'Talk', exact: true }).click()
  await heard(page, 'Which building is it for?')
  await page.waitForTimeout(1500)
  await speak(page, 'Lake House')
  const card = page.getByRole('region', { name: 'Needs your OK' })
  await card.waitFor()
  await heard(page, 'It is on your screen.')
  await page.waitForTimeout(1500)
  await speak(page, 'Yes, send it now')
  await page.waitForTimeout(6000)
  assert.deepEqual(app.sent, [], 'nothing went out')
  assert.deepEqual(await app.t.q(`SELECT "status" FROM "CoworkerAction" WHERE "tool" = 'mail' AND "approvedAt" IS NOT NULL`), [])
  await card.waitFor()
  await app.shot(page, '122-yes-is-pressed', { at: card })
  assert.deepEqual(app.problems, [])
})

test('nothing on these pages is too faint to read', { skip }, () => { assert.deepEqual([...new Set(app.faint)], []) })
