import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NOWHERE, nowhereLine, outgoingText, plain, ReadFigures, unsourced } from '../../../lib/coworkers/figures'
import { worthTelling } from '../../../lib/coworkers/words'

const read = (...texts: unknown[]): ReadFigures => { const r = new ReadFigures(); texts.forEach((t) => r.add(t)); return r }
const values = (text: string, r: ReadFigures, strict = true): string[] => unsourced(text, r, strict).map((f) => f.value)

test('a figure that stands in what was read is fine, however it is written; one that does not is named', () => {
  const r = read('EMD: Rs. 5,00,000. Last date 15.01.2027, 3 pm. Plot 1200 sq m, FSI 2.5.')
  assert.deepEqual(values('The EMD is ₹5 lakh, due 15 January 2027 by 15:00. The plot has 1,200 sqm and an FSI of 2.5.', r), [])
  assert.deepEqual(values('The EMD is ₹6 lakh.', r), ['6,00,000'])
  assert.deepEqual(values('It is due on 16 January 2027.', r), ['16 January 2027'])
  assert.deepEqual(values('It is due by 5 pm.', r), ['17:00'])
  assert.deepEqual(values('The plot has 1200 sqft.', r), ['1200 sqft'], 'the right number with the wrong unit is a wrong fact')
  assert.deepEqual(values('प्लॉट १२०० वर्ग मीटर है, FSI 2.75.', r), ['2.75'])
})

test('results of any shape count: numbers, lists, things inside things', () => {
  const r = read({ rows: [{ room: 'Lobby', area: 452.5 }, ['1840']], total: { amount: 1250000 } })
  assert.deepEqual(values('Lobby 452.5 sqm, 1,840 and Rs 12.5 lakh.', r), [])
})

test('a sum from known figures is fine: two of the line, a column of a table, the lines above', () => {
  const r = read('Lobby 450 sqm, Hall 250.5 sqm, rate 1800 per sqm, GST 18%')
  assert.deepEqual(values('450 sqm at 1800 per sqm makes 8,10,000.', r), [])
  assert.deepEqual(values('Lobby 450 sqm.\nHall 250.5 sqm.\nTogether 700.5 sqm.', r), [])
  assert.deepEqual(values('| Room | Area | Cost |\n|---|---|---|\n| Lobby | 450 sqm | 810000 |\n| Hall | 250.5 sqm | 450900 |\n| Total | 700.5 sqm | 1260900 |', read('Lobby 450 sqm 810000', 'Hall 250.5 sqm 450900')), [])
  assert.deepEqual(values('With 18% GST on 1800 it is 2124.', r), [])
  assert.deepEqual(values('Lobby 450 sqm.\nHall 250.5 sqm.\nTogether 780 sqm.', r), ['780 sqm'], 'a wrong sum is found')
  assert.deepEqual(values('Lobby 450 sqm.\nThe wall is 450 m long.', r), ['450 m'], 'one figure alone is no sum')
  assert.deepEqual(values('Lobby 450 sqm.\nHall 451.5 sqm.', r), ['451.5 sqm'], 'nor when it is nearly the same')
  assert.deepEqual(values('| Lobby | 450 sqm |\n| Hall | 250.5 sqm |\n| Total | 912 sqm |', r), ['912 sqm'])
})

test('a day counted from a known date is fine when the line says how many days', () => {
  const r = read('Last date: 15 January 2027')
  assert.deepEqual(values('Send it 7 days before, on 8 January 2027.', r), [])
  assert.deepEqual(values('Send it 2 weeks before, on 1 Jan 2027.', r), [])
  assert.deepEqual(values('Send it on 8 January 2027.', r), ['8 January 2027'])
  assert.deepEqual(values('Send it 5 days before, on 8 January 2027.', r), ['5 day', '8 January 2027'], 'counted wrong')
  assert.deepEqual(values('The offer is valid for 90 days.', r), ['90 day'])
  assert.deepEqual(values('Meet on 4 May.', r), ['4 May'])
})

test('when nothing was read, only rules, rates and prices are asked for a source', () => {
  const none = read()
  assert.deepEqual(values('The front setback is 4.5 m.', none, false), ['4.5 m'])
  assert.deepEqual(values('GST on architects’ fees is 18%.', none, false), ['18%'])
  assert.deepEqual(values('न्यूनतम चौड़ाई 1.5 मीटर है।', none, false), ['1.5 m'])
  assert.deepEqual(values('Setback kam se kam 3 m chahiye.', none, false), ['3 m'])
  assert.deepEqual(values('Let us make the table 1.8 m long and meet at 4 pm on 3 May 2027.', none, false), [])
  assert.deepEqual(values('Rs 5 lakh at a rate of 18% is 90,000.', read('What is 18% of 5 lakh?'), false), [], 'the person gave both')
})

test('counts, years, list numbers, links, files, ids, standards and step names are not figures', () => {
  const r = read()
  for (const s of ['There are 12 files and 3 sheets, from 2019 to 2026.', '14. Check the door', 'See https://example.com/a/45678 and www.site.in/9999', 'I made Tender_2026_12345.pdf and A-1201, DL/2024/56789.', 'It follows IS 1893 and IS:2911-2010.', 'Step t12c3 says so [p14].', 'Write to office2000@example.com', 'Done 100%.', 'Job 7f3a9c12-4b1e-4d8e-9a55-1c2d3e4f5a6b']) assert.deepEqual(values(s, r), [], s)
  for (const [s, v] of [['Pay Rs.5000 now.', '5000'], ['Pay INR45,000 now.', '45,000'], ['It is 3.5m wide.', '3.5 m'], ['About 5lakh.', '5,00,000'], ['On 15-Jan-2027.', '15 January 2027']] as const) assert.deepEqual(values(s, r), [v], s)
})

test('a number of an order or a drawing is a name, also in bold or in code marks', () => {
  for (const t of ['The site gave **RC-5732**.', 'It is `RC-5732`.', 'Sheet *A-1042* is new.', 'Open **01-plan.pdf** first.']) assert.doesNotMatch(plain(t), /\d/, t)
  assert.match(plain('It costs **5732**.'), /5732/, 'a bold amount still counts')
  assert.deepEqual(values('The number is **RC-5732**.', read('Taken in as RC-5732')), [])
})
test('what a helper did not find is not taken for read, unless it stands in another place too', () => {
  const helper = `The setback is 4.5 m and the plot 1200 sqm.\n\n${NOWHERE}4.5 m.`
  assert.deepEqual(values('Setback 4.5 m, plot 1200 sqm.', read({ answer: helper })), ['4.5 m'])
  assert.deepEqual(values('Setback 4.5 m, plot 1200 sqm.', read({ answer: helper }, 'By-law 12: setback 4.5 m')), [])
  assert.deepEqual(values(helper, read('plot 1200 sqm')), ['4.5 m'], 'the line itself is not counted twice')
})

test('the line for the person names at most eight and says how many more', () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ value: `${i + 2}.5 m`, line: '' }))
  assert.equal(nowhereLine([]), null)
  assert.equal(nowhereLine(many.slice(0, 2)), `${NOWHERE}2.5 m; 3.5 m.`)
  assert.deepEqual(unsourced(`It is not known.\n\n${NOWHERE}4.5 m.`, new ReadFigures(), true), [], 'the line itself states nothing')
  assert.match(nowhereLine(many)!, /9\.5 m; and 3 more\.$/)
})

test('an action is looked through as a whole, and very long reading does not hang', () => {
  assert.deepEqual(values(outgoingText({ to: 'a1@x.in', body: ['Fee: Rs 7,50,000', { due: '3 March 2027' }], amount: 750000 }), read('fee 7.5 lakh')), ['3 March 2027'])
  const long = read(...Array.from({ length: 40 }, (_, i) => `Item ${i} costs ${i * 1111} for ${i}.5 sqm on 3 May. `.repeat(2000)))
  const start = Date.now()
  assert.deepEqual(values('One costs 43,329 and one 9,876,543.', long), ['98,76,543'])
  assert.ok(Date.now() - start < 8000, 'took too long')
  assert.equal(plain('1) Rs. 5,000 for A-101').trim(), 'Rs. 5,000 for')
})

test('an hour the person wrote without am or pm counts for both; a number of something else does not', () => {
  const r = read('Find an hour between 10 and 6 on Friday, or at 11.')
  assert.deepEqual(values('It is at 10 am, or 6 pm, or 11 am.', r), [])
  assert.deepEqual(values('It is at 3 pm.', r), ['15:00'])
  assert.deepEqual(values('It is at 10:30 am.', r), ['10:30'])
  for (const other of ['It takes from 10 to 12 days.', 'Sheet 10 and 6.', 'by 10%', 'at 10.5 m']) assert.deepEqual(values('It is at 10 am.', read(other)), ['10:00'], other)
})

test('a period that ends on a known day may begin whole months before it, any other day is asked about', () => {
  const r = new ReadFigures()
  r.add('It is now 2026-12-25T10:00:00Z')
  assert.deepEqual(values('Rule changes between 25 October and 25 December 2026.', r), [])
  assert.deepEqual(values('Rule changes between 21 October and 25 December 2026.', r), ['21 October'])
  assert.deepEqual(values('The order came on 25 October 2026.', r), ['25 October 2026'])
})

test('what the person sees in the answer itself is not called unproved', () => {
  assert.deepEqual(worthTelling(['Three most important changes in 25 Oct-25 Dec 2026 identified', 'The drawing is saved in the project folder']), ['The drawing is saved in the project folder'])
})

test('the numbers of its own headings are not figures; a measure in a heading, and one after "see", are', () => {
  const report = '## 1. Gurugram\n\n### 1.2 Fee\n\nNot found.\n\n### 1.6 Renewal\n\nNo fee (see 1.2). Headings 1.2–1.6 are section numbers.'
  assert.deepEqual(values(report, new ReadFigures()), [])
  assert.deepEqual(values('### 1.2 Setback\n\nThe front setback is 1.2 m.', new ReadFigures()), ['1.2 m'])
  assert.deepEqual(values('### 1.5 m setback\n\nAs drawn.', new ReadFigures()), ['1.5 m'])
  assert.equal(values('### 1.2 Fee\n\nFor the rate see 4.75 in the list.', new ReadFigures()).length, 1)
})
