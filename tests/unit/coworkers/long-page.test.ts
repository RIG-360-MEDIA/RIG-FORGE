// S7, a page too long for one look: start, end, and the headings between with the place to read on from. And how a site's fault is named.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { spansOf, wholeText } from '../../../lib/coworkers/browser-answers'
import { compare } from '../../../lib/coworkers/browser-memory'
import { faultNote, SITE_NEXT } from '../../../lib/coworkers/browser-words'
import { Coverage } from '../../../lib/coworkers/coverage'
import { pageKind } from '../../../lib/coworkers/page-kind'

interface Part { text: string; next: number | null; end?: { from: number; text: string }; headings?: Array<{ from: number; title: string }>; more?: number }
type Answer = { status?: number; why?: string } | null
/** The add-on is plain JavaScript without types, so it is loaded by its address. */
const addOn = async (file: string): Promise<Record<string, unknown>> => (await import(pathToFileURL(path.resolve('coworkers/extension', file)).href)) as Record<string, unknown>
let part: (text: string, from: number, most: number) => Part
let headingsIn: (text: string, from: number, to: number, room: number) => { headings: Array<{ from: number; title: string }>; more: number }
let answered: (error: string, before: Answer) => Answer
let answerIn: (p: unknown, before: Answer, filtered: boolean) => Answer
let landed: (method: string, p: unknown, filtered: boolean) => { arrived?: true; why?: string; lost?: string } | null
before(async () => {
  const [excerpt, requests] = [await addOn('excerpt.js'), await addOn('requests.js')]
  part = excerpt.partOf as typeof part
  headingsIn = excerpt.headingsIn as typeof headingsIn
  answered = requests.answered as typeof answered
  answerIn = requests.answerIn as typeof answerIn
  landed = requests.landed as typeof landed
})
const words = (n: number, w = 'The contractor shall keep to the drawings. '): string => w.repeat(Math.ceil(n / w.length)).slice(0, n)
const paper = [
  '# Tender 14: school building', words(5_000), '## Eligibility', words(6_000), 'Section 4: Measurement', words(3_000), 'Table 2 (40 lines):', '| 1 | 2 |', words(4_000),
  '4.2 Safety at the site', words(4_000), '## अनुबंध क', words(5_000, 'ठेकेदार नक्शे के अनुसार काम करेगा। '), 'खंड 7 दरें', words(5_000), '## How to apply', words(1_200), 'Last date: 14 January 2027, 3 pm. Fee Rs 5,000.',
].join('\n')

test('a long page shows its start, its end, and every heading between with a place that really is that heading', () => {
  const p = part(paper, 0, 10_000)
  assert.match(p.text, /^# Tender 14/)
  assert.match(p.end!.text, /Last date: 14 January 2027, 3 pm\. Fee Rs 5,000\.$/)
  const hidden = p.headings!.map((h) => h.title)
  const lines = ['## Eligibility', 'Section 4: Measurement', 'Table 2 (40 lines):', '4.2 Safety at the site', '## अनुबंध क', 'खंड 7 दरें', '## How to apply']
  assert.deepEqual(hidden, lines.filter((l) => { const i = paper.indexOf(`\n${l}\n`) + 1; return i >= p.next! && i < p.end!.from }).map((l) => l.replace('## ', '')))
  assert.ok(hidden.length >= 5, hidden.join(' | '))
  for (const h of p.headings!) {
    assert.ok(h.from >= p.next! && h.from < p.end!.from)
    assert.ok(part(paper, h.from, 3_000).text.replace(/^#+ /, '').startsWith(h.title), h.title)
  }
})

test('nothing is lost or shown twice: start, then "next" again and again, up to the end', () => {
  const p = part(paper, 0, 10_000)
  assert.equal(p.text, paper.slice(0, p.next!))
  assert.equal(p.end!.text, paper.slice(p.end!.from))
  let at = p.next, all = p.text
  for (let i = 0; at !== null && i < 50; i++) { const q = part(paper, at, 10_000); all += q.text; at = q.next }
  assert.equal(all, paper)
  assert.deepEqual(part('short', 0, 100), { text: 'short', next: null })
  assert.deepEqual(part(paper, 9_999_999, 100), { text: '', next: null })
})

test('it never grows past the room, whatever the page looks like', () => {
  let s = 7
  const dice = (n: number): number => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return s % n }
  const line = [() => '# ' + words(dice(200)), () => words(dice(900)), () => `${dice(99)}.${dice(9)} ${words(40, 'Rate of work ')}`, () => '', () => `| ${dice(9999)} | ${words(dice(60))} |`, () => 'x'.repeat(dice(4_000)), () => `Table ${dice(9)} (${dice(99)} lines):`]
  for (let i = 0; i < 400; i++) {
    const text = Array.from({ length: 5 + dice(300) }, () => line[dice(line.length)]!()).join('\n'), most = 2_000 + dice(12_000)
    const p = part(text, 0, most)
    if (text.length <= most) { assert.deepEqual(p, { text, next: null }); continue }
    assert.ok(p.next! > 0 && p.next! <= p.end!.from && p.end!.from <= text.length)
    assert.ok(wholeText(p).length <= most + 400, `${wholeText(p).length} of ${most}`)
    assert.ok(p.end!.from === text.length || p.end!.from === p.next || /\s/.test(text[p.end!.from - 1]!) || !/\s/.test(text.slice(text.length - Math.floor(most * 0.2))), 'the end begins with a whole word')
    assert.ok(p.headings!.length <= 40)
  }
})

test('only what was shown counts as read: the end and one part of the middle are not the whole page', () => {
  const id = 'https://tender.example/14', c = new Coverage()
  const take = (from: number): Part => { const p = part(paper, from, 10_000); c.take({ opened: spansOf({ next: p.next, size: paper.length, ...(p.end ? { end: p.end } : {}) }, from).map((span) => ({ id, name: 'Tender', kind: 'page' as const, span })) }, `s${from}`); return p }
  c.give([{ id, name: 'Tender', kind: 'page' }])
  const first = take(0)
  take(first.headings!.at(-1)!.from)
  assert.deepEqual([c.gap(false).whole, c.gap(false).partly.length], [0, 1])
  for (let at: number | null = first.next, i = 0; at !== null && i < 20; i++) at = take(at).next
  assert.deepEqual([c.gap(false).whole, c.gap(false).partly.length], [1, 0])
})

test('too many headings: the higher ones stay, and it says how many more there are', () => {
  const text = Array.from({ length: 30 }, (_, i) => `## Part ${i}\n${Array.from({ length: 5 }, (_, j) => `##### Small ${i}.${j}\nwords`).join('\n')}`).join('\n')
  const { headings, more } = headingsIn(text, 0, text.length, 1_200)
  assert.equal(headings.filter((h) => h.title.startsWith('Part')).length, 30)
  assert.equal(headings.length + more, 180)
  assert.match(wholeText({ text: 'a', next: 1, end: { from: 9, text: 'z' }, headings, more }), new RegExp(`and ${more} smaller ones`))
})

test('what is told: how much is missing, the places, and the end after it', () => {
  const p = part(paper, 0, 10_000)
  const told = wholeText(p)
  assert.match(told, new RegExp(`\\[… ${p.end!.from - p.next!} characters in the middle are not shown here\\. Its headings`))
  assert.match(told, new RegExp(`- from ${paper.indexOf('4.2 Safety')}: 4\\.2 Safety at the site`))
  assert.match(told, /Fee Rs 5,000\.$/)
  assert.equal(wholeText({ text: 'all of it', next: null }), 'all of it')
})

test('one new line at the top moves every heading, and only that line is new', () => {
  const old = wholeText(part(paper, 0, 10_000))
  const now = wholeText(part(paper.replace('\n', '\nNew: the last date has moved\n'), 0, 10_000))
  assert.deepEqual((compare(old, now) as string[]).filter((l) => !l.startsWith('The contractor')), ['New: the last date has moved'])
})

test('a fault of a site has the same name as with the other tools, and ours is not called theirs', () => {
  const head = (value: string) => ({ responseHeaders: [{ name: 'X-Forge-Filter', value }], responseStatusCode: 403 })
  assert.deepEqual(['NameNotResolved', 'net::ERR_NAME_NOT_RESOLVED'].map((e) => answered(e, null)), [{ why: 'no-such-site' }, { why: 'no-such-site' }])
  assert.deepEqual(['TimedOut', 'net::ERR_CONNECTION_TIMED_OUT'].map((e) => answered(e, null)), [{ why: 'page-too-slow' }, { why: 'page-too-slow' }])
  assert.deepEqual(['ConnectionRefused', 'net::ERR_TUNNEL_CONNECTION_FAILED', 'Failed'].map((e) => answered(e, { status: 200 })), Array(3).fill({ why: 'page-not-reached' }))
  // Taken over as a file, or stopped by us: the page that was there is still there.
  assert.deepEqual([answered('net::ERR_ABORTED', { status: 200 }), answered('BlockedByClient', { why: 'page-too-slow' })], [{ status: 200 }, null])
  assert.deepEqual(['not-found', 'connection-failed', 'inside-address', 'too-much-data'].map((v) => answerIn(head(v), null, true)), [{ why: 'no-such-site' }, { why: 'page-not-reached' }, { why: 'page-not-allowed' }, { why: 'own-browser-used-too-much' }])
  assert.deepEqual(answerIn({ responseStatusCode: 503, responseHeaders: [] }, null, true), { status: 503 })
  // Without our filter, or in a locked line, the word is the site's own and means nothing.
  assert.deepEqual([answerIn(head('not-found'), null, false), answerIn({ ...head('not-found'), request: { url: 'https://a.example/' } }, null, true)], [{ status: 403 }, { status: 403 }])
  assert.match(faultNote('answered-500', true), /do not send it again/)
  assert.doesNotMatch(faultNote('answered-500', false), /sent/)
  assert.ok(SITE_NEXT.find(([re]) => re.test('own-browser-used-too-much'))![1].includes('loaded more'))
})

test('sent, never left, or nobody knows: what the network says about the one request the person agreed to', () => {
  const answer = (headers: Record<string, string>, url = 'http://a.example/save') => landed('Network.responseReceived', { response: { url, headers } }, true)
  assert.deepEqual([answer({}), answer({ 'X-Forge-Filter': 'inside-address' }), answer({ 'x-forge-filter': 'not-connected' })], [{ arrived: true }, { why: 'page-not-allowed' }, { why: 'page-not-reached' }])
  assert.deepEqual(answer({ 'x-forge-filter': 'connection-failed' }), { lost: 'page-not-reached' }, 'the line broke after it was open')
  // A site that says our word itself cannot make a sent thing look unsent.
  assert.deepEqual(answer({ 'x-forge-filter': 'not-found' }, 'https://a.example/save'), { arrived: true })
  assert.deepEqual(landed('Network.responseReceivedExtraInfo', { headers: { 'x-forge-filter': 'not-found' } }, false), { arrived: true })
  const failed = (errorText: string, more = {}) => landed('Network.loadingFailed', { errorText, ...more }, true)
  assert.deepEqual(['net::ERR_CONNECTION_REFUSED', 'net::ERR_TUNNEL_CONNECTION_FAILED', 'net::ERR_CERT_AUTHORITY_INVALID', 'net::ERR_NAME_NOT_RESOLVED'].map((e) => Object.keys(failed(e)!)[0]), ['why', 'why', 'why', 'why'])
  assert.deepEqual(['net::ERR_CONNECTION_RESET', 'net::ERR_EMPTY_RESPONSE', 'net::ERR_ABORTED', 'net::ERR_TIMED_OUT', 'net::ERR_FAILED', 'net::ERR_BLOCKED_BY_RESPONSE', ''].map((e) => Object.keys(failed(e)!)[0]), Array(7).fill('lost'))
  assert.deepEqual(Object.keys(failed('net::ERR_FAILED', { corsErrorStatus: { corsError: 'MissingAllowOriginHeader' } })!), ['lost'], 'it may well have arrived')
  assert.equal(landed('Network.dataReceived', {}, true), null)
})

test('a price or a room with the number of a fault is no fault; a fault is, however it is written', () => {
  const list = (n: number): string => `Rates of this week\n${[n, n + 1, 77].map((p) => `Cement: Rs ${p} a bag`).join('\n')}\n${n}\n${'Prices hold until Friday for all kinds of cement. '.repeat(5)}`
  for (const n of [401, 403, 404, 500, 502, 503, 504]) assert.equal(pageKind({ text: list(n) }), 'page', String(n))
  for (const fine of ['Room 404 is on the fourth floor', '500 bags of cement', 'Tender 503: road repair', 'Status: 500 bags sent', '500 sq m of tiles']) assert.equal(pageKind({ text: fine }), 'page', fine)
  for (const bad of ['404', '404 Not Found', 'Error 404', 'HTTP Status 500 – Internal Server Error', 'HTTP ERROR 503', '502 Bad Gateway', 'Error code: 403', '500 - Internal server error.', 'HTTP/1.1 403 Forbidden', '404 | Sorry, we lost it']) assert.equal(pageKind({ text: bad }), 'not-working', bad)
  assert.equal(pageKind({ title: '503 Service Unavailable', text: 'Come back later. '.repeat(30) }), 'not-working')
})

test('a short page that only warns about its session is a page that works; one that says it is over is not', () => {
  const page = (line: string): string => `Rates of this week\n${Array.from({ length: 14 }, (_, i) => `Cement of kind ${i + 1}: Rs ${400 + i} a bag`).join('\n')}\n${line}`
  for (const warns of ['If your session has expired, log in again.', 'Your session will be ended after 10 minutes.', 'You can log in again at any time.']) assert.equal(pageKind({ text: page(warns) }), 'page', warns)
  assert.equal(pageKind({ text: page('Your session has expired.') }), 'session-expired')
})
