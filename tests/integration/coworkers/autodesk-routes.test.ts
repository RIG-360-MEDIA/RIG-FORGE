// The page's way to Autodesk through the real routes: who may turn it on, who sees what, and where a person lands.
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'

import { skip } from './harness'
import { routeWorld, type Routes } from './route-world'

const SECRET = ['Secret', 'Of', 'Forge', '123'].join('')
let r: Routes
interface View { setUp: boolean; on: boolean; admin: boolean; state: string; words: string }

before(async () => { if (skip) return; Object.assign(process.env, { APS_CLIENT_ID: 'ForgeNumber123', APS_CLIENT_SECRET: SECRET }); r = await routeWorld() })
after(async () => { if (skip) return; await r.close(); delete process.env.APS_CLIENT_ID; delete process.env.APS_CLIENT_SECRET })
beforeEach(async () => { if (skip) return; await r.t.q(`DELETE FROM "CoworkerAutodeskSignIn"`); await r.t.q(`DELETE FROM "CoworkerAutodeskFirm"`) })

test('only an admin turns it on, for the own firm; before that nobody can begin', { skip }, async () => {
  assert.deepEqual(await r.ok<View>(r.get('asha', 'autodesk')).then((v) => [v.setUp, v.on, v.admin, v.state]), [true, false, false, 'none'])
  await r.no(r.post('asha', 'autodesk', { what: 'turn', on: true }), 403)
  await r.no(r.post('asha', 'autodesk', { what: 'begin', comments: false }), 409)
  await r.ok(r.post('boss', 'autodesk', { what: 'turn', on: true }))
  assert.equal((await r.ok<View>(r.get('asha', 'autodesk'))).on, true)
  assert.equal((await r.ok<View>(r.get('zoya', 'autodesk'))).on, false)
  await r.no(r.get(null, 'autodesk'), 401)
  await r.no(r.post(null, 'autodesk', { what: 'out' }), 401)
})

test('beginning gives the address at Autodesk, with Forge as the place to come back to; another site cannot begin', { skip }, async () => {
  await r.ok(r.post('boss', 'autodesk', { what: 'turn', on: true }))
  assert.equal((await r.post('asha', 'autodesk', { what: 'begin', comments: false }, { origin: 'https://evil.example' })).status, 403)
  const { address } = await r.ok<{ address: string }>(r.post('asha', 'autodesk', { what: 'begin', comments: false }))
  const u = new URL(address)
  assert.deepEqual([u.origin, u.searchParams.get('redirect_uri'), u.searchParams.get('scope'), u.searchParams.get('client_id')], ['https://developer.api.autodesk.com', 'https://forge.example/api/coworkers/autodesk/signed-in', 'openid email data:read', 'ForgeNumber123'])
  assert.ok(!address.includes(SECRET))
  assert.equal((await r.post('asha', 'autodesk', { what: 'begin', comments: false, userId: 'ravi' })).status, 400, 'nobody begins for somebody else')
})

test('coming back leads on to the page without the code; a stranger to the sign-in takes nothing over', { skip }, async () => {
  await r.ok(r.post('boss', 'autodesk', { what: 'turn', on: true }))
  const { address } = await r.ok<{ address: string }>(r.post('asha', 'autodesk', { what: 'begin', comments: true }))
  const back = `autodesk/signed-in?code=CODE77&state=${encodeURIComponent(new URL(address).searchParams.get('state')!)}`
  const wrong = await r.get('ravi', back)
  assert.deepEqual([wrong.status, wrong.headers.get('location')], [303, '/dashboard/coworkers?autodesk=autodesk-wrong-answer'])
  const good = await r.get('asha', back)
  assert.deepEqual([good.status, good.headers.get('location'), good.headers.get('referrer-policy')], [303, '/dashboard/coworkers?autodesk=yes', 'no-referrer'])
  assert.equal((await r.ok<View>(r.get('asha', 'autodesk'))).state, 'finishing')
  assert.equal((await r.ok<View>(r.get('ravi', 'autodesk'))).state, 'none')
  const shown = JSON.stringify((await r.get('asha', 'autodesk')).data)
  assert.ok(!shown.includes('CODE77') && !shown.includes('v1:'))
})
