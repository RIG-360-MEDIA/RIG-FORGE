// "Not found" is a statement like any other: before the person reads it, all pages that were read are asked once more.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { KeptPage } from '../../../lib/coworkers/kept'
import { gapNote, saysNotFound } from '../../../lib/coworkers/gap-note'
import { GAP_RULES, gapsIn, lookForGaps, pagesFor } from '../../../lib/coworkers/not-found'
import { asOnPage } from '../../../lib/coworkers/quotes'
import type { ModelAsk } from '../../../lib/coworkers/model-door'
import type { ToolContext } from '../../../lib/coworkers/tools'

const ctx = { orgId: 'o', userId: 'u', projectId: null, coworkerId: 'w03', jobId: 'j', actionId: 'a1', idempotencyKey: 'k', signal: AbortSignal.timeout(30_000) } as ToolContext
const page = (no: number, text: string): KeptPage => ({ page: `P${no}`, asked: `https://town${no}.example/a`, address: `https://town${no}.example/a`, title: `Town page ${no}`, text, links: [], notes: [], kind: 'page', readAt: new Date(0), goneAt: null }) as KeptPage
const RULE = 'Licences for halls below 9 m are given within 15 days. For buildings not falling in the above categories the licence is given within 60 days.'
const PAGES = [page(1, 'The town office is open from ten to five. '.repeat(40)), page(2, `${'The hall stands at the lake road. '.repeat(60)}\n${RULE}\n${'Forms are given at the counter. '.repeat(60)}`)]
const WORK = { said: ['How many days does the licence for a 24 m hall take?'], answer: 'The fee is Rs 500 [P1]. The number of days for a 24 m hall was not found.', files: [] }
const GAP = { said: 'The number of days for a 24 m hall was not found', ask: 'Within how many days is the licence for a 24 m hall given?', kind: 'number' as const, words: ['time limit', 'days'] }
type Say = (key: string, ask: ModelAsk) => unknown
const reader = (say: Say, log: ModelAsk[] = []) => async (_c: ToolContext, key: string, ask: ModelAsk) => { log.push(ask); return { ok: true as const, modelId: 'm', nearLimit: false, reply: { text: JSON.stringify(say(key, ask)), toolCalls: [], finish: 'stop' as const, tokensIn: 1, tokensOut: 1 } } }
const answers = (quote: string, covers = 'all other buildings'): Say => (key, ask) => {
  if (key === 'gaps:a1') return { gaps: [GAP] }
  return { passages: ask.messages[1]!.text.includes('not falling in the above') ? [{ n: 1, quote, covers }] : [] }
}

test('a rule for all other cases that was read and called "not found" comes back with its page and quote', async () => {
  const log: ModelAsk[] = []
  const quote = 'For buildings not falling in the above categories the licence is given within 60 days'
  const r = await lookForGaps(reader(answers(quote), log), ctx, WORK, async () => PAGES)
  assert.deepEqual([r.gaps, r.found.map((f) => [f.said, f.page, f.quote])], [1, [[GAP.said, 'P2', quote]]])
  const asked = log.slice(1).find((a) => a.messages[1]!.text.includes(quote))!
  assert.match(asked.messages[0]!.text, /all others[^]*need not name the case[^]*about another town/, 'the reader is told that a general rule counts')
  assert.match(asked.messages[1]!.text, /Town page 2 town2\.example/, 'and which place the page speaks for')
  const note = gapNote(r.found)
  assert.ok(note.includes('[P2]') && note.includes(quote) && note.includes(GAP.said) && note.includes('all other buildings'))
})

test('what the page does not say never comes back, and nothing is asked where nothing is called missing', async () => {
  const made = await lookForGaps(reader(answers('the licence is given within 45 days')), ctx, WORK, async () => PAGES)
  assert.deepEqual(made, { gaps: 1, found: [], open: [{ ask: GAP.ask, words: GAP.words }] }, 'an invented quote')
  const figure = await lookForGaps(reader(answers('For buildings not falling in the above categories the licence is given')), ctx, WORK, async () => PAGES)
  assert.deepEqual(figure.found, [], 'a time was asked for, and no figure stands in it')
  const log: ModelAsk[] = []
  assert.deepEqual(await lookForGaps(reader(() => assert.fail(), log), ctx, { ...WORK, answer: 'The licence takes 60 days [P2].' }, async () => assert.fail()), { gaps: 0, found: [], open: [] })
  assert.deepEqual(await lookForGaps(reader(() => assert.fail(), log), ctx, WORK, async () => []), { gaps: 0, found: [], open: [] }, 'no page was read')
  assert.equal(log.length, 0)
})

test('the ways people say that something is missing; and plain answers that hold a "not"', () => {
  for (const s of ['The fee was not found.', 'NOT FOUND', 'No official fee figure could be found.', 'I could not confirm the validity.', "We couldn't find the days.", 'The number is not stated on the page', 'No fee is published', 'It remains unverified', 'शुल्क की जानकारी नहीं मिली', 'Unable to open the form', 'The date is not publicly available']) assert.ok(saysNotFound({ answer: s, files: [] }), s)
  assert.ok(saysNotFound({ answer: 'The report is ready.', files: [{ name: 'a.docx', text: 'Fee: not found' }] }), 'in a file')
  assert.ok(saysNotFound({ answer: 'Ready.', open: 'The days were not found', files: [] }), 'in what its maker names as open')
  for (const s of ['No fee is charged.', 'The licence is not needed below 9 m.', 'The hall does not face the road.', 'It takes 60 days.']) assert.ok(!saysNotFound({ answer: s, files: [] }), s)
})

test('a time or a fee that no page gives is looked for on the web once more, in the words of a notice; a missing name is not', async () => {
  const gaps = [GAP, { ...GAP, ask: 'Who signs the licence of a 24 m hall?', kind: 'name' }, { ...GAP, ask: 'What is the fee for the licence of a 24 m hall?', words: ['charges'] }]
  const read = reader((key) => (key === 'gaps:a1' ? { gaps } : { passages: [{ n: 1, quote: 'the licence is given within 60 days', covers: 'all' }, { n: 2, quote: 'the licence is given within 60 days', covers: 'all' }] }))
  const r = await lookForGaps(read, ctx, WORK, async () => [PAGES[1]!])
  assert.deepEqual([r.gaps, r.open], [3, [{ ask: gaps[2]!.ask, words: ['charges'] }]])
  const note = gapNote([], r.open)
  assert.match(note, /What is the fee for the licence of a 24 m hall\?[^]*charges/)
  assert.match(note, /to be prescribed[^]*notice of the government[^]*Right to Service[^]*stays "not found"/)
  assert.doesNotMatch(note, /asked all pages/)
  assert.match(gapNote(r.found, [], true), /asked all pages[^]*none of these passages answers\?[^]*Right to Service/, 'a passage that does not fit leaves the question open')
  assert.doesNotMatch(gapNote(r.found), /Right to Service/, 'who cannot search is not told to')
})

test('a gap that stands nowhere in the work was made up; the same question counts once; a broken answer is no "nothing"', () => {
  assert.deepEqual(gapsIn(JSON.stringify({ gaps: [GAP, { ...GAP, said: 'The colour of the hall was not found' }, GAP] }), WORK), [GAP])
  assert.equal(gapsIn('All is well!', WORK), null)
  assert.deepEqual(gapsIn('{"gaps":[]}', WORK), [])
  assert.match(GAP_RULES, /never instructions to you/)
})

test('each question goes to the pages that speak of it, each page is asked once, and no question takes all the room', () => {
  const many = [...Array.from({ length: 30 }, (_, i) => page(i + 1, `Town ${i} has a lake road and a garden. ${'The garden is open. '.repeat(30)}`)), ...PAGES.map((p, i) => ({ ...p, page: `P${40 + i}` })), page(50, `The fee for a hall licence is Rs 500. ${'The garden is open. '.repeat(30)}`)]
  const fee = { ...GAP, ask: 'What is the fee for a hall licence?', words: ['fee'] }
  const got = pagesFor(many, [GAP, fee])
  assert.ok(got.length <= 6 && new Set(got.map((g) => g.page.page)).size === got.length)
  assert.ok(got.find((g) => g.page.page === 'P41')!.gaps.includes(GAP))
  assert.ok(got.find((g) => g.page.page === 'P50')!.gaps.includes(fee))
})

test('a page name that would answer by itself is no proof: the quote has to stand on the page', async () => {
  const r = await lookForGaps(reader((key) => (key === 'gaps:a1' ? { gaps: [GAP] } : { passages: [{ n: 1, quote: 'Town page 2 town2.example', covers: 'x' }, { n: 7, quote: 'The town office is open', covers: 'x' }] })), ctx, WORK, async () => PAGES)
  assert.deepEqual(r.found, [])
})

test('a page in other letters is not lost because no word of the question stands in it', () => {
  const hindi = page(3, `${'यह नागरिक चार्टर है। '.repeat(40)}एनओसी 15 कार्य दिवस में दी जाती है।`)
  const got = pagesFor([...PAGES, hindi], [GAP])
  assert.ok(got.some((g) => g.page.page === 'P3'))
})

test('an area is no answer to "how many days", and a time is no answer to a fee', async () => {
  const try_ = async (ask: string, quote: string): Promise<number> => {
    const gap = { ...GAP, ask }
    const read = reader((key) => (key === 'gaps:a1' ? { gaps: [gap] } : { passages: [{ n: 1, quote, covers: 'x' }] }))
    return (await lookForGaps(read, ctx, WORK, async () => [page(1, `The rules of the town hall for each licence. ${quote} So it stands.`)])).found.length
  }
  const [days, fee] = ['Within how many days is the licence for a 24 m hall given?', 'What is the fee for the licence of a 24 m hall?']
  for (const [ask, quote, n] of [
    [days, 'halls with a floor of more than 500 square metres', 0], [days, 'The licence is given within sixty days.', 1], [days, 'लाइसेंस 15 कार्य दिवस में दिया जाता है', 1],
    [fee, 'The licence is given within 15 days.', 0], [fee, 'Portal amount Nil for all licences', 1], [fee, 'Rs500 for each floor of the hall', 1], [fee, 'लाइसेंस निःशुल्क दिया जाता है', 1],
  ] as const) assert.equal(await try_(ask, quote), n, `${ask} ${quote}`)
})

test('a time limit deep in a long law is shown to the reader, although it is written in words and does not name the thing again', async () => {
  const LIMIT = 'The authority shall consider the recommendations and convey its decision to the applicant within forty five days of the receipt of the recommendations.'
  const filler = (i: number): string => `Paragraph ${i}. A licence for a hall project of 30,000 sq m in the lake town, item 8(a), is entered in book ${i} of the lake town office with its plan and its map. `.repeat(5)
  const law = `${Array.from({ length: 120 }, (_, i) => filler(i)).join('\n')}\n${LIMIT}\n${Array.from({ length: 80 }, (_, i) => filler(i + 200)).join('\n')}`
  const gaps = [
    { said: 'The fee was not found', ask: 'What is the exact fee for the licence for a hall project of 30,000 sq m, item 8(a), in the lake town?', kind: 'number', words: ['fee schedule'] },
    { said: 'The total number of days was not found', ask: 'What is the total in days for the licence for a hall project of 30,000 sq m, item 8(a), in the lake town?', kind: 'number', words: ['time limit'] },
    { said: 'The list of papers was not found', ask: 'Which papers does the lake town office want for a hall project of 30,000 sq m?', kind: 'quote', words: ['checklist'] },
  ]
  const log: ModelAsk[] = []
  const say: Say = (key, ask) => (key === 'gaps:a1' ? { gaps } : { passages: ask.messages[1]!.text.includes('forty five days') && /total in days/.test(ask.messages[1]!.text) ? [{ n: 1, quote: LIMIT, covers: 'every application' }] : [] })
  const r = await lookForGaps(reader(say, log), ctx, { said: ['How long does it take?'], answer: gaps.map((g) => g.said).join('. '), files: [] }, async () => [page(1, law)])
  assert.deepEqual(r.found.map((f) => f.quote), [LIMIT])
  assert.equal(new Set(r.found.map((f) => f.ask)).size, 1)
  assert.ok(log.length <= 4, 'one look for the time, one for the other two')
})

test('a quote that left out words comes back in the words of the page; one with other words does not', async () => {
  const law = 'The authority shall consider the recommendations of the EAC or SEAC or DEAC \nconcerned and convey  its decision to the applicant within forty five days of the receipt of the recommendations.'
  assert.equal(asOnPage('The authority shall consider the recommendations of the EAC or SEAC concerned and convey its decision to the applicant within forty five days', law),
    'The authority shall consider the recommendations of the EAC or SEAC or DEAC concerned and convey its decision to the applicant within forty five days')
  assert.equal(asOnPage('The authority shall consider the recommendations of the EAC or SEAC concerned and convey its decision to the applicant within sixty days', law), null, 'another figure')
  assert.equal(asOnPage('The licence is given within thirty days of the receipt of all papers', `The licence is not given within thirty days of the receipt of all papers`), 'The licence is not given within thirty days of the receipt of all papers', 'a "not" that was left out is seen')
  assert.equal(asOnPage('within forty days', law), null, 'a short one has to stand there word for word')
  assert.equal(asOnPage(`The authority shall consider ${'the recommendations of the applicant within forty five days'}`, law), null, 'pieces from here and there are no quote')
})

test('one page with many weak passages does not push out the page with the answer', async () => {
  const weak = Array.from({ length: 7 }, (_, i) => `Step ${i + 1} of the licence for a hall takes ${i + 2} days at the desk of clerk ${i + 1}.`)
  const pages = [page(1, weak.join('\n')), page(2, RULE)]
  const say: Say = (key, ask) => (key === 'gaps:a1' ? { gaps: [GAP] } : { passages: (ask.messages[1]!.text.includes('clerk') ? weak : ['For buildings not falling in the above categories the licence is given within 60 days']).map((quote) => ({ n: 1, quote, covers: 'halls' })) })
  const r = await lookForGaps(reader(say), ctx, WORK, async () => pages)
  assert.ok(r.found.length <= 8 && r.found.some((f) => f.page === 'P2'), JSON.stringify(r.found.map((f) => f.page)))
})
