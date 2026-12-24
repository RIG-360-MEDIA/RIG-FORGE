// The lab's own wall for a play on a site that is not ours, tried on two small sites on this machine in a real Chromium.
import './plain-ok'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'

import { chromium } from '@playwright/test'

import { OneForm } from './ai-form-once'
import { portsOf } from './ai-form-site'
import { stand } from './ai-form-stand'

test('one yes, one send, and no other page', { timeout: 60_000 }, async () => {
  const got: string[] = []
  let held = true
  const servers = [0, 1].map((i) => http.createServer((q, r) => {
    if (held && q.method === 'POST') { r.writeHead(307, { location: 'https://forge-stopped.invalid/' }).end(); return }
    if (q.url !== '/favicon.ico') got.push(`${i} ${q.method} ${q.url}`)
    r.writeHead(200, { 'content-type': 'text/html' }).end(q.method === 'POST' ? '{"form":{}}' : '<form method=post action=/post><button>Send</button></form>')
  }))
  for (const s of servers) await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  const [ours, other] = servers.map((s) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`) as [string, string]
  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext()
    const one = new OneForm({ pages: [`${ours}/form`, `${ours}/post`], to: `${ours}/post` })
    let stopped = 0
    one.watch(ctx, async () => { stopped++; await ctx.close() })
    one.watch(ctx, async () => { stopped++ })
    assert.deepEqual([one.yes(), one.yes()], [true, false])
    assert.deepEqual([`${ours}/form#x`, `${ours}/form?a=1`, `${other}/form`].map((x) => one.allows(x)), [true, false, false])
    const page = await ctx.newPage()
    // First our own rules hold the send: that is neither another page nor a send.
    const first = await ctx.newPage()
    await first.goto(`${ours}/form`)
    await first.getByRole('button').click()
    for (let i = 0; i < 40 && one.held === 0; i++) await first.waitForTimeout(50)
    assert.deepEqual([one.held, one.odd, one.answers, stopped], [1, [], [], 0])
    held = false
    await first.close()
    await page.goto(`${ours}/form`)
    await page.getByRole('button').click()
    await page.waitForURL(`${ours}/post`)
    for (let i = 0; i < 40 && one.answers.length === 0; i++) await page.waitForTimeout(50)
    assert.deepEqual([one.answers, one.odd], [['{"form":{}}'], []])
    await page.goto(`${ours}/form`)
    await page.getByRole('button').click()
    for (let i = 0; i < 40 && one.odd.length === 0; i++) await page.waitForTimeout(50)
    assert.match(one.odd.join(), /^a second send was stopped/)
    assert.equal(got.filter((x) => x.includes('POST')).length, 1, 'the site heard of it once')
    assert.equal(stopped, 0)
    await page.goto(`${other}/form`).catch(() => {})
    for (let i = 0; i < 40 && stopped === 0; i++) await new Promise((r) => setTimeout(r, 50))
    assert.equal(stopped, 1, 'the browser is closed at the first other page')
    assert.match(one.odd.at(-1)!, /^another page was asked for/)
  } finally { await browser.close(); for (const s of servers) { s.closeAllConnections(); s.close() } }
})

test('the half for the real site starts its browser, gives one yes and ends, and opens no page', { timeout: 90_000 }, async () => {
  const key = (): string => generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const standing = stand('real')
  const ask = async (a: Record<string, unknown>): Promise<Record<string, unknown>> => (await fetch(`http://127.0.0.1:${portsOf('c').control}/`, { method: 'POST', body: JSON.stringify({ key: 'dry', ...a }) })).json() as Promise<Record<string, unknown>>
  for (let i = 0; i < 100 && !(await ask({ do: 'beat' }).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(await ask({ do: 'keys', worker: key(), web: key() }), { data: {} })
  const who = { orgId: 'dry', userId: 'dry', jobId: 'none' }
  assert.match(JSON.stringify(await ask({ do: 'play', kind: 'a', who })), /belongs to the other half/)
  assert.match(JSON.stringify(await ask({ do: 'play', kind: 'c', who })), /"number"/)
  assert.deepEqual([await ask({ do: 'yes', button: 'x' }), await ask({ do: 'yes', button: 'x' })], [{ data: { shown: false } }, { data: { shown: false, refused: true } }])
  const { data } = await ask({ do: 'row' }) as { data: { answers: string[]; odd: string[]; url: string; version: string } }
  assert.deepEqual([data.answers, data.odd, data.url], [[], [], ''])
  assert.match(data.version, /^\d+\./)
  await ask({ do: 'over' })
  // It goes at once: its last word may not arrive.
  await ask({ do: 'end' }).catch(() => null)
  await standing
})
