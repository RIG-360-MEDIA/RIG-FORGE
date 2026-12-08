// Registry proposals (B1, B2, B6, B7): conservative, with evidence.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { proposeRegistryEntry } from '../../lib/registry/propose'

test('registry: MDDA bylaws in a state folder', () => {
  const p = proposeRegistryEntry('/utility data/By_Laws/MDDA UTTARAKHAND/MDDA Building Bye-laws 2011.pdf', 'Mussoorie Dehradun Development Authority Building Bye-laws 2011')
  assert.equal(p.jurisdictionState, 'Uttarakhand')
  assert.equal(p.authority, 'MDDA')
  assert.equal(p.docType, 'bylaw')
  assert.equal(p.year, 2011)
  assert.equal(p.status, 'unknown', 'no notification reference: a person decides')
  assert.ok(p.evidence.jurisdictionState && p.evidence.docType)
})

test('registry: drafts and bills are never proposed as notified', () => {
  assert.equal(proposeRegistryEntry('/utility data/By_Laws/MDDA UTTARAKHAND/DRAFT.pdf').status, 'draft')
  const bill = proposeRegistryEntry('/utility data/By_Laws/UTTARAKHAND/UK(UP_Zamindari_Abolition)(A)_Bill_2025.pdf')
  assert.equal(bill.docType, 'bill')
  assert.equal(bill.status, 'draft')
  assert.equal(bill.year, null)
})

test('registry: notified only with a reference on the title page', () => {
  const p = proposeRegistryEntry('/utility data/By_Laws/UTTAR PRADESH/UP Building Bye Laws 2008.pdf', 'Notification No. 1234/8-3-08 dated ... published in the Gazette')
  assert.equal(p.jurisdictionState, 'Uttar Pradesh')
  assert.equal(p.status, 'notified')
})

test('registry: NBC, BIS model and master plan types', () => {
  assert.equal(proposeRegistryEntry('/utility data/By_Laws/CENTRAL/NBC 2016 Vol 1.pdf').docType, 'national_code')
  const bis = proposeRegistryEntry('/utility data/By_Laws/BIS/States/Uttarakhand/20240115-Uttarakhand-Final-Standardized-Development-and-Building-Regulations.pdf')
  assert.equal(bis.docType, 'model_regulation')
  assert.notEqual(bis.status, 'notified')
  const mp = proposeRegistryEntry('/utility data/By_Laws/MDDA UTTARAKHAND/Master Plan 2041 Dehradun.pdf')
  assert.equal(mp.docType, 'master_plan')
  assert.equal(mp.year, null)
})
