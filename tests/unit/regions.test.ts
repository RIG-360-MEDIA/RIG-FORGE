// Gap B4: state detection from folder names does not misread ordinary words.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { stateOfFolder } from '../../lib/rag/regions'

test('B4: "Set up", master plans and horsepower are not states', () => {
  assert.equal(stateOfFolder('Office set up docs'), null)
  assert.equal(stateOfFolder('Set_Up'), null)
  assert.equal(stateOfFolder('MP 2041 Dehradun'), 'Uttarakhand')
  assert.equal(stateOfFolder('MPD 2021'), null)
  assert.equal(stateOfFolder('MP 2041'), null)
  assert.equal(stateOfFolder('Pump 5 HP specs'), null)
})

test('B4: real abbreviations and names still work', () => {
  assert.equal(stateOfFolder('UP'), 'Uttar Pradesh')
  assert.equal(stateOfFolder('UP Bylaws 2008'), 'Uttar Pradesh')
  assert.equal(stateOfFolder('34 MP'), 'Madhya Pradesh')
  assert.equal(stateOfFolder('HP Bye Laws'), 'Himachal Pradesh')
  assert.equal(stateOfFolder('UTTAR PRADESH'), 'Uttar Pradesh')
  assert.equal(stateOfFolder('MDDA_UTTARAKHAND'), 'Uttarakhand')
  assert.equal(stateOfFolder('Madhya Pradesh'), 'Madhya Pradesh')
})
