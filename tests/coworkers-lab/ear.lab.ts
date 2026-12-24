// Talking while another tab is in front: how loud it is still comes many times a second, and one turn stays one turn.
//   node --import tsx --test tests/coworkers-lab/ear.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { chromium } from '@playwright/test'

import { LiveTalk } from '../../lib/coworkers/live-talk'

const PAGE = `<title>talk</title><script>
  window.frames_ = []; window.ticks = 0
  window.go = async () => {
    const sound = new AudioContext(); await sound.resume()
    await sound.audioWorklet.addModule('/coworkers-ear.js')
    const ear = new AudioWorkletNode(sound, 'coworkers-ear', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    const tone = sound.createOscillator(), loud = sound.createGain()
    // One quiet second, twelve seconds of speech with short breaths, then quiet.
    loud.gain.value = 0
    for (let t = 1; t < 13; t += 1.5) { loud.gain.setValueAtTime(0.2, sound.currentTime + t); loud.gain.setValueAtTime(0, sound.currentTime + t + 1.2) }
    tone.connect(loud); loud.connect(ear); tone.start()
    ear.port.onmessage = (e) => frames_.push([e.data.level, e.data.ms])
    setInterval(() => { ticks++ }, 40)
  }</script>`

test('the talk goes on in a tab at the back: one long turn, not many pieces', { timeout: 90_000 }, async () => {
  const site = http.createServer((req, res) => { const js = req.url === '/coworkers-ear.js'; res.writeHead(200, { 'content-type': js ? 'text/javascript' : 'text/html' }).end(js ? readFileSync('public/coworkers-ear.js') : PAGE) })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  // Playwright switches the slowing of tabs at the back off. Here it must be on.
  const browser = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=no-user-gesture-required'], ignoreDefaultArgs: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] })
  try {
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`)
    await page.evaluate(() => (globalThis as unknown as { go: () => Promise<void> }).go())
    const other = await ctx.newPage()
    await other.goto('about:blank')
    await other.bringToFront()
    await other.waitForTimeout(16_000)
    const got = await page.evaluate(() => { const w = globalThis as unknown as { frames_: Array<[number, number]>; ticks: number }; return { frames: w.frames_, ticks: w.ticks, hidden: document.hidden } })
    console.info(`at the back: ${got.hidden}; measured ${got.frames.length} times, a timer of the page ${got.ticks} times`)
    assert.ok(got.frames.length > 300, `${got.frames.length} times in 16 seconds`)
    let turns = 0
    const talk = new LiveTalk<string>({
      record: { begin: () => {}, end: async () => { turns += 1; return 'x' }, drop: () => {} }, hear: async () => '', now: () => 0,
      voice: { speak: async () => {}, pause: () => {}, goOn: () => {}, stop: () => {} }, say: async () => {}, answer: async () => {}, cardWaits: () => false, question: () => null, show: { state: () => {}, card: () => {}, problem: () => {} },
    })
    talk.begin()
    for (const [level, ms] of got.frames) talk.frame(level, ms)
    talk.end()
    assert.equal(turns, 1)
  } finally { await browser.close(); site.close() }
})
