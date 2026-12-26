// Pure parts of looking at a window by picture: reading a place out of an answer, and which titles are private.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { windowRefusal } from '../../../lib/coworkers/refusals'
import { placeIn } from '../../../lib/coworkers/close-look'

test('a place is two numbers from 0 to 1000 and nothing else', () => {
  assert.deepEqual(placeIn('512 80'), { x: 512, y: 80 })
  assert.deepEqual(placeIn('(512.4, 80.6)'), { x: 512, y: 81 })
  assert.deepEqual(placeIn('0 1000'), { x: 0, y: 1000 })
  for (const s of ['', 'none', '512', '1 2 3', '1001 5', '5 1001', 'None: 5 5', 'x y']) assert.equal(placeIn(s), null, s)
})

test('a place in the ways seeing models write it', () => {
  // The forms are those of divemakeup's own tests (vlm_openai.go).
  for (const s of ['{"found":true,"x":500,"y":250,"confidence":0.95}', '{"point":[500,250]}', '```json\n{"point_2d": [500, 250], "label": "Save"}\n```', '[{"bbox_2d":[400,200,600,300],"label":"Save"}]', '{"coordinates":[500,250]}', '[500, 250]', '[400,200,600,300]', 'It is here: {"bbox":[400,200,600,300]}']) assert.deepEqual(placeIn(s), { x: 500, y: 250 }, s)
  for (const s of ['{"found":false}', '{"found":false,"x":1,"y":2}', '{"x":500}', '{"point":[1200,300]}', '{"point":[-5,300]}', '-5 300', '[{"bbox_2d":[1,2,3,4]},{"bbox_2d":[5,6,7,8]}]', '[1,2,3]', '{"note":"12 and 30"}', '{"x":12,"y":']) assert.equal(placeIn(s), null, s)
})

test('private windows by their title, and ordinary ones that look a little alike', () => {
  for (const s of ['Sign in - Example', 'Log in', 'LOGIN', 'Log-in page', 'Example Bank', 'Net Banking', 'KeePassXC', 'database.kdbx - KeePass', 'Bitwarden', '1Password', 'Password', 'Enter your PIN', 'One-time code', 'New tab - Incognito', 'InPrivate browsing', 'My Wallet', 'UPI', 'साइन इन', 'लॉगिन', 'बैंक खाता', 'Two-step authentication', 'S\u200bign in']) assert.notEqual(windowRefusal(s), null, s)
  for (const s of ['Riverbank walk.dwg', 'Signage plan', 'Login lobby? no: Loggia plan'.slice(17), 'Plan.dwg - Drawing', 'Pinewood villa', 'Embankment section', 'PIN code 110001 map', 'Notebook', '']) assert.equal(windowRefusal(s), null, s)
  assert.equal(windowRefusal('Vault - Bitwarden'), 'N04')
  assert.equal(windowRefusal('Sign in'), 'N02')
})
