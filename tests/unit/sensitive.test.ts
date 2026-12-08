// Gaps A1, A2 (invariant I-3): identity numbers never leave unmasked.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isIdentityDocument, maskSensitive, normaliseDigits, verhoeffValid } from '../../lib/privacy/sensitive'

// Build a checksum-valid 12-digit number (synthetic, not a real Aadhaar).
function withVerhoeff(eleven: string): string {
  for (let d = 0; d <= 9; d++) if (verhoeffValid(eleven + d)) return eleven + d
  throw new Error('unreachable')
}
const SYNTH = withVerhoeff('23456789012')

test('A2: Verhoeff accepts valid and rejects one-digit changes', () => {
  assert.equal(verhoeffValid(SYNTH), true)
  const bad = SYNTH.slice(0, 11) + String((Number(SYNTH[11]) + 1) % 10)
  assert.equal(verhoeffValid(bad), false)
})

test('A2: Aadhaar masked in plain, grouped and Devanagari forms', () => {
  const grouped = `${SYNTH.slice(0, 4)} ${SYNTH.slice(4, 8)} ${SYNTH.slice(8)}`
  const deva = SYNTH.replace(/\d/g, (d) => String.fromCharCode(0x0966 + Number(d)))
  for (const s of [`Aadhaar ${SYNTH}`, grouped, `UID: ${grouped}.`, `आधार संख्या ${deva}`]) {
    const r = maskSensitive(s)
    assert.equal(r.found.aadhaar, 1, s)
    assert.ok(!r.text.includes(SYNTH.slice(4, 8)), r.text)
  }
})

test('A2: ordinary 12-digit numbers that fail the checksum are left alone', () => {
  const bad = SYNTH.slice(0, 11) + String((Number(SYNTH[11]) + 1) % 10)
  assert.equal(maskSensitive(`Survey no ${bad}`).found.aadhaar, 0)
  assert.equal(maskSensitive('Plot area 2000 sq m, FAR 1.75, 1200-1500 sqm').found.aadhaar, 0)
})

test('A2: a bare 12-digit run in a table is left alone; figures keep their script', () => {
  // A checksum-valid run with no Aadhaar word nearby: concatenated table cells.
  const r = maskSensitive(`Relaxation table 150 250 ${SYNTH} 1.75 2.0`)
  assert.equal(r.found.aadhaar, 0)
  assert.ok(r.text.includes(SYNTH))
  // Devanagari figures are never rewritten to ASCII.
  const hi = 'भूखण्ड क्षेत्रफल २०० वर्ग मीटर, एफ.ए.आर. १.७५'
  assert.equal(maskSensitive(hi).text, hi)
  const mixed = maskSensitive(`आधार ${SYNTH.replace(/\d/g, (d) => String.fromCharCode(0x0966 + Number(d)))}, क्षेत्रफल २००`)
  assert.equal(mixed.found.aadhaar, 1)
  assert.ok(mixed.text.endsWith('क्षेत्रफल २००'), mixed.text)
})

test('A2: PAN, passport (with context) and bank account masked', () => {
  const r = maskSensitive('PAN ABCPE1234F; passport no. K1234567; A/c No: 123456789012345 IFSC SBIN0001234')
  assert.equal(r.found.pan, 1)
  assert.equal(r.found.passport, 1)
  assert.equal(r.found.bank_account, 1)
  assert.ok(!/ABCPE1234F|K1234567|123456789012345/.test(r.text), r.text)
  // Without the word passport, a letter + 7 digits is left alone (drawing codes).
  assert.equal(maskSensitive('Drawing K1234567 rev B').found.passport, 0)
})

test('A1: identity and financial document names are recognised', () => {
  for (const n of [
    '/HR/Rahul/Aadhaar card.pdf', 'aadhar_front.jpg', 'PAN Card Scan.pdf', 'pan_copy.pdf',
    'Passport-2021.pdf', 'ITR-V 2024-25.pdf', 'Form16_FY24.pdf', 'Salary Slip Oct.pdf',
    'bank statement march.pdf', '/HR/Aadhaar/scan001.pdf', 'आधार.pdf', 'Driving Licence.jpg',
    'adharcard.pdf', 'Adhar Card Front.jpg', 'Panjwani adhar card.pdf', 'eaadhaar_rahul.pdf',
  ]) assert.equal(isIdentityDocument(n), true, n)
  for (const n of [
    'MDDA Building Bye-laws 2025.pdf', 'Panel layout.dwg', 'Pantry detail.pdf', 'company.pdf',
    'Japan visit.pdf', 'Expansion plan.pdf', 'Litre.xlsx',
    '/Projects/SAHASTRADHARA RESORT/site plan.pdf', 'Shastradhara estimate.xlsx', 'sahastradharaheights.pdf',
  ]) assert.equal(isIdentityDocument(n), false, n)
})

test('digits from other Indian scripts normalise', () => {
  assert.equal(normaliseDigits('१२३ ੪੫੬ ௭௮௯'), '123 456 789')
})
