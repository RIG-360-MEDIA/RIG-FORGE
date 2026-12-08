// Gap B3: the state or city in a bylaws question, in English, Hindi and romanised Hindi.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { placeOf, placesIn } from '../../lib/rag/place'

const stateOf = (q: string) => placeOf(q)?.state ?? null

test('B3: Dehradun in every spelling is Uttarakhand', () => {
  for (const q of ['FAR for 200 sq m plot in Dehradun', 'देहरादून में 200 वर्ग मीटर का FAR', 'ddun setback for 300 sqm', 'dehradoon coverage', 'D.Dun parking', 'Dehra Dun FAR']) {
    assert.equal(stateOf(q), 'Uttarakhand', q)
    assert.equal(placeOf(q)?.city, 'Dehradun', q)
  }
})

test('B3: Lucknow and other cities, in English and Hindi', () => {
  assert.equal(stateOf('setback in lucknow'), 'Uttar Pradesh')
  assert.equal(stateOf('लखनऊ में पार्किंग'), 'Uttar Pradesh')
  assert.equal(stateOf('lakhnau me FAR kitna'), 'Uttar Pradesh')
  assert.equal(stateOf('Mumbai FSI'), 'Maharashtra')
  assert.equal(stateOf('FAR in Bangalore'), 'Karnataka')
  assert.equal(stateOf('setback in Gurgaon'), 'Haryana')
  assert.equal(stateOf('गुरुग्राम में सेटबैक'), 'Haryana')
  assert.equal(stateOf('मसूरी में एफ.ए.आर.'), 'Uttarakhand')
  assert.equal(stateOf('FAR in Noida'), 'Uttar Pradesh')
})

test('B3: every state and UT by name, and Hindi names', () => {
  const names: Array<[string, string]> = [
    ['Andhra Pradesh', 'Andhra Pradesh'], ['Arunachal Pradesh', 'Arunachal Pradesh'], ['Assam', 'Assam'], ['Bihar', 'Bihar'],
    ['Chhattisgarh', 'Chhattisgarh'], ['Goa', 'Goa'], ['Gujarat', 'Gujarat'], ['Haryana', 'Haryana'], ['Himachal Pradesh', 'Himachal Pradesh'],
    ['Jharkhand', 'Jharkhand'], ['Karnataka', 'Karnataka'], ['Kerala', 'Kerala'], ['Madhya Pradesh', 'Madhya Pradesh'],
    ['Maharashtra', 'Maharashtra'], ['Manipur', 'Manipur'], ['Meghalaya', 'Meghalaya'], ['Mizoram', 'Mizoram'], ['Nagaland', 'Nagaland'],
    ['Odisha', 'Odisha'], ['Punjab', 'Punjab'], ['Rajasthan', 'Rajasthan'], ['Sikkim', 'Sikkim'], ['Tamil Nadu', 'Tamil Nadu'],
    ['Telangana', 'Telangana'], ['Tripura', 'Tripura'], ['Uttar Pradesh', 'Uttar Pradesh'], ['Uttarakhand', 'Uttarakhand'],
    ['West Bengal', 'West Bengal'], ['Delhi', 'Delhi'], ['Chandigarh', 'Chandigarh'], ['Puducherry', 'Puducherry'], ['Ladakh', 'Ladakh'],
    ['Lakshadweep', 'Lakshadweep'], ['Jammu and Kashmir', 'Jammu and Kashmir'], ['Andaman and Nicobar Islands', 'Andaman and Nicobar Islands'],
    ['उत्तराखंड', 'Uttarakhand'], ['उत्तराखण्ड', 'Uttarakhand'], ['उत्तर प्रदेश', 'Uttar Pradesh'], ['महाराष्ट्र', 'Maharashtra'],
    ['दिल्ली', 'Delhi'], ['राजस्थान', 'Rajasthan'], ['पश्चिम बंगाल', 'West Bengal'], ['तमिलनाडु', 'Tamil Nadu'], ['छत्तीसगढ़', 'Chhattisgarh'],
    ['uttrakhand', 'Uttarakhand'], ['uttar pardesh', 'Uttar Pradesh'], ['dilli', 'Delhi'],
  ]
  for (const [name, state] of names) assert.equal(stateOf(`FAR rules in ${name}`), state, name)
})

test('B3: two-letter abbreviations only in capitals and only past the regions.ts guards', () => {
  assert.equal(stateOf('FAR in UP for 200 sqm'), 'Uttar Pradesh')
  assert.equal(stateOf('setback rules MP'), 'Madhya Pradesh')
  assert.equal(stateOf('J&K bylaws FAR'), 'Jammu and Kashmir')
  assert.equal(stateOf('set up a meeting'), null)
  assert.equal(stateOf('far up to 200 sqm'), null)
  assert.equal(stateOf('FAR UP TO 200 SQM'), null)
  assert.equal(stateOf('5 HP pump'), null)
  assert.equal(stateOf('MP 2041 land use'), null)
})

test('B3: everyday words that are also place names are not places', () => {
  assert.equal(stateOf('thane ka kaam'), null)
  assert.equal(stateOf('Thane setback'), 'Maharashtra')
  assert.equal(stateOf('woh ghar gaya'), null)
  assert.equal(stateOf('what is the FAR'), null)
})

test('B3: several states named -> no single state', () => {
  assert.deepEqual(placesIn('compare Delhi and UP setbacks').states, ['Delhi', 'Uttar Pradesh'])
  assert.equal(placeOf('compare Delhi and UP setbacks'), null)
  // A city and its own state are one state.
  assert.equal(stateOf('Dehradun, Uttarakhand FAR'), 'Uttarakhand')
})

test('B3: authorities name their state', () => {
  assert.equal(stateOf('MDDA basement rules'), 'Uttarakhand')
  assert.equal(stateOf('LDA setback'), 'Uttar Pradesh')
  assert.equal(stateOf('DDA FAR'), 'Delhi')
})
