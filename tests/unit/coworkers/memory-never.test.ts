// What is never learned (HE2): faults of a day, things only so today, and guesses. In three ways of writing.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { neverLearn } from '../../../lib/coworkers/memory-never'

const NEVER: Array<[string, string]> = [
  ['broken', 'The tender site does not work'], ['broken', 'The portal is down.'], ['broken', 'Website is not opening in Chrome'], ['broken', 'The mail connection is not available'], ['broken', 'Could not open the drawing link'],
  ['broken', 'GeM portal gives an error on login'], ['broken', 'The search tool failed'], ['broken', "The bank site can't be reached"], ['broken', 'The site is not loading'],
  ['broken', 'Tender site nahi chal raha'], ['broken', 'portal khul nahi raha hai'], ['broken', 'website band hai'], ['broken', 'login kaam nahi karta'], ['broken', 'link kharab hai'],
  ['broken', 'पोर्टल नहीं खुल रहा'], ['broken', 'टेंडर की साइट बंद है'], ['broken', 'लॉगिन काम नहीं कर रहा'], ['broken', 'वेबसाइट डाउन है'],
  ['fleeting', 'Busy at the moment'], ['fleeting', 'sirf aaj A3 chahiye'], ['fleeting', 'इस बार नीला रंग'], ['guess', 'The client probably likes blue'], ['guess', 'shayad unko marble pasand hai'], ['guess', 'शायद बजट कम है'],
]
const WORTH = [
  'Always use metric units', 'The site is closed on Sunday', 'Site office is not on the main road', 'The building site does not open before 9', 'Doors on stairs must be 2-hour doors', 'The client does not want marble', 'Ramesh is the site engineer',
  'Tender documents go to the EE office in two copies', 'The lift does not stop at the podium', 'Drawings are sent as PDF, never as DWG', 'Site Sunday ko band rehti hai', 'Client ko marble pasand nahi hai', 'chhat ki waterproofing do baar', 'साइट इंजीनियर रमेश हैं', 'क्लाइंट को संगमरमर नहीं चाहिए', 'रविवार को काम नहीं होता',
  'Sign letters as Ar. Asha', 'The portal of the city is https://example.org/tenders', 'Log in is done by the person, never by a coworker', 'Submit tenders on the portal one day early',
]
test('what is never learned is seen in English, Hindi and Hindi in English letters', () => {
  for (const [why, text] of NEVER) assert.equal(neverLearn(text), why, text)
})
test('what is worth knowing is let through, also when it says "not" or "site"', () => {
  for (const text of WORTH) assert.equal(neverLearn(text), null, text)
})
test('a very long text is quick', () => {
  const at = Date.now()
  neverLearn('the portal and the site and the link '.repeat(3000)); neverLearn('a'.repeat(200_000)); neverLearn('does not '.repeat(20_000))
  assert.ok(Date.now() - at < 1000, `${Date.now() - at} ms`)
})
