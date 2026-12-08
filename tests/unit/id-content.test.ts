// Gap A1: identity documents by their text. Same cases as test_id_content.py.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { identityReason } from '../../lib/privacy/id-content'
import { verhoeffValid } from '../../lib/privacy/sensitive'

let A = ''
for (let d = 0; d <= 9 && !A; d++) if (verhoeffValid(`98765432101${d}`)) A = `98765432101${d}`
const GROUPED = `${A.slice(0, 4)} ${A.slice(4, 8)} ${A.slice(8)}`

test('A1: Aadhaar, PAN, passport and financial documents by content', () => {
  assert.equal(identityReason(`Government of India\nTest Person\nDOB: 01/01/1990\nMale\n${GROUPED}\nAadhaar - Aam Aadmi ka Adhikar`), 'aadhaar')
  assert.equal(identityReason(`भारत सरकार\nजन्म तिथि: 01/01/1990\nपुरुष\n${GROUPED}`), 'aadhaar')
  assert.equal(identityReason(`Unique Identification Authority of India\nEnrolment No.\n${GROUPED}`), 'aadhaar')
  assert.equal(identityReason('INCOME TAX DEPARTMENT  GOVT. OF INDIA\nPermanent Account Number\nABCPE1234F\nTEST PERSON'), 'pan_card')
  assert.equal(identityReason('REPUBLIC OF INDIA\nPassport No. K1234567\nSurname TEST'), 'passport')
  assert.equal(identityReason('INDIAN INCOME TAX RETURN ACKNOWLEDGEMENT\nPAN ABCPE1234F\nAssessment Year 2024-25'), 'financial_document')
  assert.equal(identityReason('Statement of Account\nAccount No: 123456789012\nOpening balance'), 'financial_document')
})

test('A1: ordinary documents are not identity documents', () => {
  assert.equal(identityReason('TAX INVOICE\nTrijya Design Studio\nPAN: ABCPE1234F\nGSTIN 05ABCPE1234F1Z5\nArchitectural fees'), null)
  assert.equal(identityReason(`Government of India\nNational Building Code 2016\nTable 4 ${A} 1.75 2.0\nFAR for residential`), null)
  assert.equal(identityReason('Proposal for the Regional Passport Office building, Dehradun. Republic Day parade ground.'), null)
  assert.equal(identityReason('MDDA Building Bye-laws. Plot 150-250 sq m. FAR 1.70. Coverage 65%.'), null)
  assert.equal(identityReason(''), null)
  // Hindi "आधार" meaning "basis", next to a grouped number: not an Aadhaar.
  assert.equal(identityReason(`शासनादेश के आधार पर खसरा संख्या ${GROUPED} पर भवन मानचित्र स्वीकृत`), null)
})
