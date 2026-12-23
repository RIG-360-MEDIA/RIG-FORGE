// What counts as a change on a watched page, and what a site allows programs to read. Plain code.
import assert from 'node:assert/strict'
import test from 'node:test'

import { pageText } from '../../../lib/coworkers/page-text'
import { after, cleanLine, copyOf, farOff, newsIn, newsLine, noiseBetween, type Copy } from '../../../lib/coworkers/page-watch'
import { mayRead, readRules } from '../../../lib/coworkers/robots'

const TODAY = '2026-12-23'
const copy = (lines: string[], links: Array<[string, string]> = []): Copy => copyOf({ address: 'http://tenders.example/list', title: 't', text: lines.join('\n'), links: links.map(([text, address], i) => ({ n: i + 1, text, address })), notes: [], kind: 'page' }, TODAY)
const BASE = ['Open tenders', 'Tender 14: school hall, last date 15.01.2027', 'Tender 15: road repair, last date 20.01.2027', 'Office hours 10 to 5', 'Call the help desk']

test('counters, clocks and "last updated" are no text; real lines with figures stay', () => {
  for (const l of ['You are visitor number 45,221', 'Visitors: 12345', 'Total 1,234 visitors', 'Hits : 99', 'Last updated: 22 December 2026', 'Last modified on 1.1.2026', 'Wednesday, 23 December 2026 10:31:22 AM', '23/12/2026', '10:31:22', '© 2026 Town Office', 'Page loaded in 0.12 s', 'आगंतुक संख्या 5512', 'आज की तिथि 23.12.2026', '***', '']) assert.equal(cleanLine(l, TODAY), '', l)
  for (const l of ['Visitors must register by 15 January', 'Site visit on 5 January 2027 at 11:00', 'Corrigendum updated on 5 January', 'Bids open at 15:00', '22/12/2026', 'Published 23.12.2026: Tender 16', 'Posts: 12', 'Views of the lake', 'पंजीकरण 15.01.2027 तक']) assert.equal(cleanLine(l, TODAY), l, l)
  assert.equal(cleanLine('Tenders as on 23.12.2026', TODAY), cleanLine('Tenders as on 24.12.2026', '2026-12-24'), 'the day itself is no news')
})

test('new, changed, gone and moved lines; a new address behind the same words', () => {
  const s = after(null, copy(BASE, [['Notice', 'http://tenders.example/14.pdf']]))
  assert.equal(newsIn(s, copy([...BASE].reverse(), [['Notice', 'http://tenders.example/14.pdf?PHPSESSID=77']])), null, 'moved lines and a session number')
  const changed = newsIn(s, copy(BASE.map((l) => l.replace('15.01.2027', '22.01.2027'))))!
  assert.equal(newsLine(changed), 'It said "Tender 14: school hall, last date 15.01.2027". Now it says "Tender 14: school hall, last date 22.01.2027".')
  assert.deepEqual(newsIn(s, copy([...BASE, 'Tender 16: park wall']))!.added, ['Tender 16: park wall'])
  assert.equal(newsIn(s, copy(BASE, [['Notice', 'http://tenders.example/14-new.pdf']]))!.links[0]!.address, 'http://tenders.example/14-new.pdf')
  assert.equal(newsIn(s, copy(BASE, [['Buy a car', 'http://adverts.example/x']])), null, 'a link to another site')
  const twice = after(s, copy(BASE))
  assert.deepEqual(newsIn(twice, copy(BASE.slice(0, 4)))!.gone, ['Call the help desk'])
  assert.equal(newsIn(s, copy(BASE.slice(0, 4))), null, 'seen once only: it may have been an advert')
})

test('only what the person cares about, when they said so', () => {
  const s = after(null, copy(BASE))
  assert.equal(newsIn(s, copy([...BASE, 'New bus stop']), ['tender', 'निविदा']), null)
  assert.ok(newsIn(s, copy([...BASE, 'निविदा 16: पार्क']), ['tender', 'निविदा']))
})

test('what changes at every visit is learned and never told; a line that comes and goes becomes quiet, a date moved back does not', () => {
  const s = after(null, copy([...BASE, 'Rate 100']))
  const [a, b] = [copy([...BASE, 'Rate 101']), copy([...BASE, 'Rate 102'])]
  const noise = noiseBetween(a, b)
  assert.equal(newsIn(s, b, [], noise), null)
  assert.equal(newsIn(after(s, b, noise), copy([...BASE, 'Rate 250'])), null, 'also at the next look, without a second fetch')
  let now = after(null, copy(BASE))
  const told: boolean[] = []
  for (let i = 0; i < 12; i++) { const c = copy([...BASE, ['Buy tea', 'Buy rice'][i % 2]!]); told.push(newsIn(now, c) !== null); now = after(now, c) }
  assert.deepEqual([told[0], told.slice(8).some(Boolean)], [true, false])
  const moved = after(after(null, copy(BASE)), copy(BASE.map((l) => l.replace('15.01.2027', '22.01.2027'))))
  assert.ok(newsIn(moved, copy(BASE)), 'back to the first date is news')
})

test('nearly empty or quite another page is trouble, not news', () => {
  const long = after(null, copy(Array.from({ length: 30 }, (_, i) => `Tender ${i}: some work in ward ${i}`)))
  assert.equal(farOff(long, copy(['Welcome'])), 'far-shorter')
  assert.equal(farOff(long, copy(Array.from({ length: 30 }, (_, i) => `Our history, part ${i} of the long story`))), 'another-page')
  assert.equal(farOff(long, copy(Array.from({ length: 30 }, (_, i) => `Tender ${i + 10}: some work in ward ${i + 10}`))), null)
})

test('boxes with adverts, counters and clocks are left out for watching only', () => {
  const html = '<div class="ad-slot x">Buy tea</div><div id="visitorCount">5</div><span class="clock">10:31</span><marquee>Tender 16 is open</marquee><div class="address">Lake road</div><div class="add">More</div>'
  assert.equal(pageText(html, 'http://a.example/', true).text.replace(/\s+/g, ' '), 'Tender 16 is open Lake road More')
  assert.match(pageText(html, 'http://a.example/').text, /Buy tea/)
})

test('robots.txt: our name first, then everybody; the longest rule wins', () => {
  const may = (rules: string, path: string): boolean => mayRead(readRules(rules), `http://a.example${path}`)
  assert.equal(may('', '/x'), true)
  assert.equal(may('User-agent: *\nDisallow: /', '/x'), false)
  assert.equal(may('User-agent: *\nDisallow:', '/x'), true, 'an empty rule forbids nothing')
  assert.equal(may('User-agent: *\nDisallow: /private\nAllow: /private/open', '/private/open/1'), true)
  assert.equal(may('User-agent: *\nDisallow: /private\nAllow: /private/open', '/private/1'), false)
  assert.equal(may('User-agent: other\nUser-agent: RIG-Forge-Coworker\nDisallow: /a\n\nUser-agent: *\nDisallow: /b', '/a'), false)
  assert.equal(may('User-agent: other\nUser-agent: RIG-Forge-Coworker\nDisallow: /a\n\nUser-agent: *\nDisallow: /b', '/b'), true, 'our own group stands alone')
  assert.equal(may('User-agent: googlebot\nDisallow: /', '/x'), true)
  assert.equal(may('User-agent: *\nDisallow: /*.pdf$', '/files/a.pdf'), false)
  assert.equal(may('User-agent: *\nDisallow: /*.pdf$', '/files/a.pdf?x=1'), true)
  assert.equal(may('User-agent: *\nDisallow: /*session=', '/x?a=1&session=2'), false)
  assert.equal(may('User-agent: *\nAllow: /private/open\nDisallow: /private/open/staff\nAllow: /', '/private/open/staff/1'), false, 'the longest, wherever it stands')
  assert.equal(may('User-agent: *\nAllow: /\nDisallow: /private', '/private/1'), false)
  assert.deepEqual([may('User-agent: *\nDisallow: /list$', '/list'), may('User-agent: *\nDisallow: /list$', '/list/14')], [false, true])
  assert.equal(readRules('User-agent: *\nCrawl-delay: 20\nDisallow: /x').delay, 20)
  const at = performance.now()
  mayRead(readRules(`User-agent: *\nDisallow: /${'*a'.repeat(5000)}$`), `http://a.example/${'a'.repeat(5000)}b`)
  assert.ok(performance.now() - at < 1000)
})
