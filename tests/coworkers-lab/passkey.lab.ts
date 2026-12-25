// The real device check, end to end: a real browser with a simulated security key signs, real code checks it,
// a real Postgres remembers it, and the real gate acts on it. Nothing here is a stand-in except the finger.
//   node --import tsx --test tests/coworkers-lab/passkey.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test'

import { Approvals } from '../../lib/coworkers/approvals'
import { Passkeys, type Person } from '../../lib/coworkers/passkeys'
import { freshDatabase, setup, skip, type TestDb } from '../integration/coworkers/harness'

let t: TestDb
let server: http.Server
let browser: Browser
let origin = ''
let recent = true
before(async () => {
  if (skip) return
  t = await freshDatabase()
  server = http.createServer((_q, r) => r.setHeader('content-type', 'text/html').end('<title>p</title>'))
  await new Promise<void>((r) => server.listen(0, r))
  origin = `http://localhost:${(server.address() as AddressInfo).port}`
  browser = await chromium.launch({ channel: 'chromium' })
})
after(async () => { await browser?.close(); server?.close(); await t?.close() })
beforeEach(async () => { recent = true; if (t) await t.q(`DELETE FROM "CoworkerPasskey"`) })

/** One device: its own browser with its own key. `finger: false` = someone else holds it and has no PIN. */
class Device {
  private constructor(readonly page: Page, private readonly cdp: CDPSession, private readonly key: string) {}
  static async make(at = origin): Promise<Device> {
    const page = await (await browser.newContext()).newPage()
    await page.goto(at)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    })
    return new Device(page, cdp, authenticatorId)
  }
  finger(ok: boolean) { return this.cdp.send('WebAuthn.setUserVerified', { authenticatorId: this.key, isUserVerified: ok }) }
  async copyTo(other: Device) {
    const { credentials } = await this.cdp.send('WebAuthn.getCredentials', { authenticatorId: this.key })
    for (const credential of credentials) await other.cdp.send('WebAuthn.addCredential', { authenticatorId: other.key, credential })
  }
  create(options: unknown): Promise<unknown> {
    return this.page.evaluate(async (o) => {
      const P = PublicKeyCredential as unknown as { parseCreationOptionsFromJSON: (x: unknown) => PublicKeyCredentialCreationOptions }
      const c = await navigator.credentials.create({ publicKey: P.parseCreationOptionsFromJSON(o) })
      return (c as unknown as { toJSON: () => unknown }).toJSON()
    }, options)
  }
  sign(options: unknown): Promise<unknown> {
    return this.page.evaluate(async (o) => {
      const P = PublicKeyCredential as unknown as { parseRequestOptionsFromJSON: (x: unknown) => PublicKeyCredentialRequestOptions }
      const c = await navigator.credentials.get({ publicKey: P.parseRequestOptionsFromJSON(o) })
      return (c as unknown as { toJSON: () => unknown }).toJSON()
    }, options)
  }
}

const ASHA: Person = { orgId: 'firm-p', userId: 'asha' }
const RAVI: Person = { orgId: 'firm-p', userId: 'ravi' }
const make = (over: Partial<ConstructorParameters<typeof Passkeys>[0]> = {}) => new Passkeys({ db: t.db, siteId: 'localhost', origins: [origin], signedInRecently: async () => recent, ...over })
async function enrol(p: Passkeys, who: Person, d: Device, by?: Device) {
  const b = await p.beginAdd(who, who.userId)
  return p.finishAdd(who, b.setupId, 'laptop', await d.create(b.options), by && b.existing ? await by.sign(b.existing) : undefined)
}
const ok = (r: { ok: boolean }) => assert.equal(r.ok, true, JSON.stringify(r))

test('a real device signs a real yes: the email goes once; the same answer cannot be used again', { skip }, async () => {
  const s = await setup(t)
  const p = make({ now: () => s.clock.ms })
  const d = await Device.make()
  const approvals = new Approvals({ db: t.db, verifyAssertion: p.verify, now: () => s.clock.ms })
  const j = await s.job()
  const who = { orgId: j.orgId, userId: 'asha' }
  ok(await enrol(p, who, d))
  const send = async (key: string) => {
    const a = await s.gate.request({ ticket: s.ticket(j), requestKey: key, tool: 'mail', action: 'send', args: { to: 'c@example.com', text: key } })
    assert.equal(a.status, 'waiting')
    return s.shown(j.orgId, (a as { actionId: string }).actionId)
  }
  const one = await send('one')
  assert.deepEqual(await approvals.approve(j.orgId, 'asha', [one]), { ok: false, why: 'check-needed' })
  const step = await approvals.beginStepUp(j.orgId, 'asha', [one])
  const assertion = await d.sign(await p.ask(who, step.challenge))
  ok(await approvals.approve(j.orgId, 'asha', [one], { stepUpId: step.stepUpId, assertion }))
  await s.gate.executeApproved(j.orgId, one.id)
  assert.equal(s.world.effects.length, 1)
  // The same signature for another email, on the old check and on a new one.
  const two = await send('two')
  assert.equal((await approvals.approve(j.orgId, 'asha', [two], { stepUpId: step.stepUpId, assertion })).ok, false)
  const step2 = await approvals.beginStepUp(j.orgId, 'asha', [two])
  assert.equal((await approvals.approve(j.orgId, 'asha', [two], { stepUpId: step2.stepUpId, assertion })).ok, false)
  assert.equal(s.world.effects.length, 1)
})

test('wrong answers are all refused: no PIN, another person, another firm, another site, a damaged or empty one', { skip }, async () => {
  const p = make()
  const d = await Device.make()
  const e = await Device.make()
  ok(await enrol(p, ASHA, d))
  ok(await enrol(p, RAVI, e))
  const good = await d.sign(await p.ask(ASHA, 'number-1')) as { id: string; response: Record<string, string> }
  assert.equal(await p.verify(ASHA, 'number-2', good), false, 'signed for something else')
  assert.equal(await p.verify(RAVI, 'number-1', good), false, 'another person')
  assert.equal(await p.verify({ orgId: 'other', userId: 'asha' }, 'number-1', good), false, 'another firm')
  assert.equal(await make({ origins: ['http://evil.localhost'], siteId: 'localhost' }).verify(ASHA, 'number-1', good), false, 'another address')
  assert.equal(await make({ origins: ['https://forge.example'], siteId: 'forge.example' }).verify(ASHA, 'number-1', good), false, 'another site')
  const flip = (x: string) => (x[20] === 'A' ? `${x.slice(0, 20)}B${x.slice(21)}` : `${x.slice(0, 20)}A${x.slice(21)}`)
  for (const part of ['signature', 'authenticatorData', 'clientDataJSON']) {
    assert.equal(await p.verify(ASHA, 'number-1', { ...good, response: { ...good.response, [part]: flip(good.response[part]!) } }), false, part)
  }
  const ravis = await e.sign(await p.ask(RAVI, 'number-1')) as object
  assert.equal(await p.verify(ASHA, 'number-1', { ...ravis, id: good.id, rawId: good.id }), false, "Ravi's finger under Asha's name")
  for (const junk of [null, undefined, '', 'yes', 1, [], {}, { id: '' }, { id: good.id }, { id: good.id, response: {} }, { ...good, type: 'password' }, 'signed:asha:number-1']) {
    assert.equal(await p.verify(ASHA, 'number-1', junk), false, JSON.stringify(junk)?.slice(0, 60))
  }
  await d.finger(false)
  const noPin = await d.sign({ ...(await p.ask(ASHA, 'number-3')), userVerification: 'discouraged' })
  assert.equal(await p.verify(ASHA, 'number-3', noPin), false, 'touched, but no finger or PIN')
  assert.equal(await p.verify(ASHA, 'number-1', good), true, 'the good one still works')
})

test('a copied device is noticed', { skip }, async () => {
  const p = make()
  const d = await Device.make()
  const copy = await Device.make()
  ok(await enrol(p, ASHA, d))
  await d.copyTo(copy)
  assert.equal(await p.verify(ASHA, 'a', await d.sign(await p.ask(ASHA, 'a'))), true)
  assert.equal(await p.verify(ASHA, 'b', await d.sign(await p.ask(ASHA, 'b'))), true)
  assert.equal(await p.verify(ASHA, 'c', await copy.sign(await p.ask(ASHA, 'c'))), false)
})

test('a stolen login cannot add a device, remove one, or reuse a set-up', { skip }, async () => {
  const p = make()
  const mine = await Device.make()
  const thief = await Device.make()
  recent = false
  assert.deepEqual(await enrol(p, ASHA, mine), { ok: false, why: 'sign-in-again' })
  recent = true
  const first = await enrol(p, ASHA, mine)
  ok(first)
  assert.deepEqual(await enrol(p, ASHA, thief), { ok: false, why: 'existing-device-needed' })
  // The thief's own device does not count as proof.
  assert.deepEqual(await enrol(p, ASHA, thief, thief).catch(() => ({ ok: false, why: 'existing-device-needed' })), { ok: false, why: 'existing-device-needed' })
  const b = await p.beginAdd(ASHA, 'asha')
  const answer = await thief.create(b.options)
  assert.equal((await p.finishAdd(RAVI, b.setupId, 'x', answer)).ok, false, 'a set-up belongs to one person')
  assert.equal((await p.finishAdd(ASHA, b.setupId, 'x', answer)).ok, false)
  assert.equal((await p.finishAdd(ASHA, b.setupId, 'x', answer, await mine.sign(b.existing))).ok, false, 'one try for each set-up')
  const r = await p.beginRemove(ASHA)
  assert.deepEqual(await p.remove(ASHA, (first as { id: string }).id, { setupId: r.setupId, assertion: null }), { ok: false, why: 'check-failed' })
  assert.equal((await p.list(ASHA)).length, 1)
})

test('two first devices at the same moment: only one gets in', { skip }, async () => {
  const p = make()
  const a = await Device.make()
  const b = await Device.make()
  const [sa, sb] = [await p.beginAdd(ASHA, 'asha'), await p.beginAdd(ASHA, 'asha')]
  const [ra, rb] = [await a.create(sa.options), await b.create(sb.options)]
  // Both have already looked and seen "no devices yet" before either may save: the worst possible moment.
  let ready = 0
  let open = (): void => {}
  const both = new Promise<void>((r) => (open = r))
  const meeting = () => {
    let step = 0
    return make({ db: { tx: async (fn) => { if (++step === 3) { if (++ready === 2) open(); await both } return t.db.tx(fn) } } })
  }
  const out = await Promise.all([meeting().finishAdd(ASHA, sa.setupId, 'a', ra), meeting().finishAdd(ASHA, sb.setupId, 'b', rb)])
  assert.equal(out.filter((x) => x.ok).length, 1, JSON.stringify(out))
  assert.equal((await p.list(ASHA)).length, 1)
})

test('adding a second device with the first, removing one, and never the last; a lost one is reset by another admin', { skip }, async () => {
  let ms = Date.now()
  const p = make({ now: () => ms })
  const laptop = await Device.make()
  const phone = await Device.make()
  const one = await enrol(p, ASHA, laptop)
  ok(one)
  const two = await enrol(p, ASHA, phone, laptop)
  ok(two)
  const remove = async (id: string, by: Device) => { const r = await p.beginRemove(ASHA); return p.remove(ASHA, id, { setupId: r.setupId, assertion: await by.sign(r.options) }) }
  // A signature made for adding is not good for removing.
  const add = await p.beginAdd(ASHA, 'asha')
  assert.equal((await p.remove(ASHA, (one as { id: string }).id, { setupId: add.setupId, assertion: await phone.sign(add.existing) })).ok, false)
  const late = await p.beginRemove(ASHA)
  ms += 6 * 60_000
  assert.equal((await p.remove(ASHA, (one as { id: string }).id, { setupId: late.setupId, assertion: await phone.sign(late.options) })).ok, false, 'too late')
  const lost = await laptop.sign(await p.ask(ASHA, 'x'))
  ok(await remove((one as { id: string }).id, phone))
  assert.equal(await p.verify(ASHA, 'x', lost), false, 'a removed device is useless')
  assert.deepEqual(await remove((two as { id: string }).id, phone), { ok: false, why: 'last-one' })
  await assert.rejects(p.removeAll(ASHA, 'asha'))
  assert.equal(await p.removeAll(ASHA, 'admin1'), 1)
  assert.equal(await p.verify(ASHA, 'y', await phone.sign({ ...(await p.ask(ASHA, 'y')), allowCredentials: [{ id: (two as { id: string }).id, type: 'public-key' }] })), false)
  const events = await t.q<{ event: string }>(`SELECT "event" FROM "CoworkerRecord" WHERE "organizationId" = 'firm-p' AND "event" LIKE 'device%' ORDER BY "seq" DESC LIMIT 2`)
  assert.deepEqual(events.map((x) => x.event), ['devices-reset', 'device-removed'])
})

test('a wrong Forge address in the settings is refused at the start', { skip }, () => {
  for (const [siteId, o] of [['forge.example', 'http://forge.example'], ['forge.example', 'https://forge.example/'], ['forge.example', 'https://evilforge.example'], ['forge.example', 'https://forge.example.evil.test']] as const) {
    assert.throws(() => make({ siteId, origins: [o] }), { name: 'Error' }, o)
  }
  make({ siteId: 'forge.example', origins: ['https://app.forge.example'] })
})
