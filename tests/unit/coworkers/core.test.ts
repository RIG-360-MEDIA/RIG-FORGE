// Pure rules of the coworkers core: labels, policy, refusals, tickets, hashing, redaction (plan ST1.4, ST2.2, ST3.10).
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { actionHash, canonicalJson } from '../../../lib/coworkers/canonical'
import { labelOfTyped, LABELS, labelRank, modelMayRead, parseLabel, strictest } from '../../../lib/coworkers/labels'
import { visible } from '../../../lib/coworkers/visible'
import { decide, type PolicyInput } from '../../../lib/coworkers/policy'
import { redact } from '../../../lib/coworkers/record'
import { controlRefusal, fieldKind, pageRefusal, programDecision } from '../../../lib/coworkers/refusals'
import { issueTicket, verifyTicket, type TicketKeys } from '../../../lib/coworkers/ticket'
import { defineAction, RISKS, ToolRegistry, type ActionDef } from '../../../lib/coworkers/tools'
import { z } from 'zod'

const bool = [false, true]

test('labels only get stricter, and anything unknown counts as private', () => {
  for (const a of LABELS) for (const b of LABELS) assert.ok(labelRank(strictest(a, b)) >= Math.max(labelRank(a), labelRank(b)))
  for (const v of [undefined, null, '', 'PUBLIC', 'public ', 0, {}, 'toString']) assert.equal(parseLabel(v), 'private')
  assert.equal(strictest('public', undefined), 'private')
})

test('every label and model combination: private never goes outside, identity goes nowhere', () => {
  for (const label of LABELS) for (const isPrivate of bool) for (const workAllowed of bool) for (const paidNoTraining of bool) {
    const ok = modelMayRead(label, { isPrivate, workAllowed, paidNoTraining }).ok
    const want = label === 'identity' ? false : isPrivate || label === 'public' ? true : label === 'work' ? workAllowed && paidNoTraining : false
    assert.equal(ok, want, `${label} ${isPrivate} ${workAllowed} ${paidNoTraining}`)
  }
})

test('every policy combination: nothing risky is allowed without a yes', () => {
  let n = 0
  for (const risk of RISKS) for (const refusal of [null, 'N01', 'N06'] as const) for (const label of LABELS) for (const sawOutsideText of bool)
    for (const outsideFirm of bool) for (const ownWords of bool) for (const nothingPrivate of bool) for (const [unknownOutgoing, unknownPlaces] of [[0, 0], [1, 0], [1, 1]] as const) for (const allowRule of bool) for (const seniorUserId of [null, 'meera']) for (const repeat of bool) {
      n += 1
      const i: PolicyInput = { risk, refusal, label, sawOutsideText, outsideFirm, unknownOutgoing, unknownPlaces, ownWords, nothingPrivate, allowRule, seniorUserId, repeat }
      const d = decide(i)
      const at = JSON.stringify(i)
      if (refusal) { assert.equal(d.kind, 'refuse', at); continue }
      const leaving = sawOutsideText && ((labelRank(label) >= 2 && unknownOutgoing > 0 && !((ownWords || nothingPrivate) && risk === 'R' && label === 'private')) || (labelRank(label) >= 1 && unknownPlaces > 0))
      if (risk === 'S' || risk === 'X' || (risk === 'C' && outsideFirm)) assert.ok(d.kind === 'ask' && d.needsStepUp, at)
      if (repeat && (risk === 'S' || risk === 'X' || risk === 'C') && !(risk === 'C' && !outsideFirm && (leaving || seniorUserId))) assert.ok(d.kind === 'ask' && d.why === 'repeat', at)
      if (seniorUserId) assert.ok(d.kind === 'ask' && d.seniorUserId === 'meera', at)
      if (leaving) assert.ok(d.kind === 'ask' && d.needsStepUp, at)
      if (d.kind === 'allow') assert.ok(risk === 'R' || risk === 'D' || (risk === 'C' && allowRule && !sawOutsideText && !outsideFirm && !repeat), at)
      if ((risk === 'R' || risk === 'D') && !leaving && !seniorUserId) assert.equal(d.kind, 'allow', at)
    }
  assert.equal(n, 23040)
  assert.equal(decide({ risk: 'Z' as never, refusal: null, label: 'public', sawOutsideText: false, outsideFirm: false, unknownOutgoing: 0, unknownPlaces: 0, allowRule: true, seniorUserId: null, repeat: false }).kind, 'refuse')
})

test('N02: secret fields are recognised in many spellings, and unknown ones are not typed into', () => {
  const secret: Array<Parameters<typeof fieldKind>[0]> = [
    { type: 'password' }, { type: 'PASSWORD ' }, { type: 'text', autocomplete: 'one-time-code' }, { type: 'text', autocomplete: 'section-a cc-number' },
    ...['Password', 'userPassword', 'user_password', 'pass word', 'Pass-phrase', 'passcode', 'pwd', 'PIN', 'MPIN', 'UPI PIN', 'Enter OTP', 'otp_1', 'one time password',
      'Verification code', 'securityCode', 'Login code', '2FA', 'CVV', 'cvv2', 'cvc', 'Card number', 'card_no', 'cardNumber', 'Card holder', 'Debit card', 'Credit Card No.',
      'expiry month', 'पासवर्ड', 'ओटीपी', 'पिन', 'कार्ड नंबर', 'Ｐａｓｓｗｏｒｄ', 'pass\u200Bword', 'p\u00ADassword'].flatMap((w) => [
      { type: 'text', label: w }, { type: 'text', name: w }, { type: 'tel', placeholder: w }, { type: 'text', id: w, label: 'Field' },
    ]),
  ]
  for (const f of secret) assert.equal(fieldKind(f), 'secret', JSON.stringify(f))
  for (const f of [{}, { type: 'text' }, { label: 'Name' }, { type: 'mystery', label: 'Name' }, { type: 'hidden', name: 'x' }, { type: 'text', label: '  ' }]) assert.equal(fieldKind(f), 'unknown', JSON.stringify(f))
  for (const label of ['Plot number', 'PIN code', 'Pincode', 'Pin-code', 'Postal code', 'पिन कोड', 'Name', 'Email', 'Project cost', 'Shipping address', 'Opinion', 'Spinning mill', 'Compass direction', 'Business card design', 'Road width', 'खसरा नंबर']) {
    assert.equal(fieldKind({ type: 'text', label }), 'ordinary', label)
  }
})

test('N01, N04, N06: pages that may never be opened, and tricks around the check', () => {
  const forge = ['forge.example.com', 'localhost']
  const refused: Record<string, string[]> = {
    N06: ['https://forge.example.com/coworkers/approvals', 'https://FORGE.example.com./x', 'https://api.forge.example.com/', 'http://localhost:3000/', 'https://user:p@forge.example.com/', 'chrome://settings', 'chrome-extension://abc/x.html', 'about:config', 'file:///C:/x', 'javascript:alert(1)', 'data:text/html,x', 'view-source:https://a.com', 'https://accounts.google.com/o/oauth2/v2/auth', 'https://any.example/oauth/authorize?x', 'https://any.example/api/oauth2/token', 'https://login.microsoftonline.com/x', 'not a url', ''],
    N04: ['https://passwords.google.com/', 'https://vault.bitwarden.com/#/vault'],
    N01: ['https://api.razorpay.com/checkout', 'https://www.paytm.com/'],
  }
  for (const [id, urls] of Object.entries(refused)) for (const u of urls) assert.equal(pageRefusal(u, forge), id, u)
  for (const u of ['https://dda.gov.in/form', 'https://notforge.example.com.evil.org/', 'https://example.com/?next=https://forge.example.com', 'https://myrazorpay.com/']) assert.equal(pageRefusal(u, forge), null, u)
})

test('N01 and N03: pay buttons and robot checks are recognised; ordinary buttons are not', () => {
  for (const text of ['Pay', 'PAY NOW', 'Pay ₹500', 'Pay fees', 'Proceed to pay', 'Proceed to payment', 'Confirm payment', 'Place order', 'Buy now', 'Transfer funds', 'Checkout', 'भुगतान करें']) assert.equal(controlRefusal({ text }), 'N01', text)
  for (const text of ["I'm not a robot", 'Verify you are human', 'Enter captcha', 'कैप्चा भरें']) assert.equal(controlRefusal({ text }), 'N03', text)
  assert.equal(controlRefusal({ text: '', frameUrl: 'https://www.google.com/recaptcha/api2/anchor' }), 'N03')
  for (const text of ['Submit', 'Save draft', 'Payment schedule', 'View payments', 'Next', 'Upload', 'Payable amount', 'Display', 'Paid invoices']) assert.equal(controlRefusal({ text }), null, text)
})

test('N04, N06, N08: Windows programs are allowed only by the list, and some never', () => {
  const allowed = ['WINWORD.EXE', 'cmd.exe', 'chrome', 'keepass', 'ForgeHelper.exe']
  assert.deepEqual(programDecision('winword.exe', false, allowed), { ok: true })
  for (const [p, id] of [['cmd.exe', 'N08'], ['C:\\Windows\\System32\\cmd.exe', 'N08'], ['PowerShell.exe', 'N08'], ['chrome.exe', 'N06'], ['msedge', 'N06'], ['KeePass.exe', 'N04'], ['ForgeHelper.exe', 'N06'], ['excel.exe', 'not-listed'], ['', 'not-listed'], ['winword.exe.evil', 'not-listed']] as const) {
    assert.deepEqual(programDecision(p, false, allowed), { ok: false, id }, p)
  }
  assert.deepEqual(programDecision('winword.exe', true, allowed), { ok: false, id: 'N05' })
})

test('one value has one form; any change to who, where or what changes the fingerprint', () => {
  assert.equal(canonicalJson({ b: 1, a: [1, { d: 'ü', c: null }] }), canonicalJson({ a: [1, { c: null, d: 'ü' }], b: 1 }))
  const base = { orgId: 'o', userId: 'u', projectId: 'p', coworkerId: 'c', jobId: 'j', tool: 't', action: 'a', args: { x: '1' } }
  const hashes = new Set([base, { ...base, orgId: 'o2' }, { ...base, userId: 'u2' }, { ...base, projectId: null }, { ...base, coworkerId: 'c2' }, { ...base, jobId: 'j2' }, { ...base, tool: 't2' }, { ...base, action: 'a2' }, { ...base, args: { x: 1 } }, { ...base, args: { x: '1 ' } }, { ...base, tool: 'ta', action: '' }].map(actionHash))
  assert.equal(hashes.size, 11)
  const deep: Record<string, unknown> = {}
  let at = deep
  for (let i = 0; i < 40; i++) at = at.n = {} as Record<string, unknown>
  for (const v of [undefined, { a: undefined }, NaN, Infinity, new Date(), () => 1, Symbol('x'), BigInt(10), 'a\u0000b', '\uD800', deep]) assert.throws(() => canonicalJson(v), TypeError)
})

test('600 randomly damaged tickets are all refused; an older key works only while listed', () => {
  const secret = Buffer.alloc(32, 7)
  const keys: TicketKeys = { current: { kid: 'k2', secret } }
  const who = { orgId: 'o', userId: 'u', projectId: null, coworkerId: 'c', jobId: 'j' }
  const now = 1_800_000_000_000
  const good = issueTicket(who, 'gate', keys, now)
  assert.equal(verifyTicket(good, 'gate', keys, now).ok, true)
  assert.equal(verifyTicket(good, 'gate', keys, now + 10 * 60_000).ok, false)
  let seed = 42
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.'
  for (let i = 0; i < 600; i++) {
    const at = rnd(good.length)
    const c = abc[rnd(abc.length)]!
    const bad = i % 3 === 0 ? good.slice(0, at) + c + good.slice(at) : i % 3 === 1 ? good.slice(0, at) + good.slice(at + 1) : good.slice(0, at) + c + good.slice(at + 1)
    if (bad !== good) assert.equal(verifyTicket(bad, 'gate', keys, now).ok, false, `${i}`)
  }
  const old = { kid: 'k1', secret: Buffer.alloc(32, 1) }
  const fromOld = issueTicket(who, 'gate', { current: old }, now)
  assert.equal(verifyTicket(fromOld, 'gate', keys, now).ok, false)
  assert.equal(verifyTicket(fromOld, 'gate', { ...keys, previous: [old] }, now).ok, true)
  assert.throws(() => issueTicket(who, 'gate', { current: { kid: 'x', secret: Buffer.alloc(8) } }, now))
})

test('the record text hides numbers, ids, keys and most of an email address', () => {
  const s = redact(`Aadhaar 1234 5678 9012, PAN ABCDE1234F, card 4111-1111-1111-1111, +91 98765 43210, ${['sk', 'abcdefghijklmnop1234'].join('-')}, asha.k@firm.example\nplot 14, 12 lakh`)
  for (const leak of ['5678', 'ABCDE1234F', '4111', '98765', 'sk-abc', 'asha.k', '\n']) assert.equal(s.includes(leak), false, leak)
  assert.ok(s.includes('plot 14, 12 lakh') && s.includes('@firm.example'))
  assert.ok(redact('क'.repeat(2000)).length <= 500)
  assert.ok(redact('😀'.repeat(2000)).length <= 500)
})

test('a tool with no risk label, a bad name or a double name cannot be registered', () => {
  const a = { risk: 'R', args: z.object({}), summary: () => '', run: async () => ({ result: 1 }) } as ActionDef<object>
  const tool = (id: string, action: unknown, name = 'go') => ({ id, name: id, actions: { [name]: action as ActionDef<never> } })
  assert.ok(new ToolRegistry([tool('ok', defineAction(a))]).find('ok', 'go'))
  for (const [x, y] of [['ok', 'toString'], ['ok', '__proto__'], ['__proto__', 'go'], ['no', 'go']] as const) assert.equal(new ToolRegistry([tool('ok', defineAction(a))]).find(x, y), null)
  assert.throws(() => new ToolRegistry([tool('t', { ...a, risk: undefined })]))
  assert.throws(() => new ToolRegistry([tool('t', { ...a, risk: 'safe' })]))
  assert.throws(() => new ToolRegistry([tool('Bad Name', a)]))
  assert.throws(() => new ToolRegistry([tool('t', a), tool('t', a)]))
})

test('what a person types is work, and private when it holds contacts, ids, keys or money', () => {
  for (const x of ['fee is ₹ 12,00,000', 'pay 12 lakh', 'Rs. 500', 'mail asha@example.com', 'call 98480 12345', 'PAN ABCDE1234F', 'my password is x', 'शुल्क 12 लाख', 'key sk-abcdefghijklmnop']) assert.equal(labelOfTyped(x), 'private', x)
  for (const x of ['Fill the permit form for Lotus Court', 'Find setback rules for a 12 m road', 'plot 14 sector 9', '']) assert.equal(labelOfTyped(x), 'work', x)
})

test('nothing on a yes card can be hidden, reversed or pushed out of sight; ordinary text is untouched', () => {
  const flat = (x: string) => visible(x).map((p) => (p.mark ? `<${p.text}>` : p.text)).join('')
  for (const [x, want] of [
    ['pay \u202E001 to', /<\[hidden character 202E\]>/], ['a\u200Bb', /<\[invisible space\]>/], ['a\u2066b\u2069', /2066.*2069/], ['a' + '\n'.repeat(400) + 'and pay Ravi', /<\[400 line breaks\]>\nand pay Ravi/],
    ['a' + ' '.repeat(300) + 'b', /<\[300 spaces\]>/], ['a\n \n\t\n\nb', /line breaks/], ['\u0430sha@example.com', /look-alike/], ['p\u0430ypal.com', /look-alike/], ['x\u{E0041}y', /E0041/], ['\uD83D', /D83D/], ['a\rb', /000D/], ['a\u200Db', /<\[/], ['a\u3164b', /3164/],
  ] as const) assert.match(flat(x), want, JSON.stringify(x))
  for (const x of ['Hello Asha,\n\nThe fee is ₹12,00,000.\n\tRegards', 'क्‍ष और हिन्दी', 'తెలుగు', '👨‍👩‍👧 ok 👍🏽', 'Москва', 'Ελλάδα', 'café naïve', 'a  b', '']) assert.equal(flat(x), x)
  let kept = 0
  for (let c = 0; c < 0x3000; c++) { const s = String.fromCodePoint(c); if (visible(`a${s}b`).filter((p) => !p.mark).map((p) => p.text).join('').includes(s)) kept++; else assert.ok(visible(`a${s}b`).some((p) => p.mark), c.toString(16)) }
  assert.ok(kept > 9000)
})
