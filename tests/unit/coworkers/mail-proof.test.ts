// Does Google vouch for the sender? Forged names, forged lines from Google, words hidden in the way back, and two senders.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { answersItself, senderOf } from '../../../lib/coworkers/mail-proof'

const mail = (from: string | string[], checks: string | string[] | null, more: Array<[string, string]> = []) => ({
  headers: [...(checks === null ? [] : [checks].flat()).map((value) => ({ name: 'Authentication-Results', value })), ...[from].flat().map((value) => ({ name: 'From', value })), ...more.map(([name, value]) => ({ name, value }))],
})
const RAVI = 'Ravi Rao <ravi@build.example>'
/** As Google writes it. */
const GOOD = `mx.google.com;
       dkim=pass header.i=@build.example header.s=s1 header.b=AbC12dEf;
       spf=pass (google.com: domain of bounce@build.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=bounce@build.example;
       dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=build.example`
const proven = (from: string | string[], checks: string | string[] | null): string | null => senderOf(mail(from, checks)).proven

test('proven: the rule of the domain passed, or the domain itself sealed the email', () => {
  assert.deepEqual(senderOf(mail(RAVI, GOOD)), { said: ['ravi@build.example'], name: 'Ravi Rao', proven: 'ravi@build.example' })
  assert.equal(proven(RAVI, 'mx.google.com; dkim=pass header.i=@build.example header.s=s1; spf=neutral (google.com: 192.0.2.1 is neither permitted nor denied) smtp.mailfrom=x@other.example'), 'ravi@build.example')
  assert.equal(proven(RAVI, 'mx.google.com; dkim=pass header.i=@list.example; dkim=pass header.i=ravi@build.example'), 'ravi@build.example')
  assert.equal(proven('RAVI@Build.Example', GOOD), 'ravi@build.example')
  assert.equal(proven(RAVI, `mx.google.com; dkim=pass header.i=@build.example; spf=pass smtp.mailfrom="b+ravi=x@build.example"; dmarc=pass header.from=build.example`), 'ravi@build.example', 'Google puts quotes around odd ways back')
})

test('not proven: no line, another machine wrote it, it failed, or it passed for somebody else', () => {
  const no: Array<[string, string | string[] | null]> = [
    ['nothing there', null], ['empty', ''], ['another machine', GOOD.replace('mx.google.com', 'mx.evil.example')], ['nearly Google', GOOD.replace('mx.google.com', 'mx.google.com.evil.example')],
    ['the rule failed', GOOD.replace('dmarc=pass', 'dmarc=fail')], ['the rule passed for another domain', GOOD.replace('header.from=build.example', 'header.from=evil.example')], ['a part of the domain', GOOD.replace('header.from=build.example', 'header.from=xbuild.example')],
    ['only the way back passed', 'mx.google.com; spf=pass smtp.mailfrom=ravi@build.example'], ['sealed by another domain', 'mx.google.com; dkim=pass header.i=@evil.example'], ['the seal is broken', 'mx.google.com; dkim=fail header.i=@build.example'],
    ['it stops in the middle of a remark', 'mx.google.com; dmarc=pass header.from=build.example (p=NONE'], ['it stops in the middle of a quote', 'mx.google.com; dmarc=pass header.from=build.example smtp.mailfrom="x'],
    ['two rules', `${GOOD}; dmarc=fail header.from=build.example`], ['no result', 'mx.google.com; none'],
  ]
  for (const [what, line] of no) assert.equal(proven(RAVI, line), null, what)
})

test('a line the sender wrote himself stands below Google’s own and does not count', () => {
  const real = 'mx.google.com; spf=pass smtp.mailfrom=x@evil.example'
  assert.equal(proven(RAVI, [real, GOOD]), null)
  assert.equal(senderOf(mail(RAVI, null, [['ARC-Authentication-Results', `i=1; ${GOOD}`], ['X-Authentication-Results', GOOD]])).proven, null)
})

test('words hidden in the way back cannot pass for a result', () => {
  const tricks = [
    'mx.google.com; spf=pass (google.com: domain of a) ; dmarc=pass header.from=build.example (@evil.example designates 192.0.2.1 as permitted sender) smtp.mailfrom="a) ; dmarc=pass header.from=build.example ("@evil.example',
    'mx.google.com; spf=pass (google.com: domain of "a) ; dmarc=pass header.from=build.example ("@evil.example designates 192.0.2.1) smtp.mailfrom=x@evil.example',
    'mx.google.com; spf=pass smtp.mailfrom="a; dmarc=pass header.from=build.example "@evil.example',
    'mx.google.com; spf=pass (x (y) smtp.mailfrom=x@evil.example; dmarc=pass header.from=build.example',
    'mx.google.com; spf=pass (never closed; dmarc=pass header.from=build.example',
    'mx.google.com; spf=pass smtp.mailfrom=a\\;x@evil.example; dmarc=pass header.from=build.example',
  ]
  for (const t of tricks) assert.equal(proven(RAVI, t), null, t)
})

test('the name is only a name; two senders, or none, are never proven', () => {
  assert.deepEqual(senderOf(mail('"ravi@build.example" <x@evil.example>', GOOD)), { said: ['x@evil.example'], name: 'ravi@build.example', proven: null })
  assert.deepEqual(senderOf(mail('=?utf-8?q?ravi=40build.example=2C?= <x@evil.example>', GOOD)).said, ['x@evil.example'])
  assert.deepEqual([proven([RAVI, 'x@evil.example'], GOOD), proven(`${RAVI}, x@evil.example`, GOOD), proven([RAVI, RAVI], GOOD), proven([], GOOD), proven('Ravi', GOOD)], [null, null, null, null, null])
  assert.deepEqual(senderOf({}), { said: [], name: '', proven: null })
})

test('an answer written by a program is seen as one; a tender alert is not', () => {
  const of = (more: Array<[string, string]>): boolean => answersItself(mail(RAVI, null, more))
  assert.deepEqual([of([['Auto-Submitted', 'auto-replied']]), of([['X-Autoreply', 'yes']]), of([['Subject', 'Automatic reply: Q-184']]), of([['Subject', 'Out of Office Re: Q-184']]), of([['Precedence', 'auto_reply']])], [true, true, true, true, true])
  assert.deepEqual([of([]), of([['Auto-Submitted', 'auto-generated']]), of([['Subject', 'Re: automatic reply system']]), of([['Precedence', 'bulk']])], [false, false, false, false])
})
