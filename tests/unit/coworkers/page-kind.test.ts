import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { kindNote, pageKind, wasSeen, type PageFacts, type PageKind } from '../../../lib/coworkers/page-kind'

const menu = 'Home | Tenders | Contact\nCity Works Office\n'
const long = 'This circular explains the rules for site visits and drawings. '.repeat(150)
const CASES: Array<[PageKind, PageFacts, string]> = [
  ['session-expired', { text: `${menu}Your session has expired. Please login again.` }, 'the usual one'],
  ['session-expired', { text: `${menu}Session Timed Out` }, 'short'],
  ['session-expired', { text: `${menu}Invalid session, start from the home page` }, 'invalid'],
  ['session-expired', { text: `${menu}You have been logged out` }, 'logged out'],
  ['session-expired', { text: `${menu}आपका सत्र समाप्त हो गया है` }, 'Hindi'],
  ['session-expired', { text: `${menu}कृपया फिर से लॉगिन करें` }, 'Hindi, again'],
  ['session-expired', { text: `${menu}No records found\nSession expired` }, 'both: the list is not to be believed'],
  ['session-expired', { text: 'Session expired', passwordField: true }, 'with a sign-in box below'],
  ['page', { text: `${menu}Your session will expire in 10 minutes\nTender 1\nTender 2` }, 'a warning is not the end'],
  ['page', { text: `Help\nIf your session has expired, log in again.\n${long}` }, 'a help text'],
  ['page', { text: `${menu}If your session has expired, open the start page.\nTender 14: road repair\nTender 15: school hall` }, 'a hint above a short list'],
  ['robot-check', { title: 'Just a moment...', text: 'example wants to check the connection' }, 'by title'],
  ['robot-check', { text: 'Verify you are human by completing the action below.' }, 'by words'],
  ['robot-check', { text: 'Please enter the captcha to continue' }, 'captcha wall'],
  ['robot-check', { text: 'मैं रोबोट नहीं हूँ' }, 'Hindi'],
  ['robot-check', { text: 'One more step', robotBox: true }, 'by box'],
  ['page', { text: `Contact us\nName\nMessage\n${long.slice(0, 1200)}`, robotBox: true }, 'a form that also has a check is a page'],
  ['sign-in', { text: `${menu}User name\nPassword\nForgot password?`, passwordField: true }, 'password box'],
  ['sign-in', { text: 'Bidder Login' }, 'by heading'],
  ['sign-in', { text: 'लॉग इन करें' }, 'Hindi'],
  ['page', { text: `${menu}Login\nTender list\n1 Road\n2 Bridge\n3 Hall`, rows: 3, passwordField: true }, 'a list with a small sign-in in the corner'],
  ['page', { text: `Login\n${long.slice(0, 1000)}`, passwordField: false }, 'only a link in the menu'],
  ['no-records', { text: `${menu}No records found`, rows: 0 }, 'empty list'],
  ['no-records', { text: `${menu}Showing 0 to 0 of 0 entries` }, 'table foot'],
  ['no-records', { text: `${menu}No tenders available` }, 'tenders'],
  ['no-records', { text: `${menu}कोई रिकॉर्ड नहीं मिला` }, 'Hindi'],
  ['no-records', { text: `${menu}कोई निविदा उपलब्ध नहीं है` }, 'Hindi, tender'],
  ['page', { text: `${menu}Road work\nBridge\nNo documents available`, rows: 2 }, 'one empty box beside a full list'],
  ['blank', { text: '' }, 'nothing'],
  ['blank', { text: 'Loading' }, 'almost nothing'],
  ['page', { text: 'Tender 14: road repair, closes 12 January' }, 'short but real'],
]

test('each page gets its true kind, in English and Hindi', () => {
  for (const [want, facts, name] of CASES) assert.equal(pageKind(facts), want, name)
})

test('only a really empty list may lead to "nothing found"; every other special kind says so', () => {
  for (const kind of ['session-expired', 'sign-in', 'robot-check', 'blank'] as const) assert.doesNotMatch(kindNote(kind)!, /^The list is really empty/)
  assert.match(kindNote('no-records')!, /really empty/)
  assert.equal(kindNote('page'), null)
})

test('a huge or odd page takes no time', () => {
  const began = Date.now()
  for (const t of ['session '.repeat(200_000), 'verify you '.repeat(100_000), 'no '.repeat(500_000), 'सत्र '.repeat(200_000), `${'a'.repeat(219)}\n`.repeat(5_000), 'session '.repeat(740), 'verify you '.repeat(130), 'no '.repeat(1_900), 'सत्र '.repeat(1_100), `login${' '.repeat(5_900)}x`]) pageKind({ text: t })
  assert.ok(Date.now() - began < 2_000, `${Date.now() - began} ms`)
})

test('what the plain page reader met: more ways to say empty, out of order and signed out; and pages that only sound like it', () => {
  const long = 'A page about session expired errors, captcha and login. No records found. '.repeat(100)
  assert.equal(pageKind({ title: 'Help', text: long }), 'page')
  for (const text of ['The hall is 404 sq m and opens at 5', 'No tree may be cut. The office is open.', 'Session 3 about water starts then.', 'There are no fees for this.']) assert.equal(pageKind({ title: 'Notice', text }), 'page', text)
  const cases: Array<[string, PageKind]> = [
    ['0 records found', 'no-records'], ['There are currently no open tenders', 'no-records'], ['Nothing to display', 'no-records'], ['कोई रिकॉर्ड नहीं मिला', 'no-records'], ['इस समय कोई निविदा उपलब्ध नहीं है।', 'no-records'],
    ['404 Not Found', 'not-working'], ['यह पेज अभी उपलब्ध नहीं है', 'not-working'], ['The site is under maintenance', 'not-working'], ['Service unavailable. No records found.', 'not-working'],
    ['Please sign in to continue', 'sign-in'], ['कृपया लॉगिन करें', 'sign-in'], ['Enter the captcha shown', 'robot-check'], ['Session timed out', 'session-expired'], ['', 'blank'], ['Loading 40 % ...', 'blank'], ['Please wait', 'blank'], ['Tender 14: school hall', 'page'],
  ]
  for (const [text, kind] of cases) assert.equal(pageKind({ text }), kind, text)
  assert.deepEqual((['page', 'no-records', 'not-working', 'blank', 'sign-in', 'robot-check', 'session-expired'] as const).filter(wasSeen), ['page', 'no-records'])
  assert.match(kindNote('not-working')!, /Do not say that nothing was found/)
})
