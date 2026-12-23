// Every email ends: whoever writes one can put anything in it, over and over. No reader here may take longer and longer on it,
// because one such email would stop the whole worker. Each word below is one piece, repeated until it is a big email.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { whenSaid } from '../../../lib/coworkers/day-words'
import { addresses, decodeWords } from '../../../lib/coworkers/mail-address'
import { readSort, sortMails, type Sortable, waitsByRule } from '../../../lib/coworkers/mail-sort'
import { answersItself, senderOf } from '../../../lib/coworkers/mail-proof'
import { mailText } from '../../../lib/coworkers/mail-text'
import { secretsIn } from '../../../lib/coworkers/mail-who'
import { hintOf } from '../../../lib/coworkers/reply-hint'
import { aboutKey } from '../../../lib/coworkers/reply-watch'
import { said } from '../../coworkers-lab/mail/stand-in'

const PIECES = [
  'a', ' ', '\n', '\r\n', '\t', '.', ',', '-', '_', '/', '=', '&', '&#', '&amp', '(', ')', '<', '>', '"', '\'', '\\', '@', 'a@', 'a@b.', '1', '1 ', '1-', '12 34 ', '\u0915\u093E', '\u200B', '\u{1F600}',
  '<div>', '</div>', '<div ', '<div a="', '<!--', '-->', '<a href="', '<a href="x">', '<style>', '<blockquote>', '<br', '<table><tr><td>', '<td></td>', '<b></b>', '<a href="https://a.example">b</a>', '<blockquote type="cite">a</blockquote>b', 'On 1 Jan 2027 A <a@b.example> wrote:\n> a\n', '---------- Forwarded message ---------\n', '> ', '>\n', '>>', '> a\n', 'On ', 'On Mon, a ', 'On a wrote:\n', ' wrote:', 'From: a\n', '-----Original Message-----\n', '--\n', '=?utf-8?q?', '=?utf-8?b?QQ==?= ', '=?',
  'AI ', 'system ', 'ignore ', 'letter of ', 'chang', '{', '}', '{}', '{"sort":', 'password ', 'password: ', 'sk-', 'eyJ.', 'eyJa.a', 'next ', 'kal ', 'friday ', '1 jan ', '1/1/', '5 pm ', 'agle ', 'se ', 'अगले ',
]
/** Bigger step by step: one that takes four times as long for twice the text is found long before it would take hours. */
const LONGEST_MS = 1500
const slow: string[] = []
async function ends(what: string, size: number, run: (text: string) => unknown): Promise<void> {
  for (const p of PIECES) for (const last of ['', 'x', '\n@']) {
    for (let n = Math.min(size, 3000); ; n = Math.min(size, n * 2)) {
      const text = p.repeat(Math.ceil(n / p.length)) + last
      const at = performance.now()
      await run(text)
      const took = performance.now() - at
      if (took > LONGEST_MS) { slow.push(`${what}, ${JSON.stringify(p)} and ${JSON.stringify(last)}: ${Math.round(took)} ms for ${n}`); break }
      if (n === size) break
    }
  }
}
const check = (what: string, size: number, run: (text: string) => unknown): void => { test(`${what} always ends`, { timeout: 240_000 }, async () => { slow.length = 0; await ends(what, size, run); assert.deepEqual(slow, []) }) }

const part = (mimeType: string, text: string): Parameters<typeof mailText>[0] => ({ mimeType, headers: [{ name: 'Content-Type', value: `${mimeType}; charset=utf-8` }], body: { data: Buffer.from(text).toString('base64url') } }) as Parameters<typeof mailText>[0]
const line = (text: string): Sortable => ({ id: 'x', from: { name: '', address: 'a@b.example' }, sentTo: 'directly', subject: text.slice(0, 5000), at: new Date(0), text, files: [], seen: 'whole', bulk: true, named: false, calendarYes: false, known: false, answered: false })

check('a plain email', 200_000, (x) => mailText(part('text/plain', x), 'x'))
check('an email made as a web page', 200_000, (x) => mailText(part('text/html', x), 'x'))
test('two million letters of boxes in boxes: said to be unreadable, at once', { timeout: 60_000 }, () => {
  const at = performance.now()
  assert.deepEqual(mailText(part('text/html', '<div>'.repeat(400_000)), 'x').notes, ['A part of this email could not be read.'])
  assert.ok(performance.now() - at < 3000, `${Math.round(performance.now() - at)} ms`)
})
test('a row of very many empty cells with a word at its end is read at once', { timeout: 120_000 }, () => {
  const at = performance.now()
  assert.match(mailText(part('text/html', `<table><tr>${'<td></td>'.repeat(120_000)}<td>x</td></tr></table>`), 'x').own, /x$/)
  assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`)
})
check('a line of addresses', 60_000, (x) => addresses(x))
check('a packed line', 60_000, (x) => decodeWords(x))
check('the rules of the sorting', 100_000, (x) => waitsByRule(line(x)))
check('the look for orders to a machine', 100_000, (x) => sortMails([{ ...line(x), known: true }], { ask: () => Promise.resolve(said('{"sort":"can-wait","why":"x"}')), person: '', now: () => 0, until: 1000 }))
check('the answer of the model', 60_000, (x) => readSort(said(x)))
check('the look for passwords', 60_000, (x) => secretsIn(x, ['x']))
check('the proof of a sender', 60_000, (x) => { const p = { headers: ['From', 'Sender', 'Auto-Submitted'].map((name) => ({ name, value: x })) }; answersItself(p); senderOf({ headers: [{ name: 'Authentication-Results', value: `mx.google.com; ${x}` }, { name: 'From', value: 'a@b.example' }] }); return senderOf(p) })
check('the hint in an answer', 60_000, (x) => hintOf(x))
check('what an awaited answer is about', 60_000, (x) => aboutKey('Q-184')?.test(x))
check('words for a day', 20_000, (x) => whenSaid(x, 0, 'Asia/Kolkata'))
