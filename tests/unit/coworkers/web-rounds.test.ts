// What made web work slow or lost its result on 25 December: found by asking real questions.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { mendAddresses } from '@/lib/coworkers/kept'
import { placesOf } from '@/lib/coworkers/page-outline'
import { isClosing, ONE_FOR_ALL } from '@/lib/coworkers/words'
import { T, TOOLS, World, type Out } from './engine-world'

test('a closing line is known from an answer', () => {
  for (const t of ['Bringing this Gurugram-only part to a close now with the verified findings, marking fee and timeline could-not-find.', 'Confirmed, closing the job now.', 'All right. Finishing with the report.', 'I am wrapping up this part now.']) assert.ok(isClosing(t), t)
  for (const t of ['The fee is nil.', 'Closing date: 15 January 2027.', 'Closing the work needs form 4.', 'Finishing the report took two days. The fee is nil.', 'Closing now: the fee is nil.', '', 'Submitted to the office.', `Closing ${'very '.repeat(80)}now.`]) assert.ok(!isClosing(t), t)
})

const REPORT = `The Fire Services department gives it. ${'It is needed above 15 metres. '.repeat(20)}`
const fin = (text: string, answer: string, more: Record<string, unknown> = {}): Out => ({ text, calls: [['job.finish', { state: 'done', answer, ...more }]] })
const LINE = 'Bringing this part to a close now with the verified findings.'

test('a closing line after the check never takes the place of the findings', async () => {
  for (const [first, last] of [[fin(REPORT, 'same'), fin(LINE, '')], [fin('', REPORT), fin('', LINE)], [fin('', REPORT), fin(LINE, LINE)], [fin(REPORT, ''), fin(LINE, 'same')]] as const) {
    const w = new World((a) => (a.n === 1 ? [['files.make', { id: 'x' }]] : a.n === 2 ? first : last))
    const r = await w.run()
    assert.equal(r.state, 'done')
    assert.ok('answer' in r && r.answer.startsWith(REPORT.trim()) && !r.answer.includes('Bringing this'), JSON.stringify(r).slice(0, 300))
  }
})

test('a closing line alone is sent back once; then what was given one by one is the answer', async () => {
  const w = new World((a) => (a.n === 1 ? [['web.read', { id: 'x' }]] : fin('', LINE, { values: { office: 'Fire Services', fee: 'nil' } })), undefined, { from: 'coworker', give: ['office: text', 'fee: text'] })
  const r = await w.run()
  assert.match(w.asks[2]!.last, /Write the answer itself/)
  assert.ok('answer' in r && /office: Fire Services\nfee: nil/.test(r.answer), JSON.stringify(r))
})

test('a copied address with a wrong dot is put right, and no other is touched', () => {
  const read = ['https://prs.example/2022/ActNo.16of2022U.P.pdf', 'https://prs.example/2022/ActNo.17of2022U.P.pdf', 'https://a.example/x-1', 'https://a.example/x/1']
  assert.equal(mendAddresses('See https://prs.example/2022/ActNo.16of2022.U.P.pdf, and [this](https://prs.example/2022/ActNo.16of2022.U.P.pdf).', read), 'See https://prs.example/2022/ActNo.16of2022U.P.pdf, and [this](https://prs.example/2022/ActNo.16of2022U.P.pdf).')
  for (const t of ['https://prs.example/2022/ActNo.18of2022U.P.pdf', 'https://other.example/2022/ActNo.16of2022.U.P.pdf', 'https://a.example/x_1', 'https://prs.example/2022/ActNo.16of2022U.P.pdf', 'no address']) assert.equal(mendAddresses(t, read), t)
})

test('words are looked for in a whole page at once', () => {
  const text = `${'a '.repeat(3000)}as per\n Table-I appended. ${'b '.repeat(3000)}TABLE  I again. Table is here.`
  const p = placesOf(text, 'Table I')
  assert.equal(p.found, 2)
  assert.match(p.text, /^\[from \d+\]\n[^]*Table-I appended[^]*\n\n\[from \d+\]\n[^]*TABLE  I again/)
  const from = Number(/\[from (\d+)\]/.exec(p.text)![1])
  assert.ok(text.slice(from, from + 300).includes('Table-I'), 'reading on from there shows it')
  assert.deepEqual([placesOf(text, 'Table II').found, placesOf(text, '--').found, placesOf('नवीनीकरण की अवधि', 'नवीनीकरण').found, placesOf('the renewal', 'renew').found], [0, 0, 1, 1])
  assert.ok(placesOf('x '.repeat(100_000), 'x').text.length < 20_000, 'a word that stands everywhere')
})

test('the whole question for one coworker is asked back once, several parts at once are not', async () => {
  const tools = [...TOOLS.filter((t) => t.gateName !== 'web.search'), T('web.search', 'R', true)]
  const ask = (n: number): [string, unknown] => ['team.ask', { coworker: `w0${n}`, why: 'much-reading', task: 'Find it.' }]
  const go = async (calls: Array<[string, unknown]>, input = {}) => { const w = new World((a) => (a.n === 1 ? calls : 'It is nil.'), undefined, { tools, ...input }); await w.run().catch(() => null); return w }
  const one = await go([ask(1)])
  assert.ok(one.asks[1]!.last.includes(ONE_FOR_ALL) && !one.ran.some((x) => x.startsWith('team.ask')), JSON.stringify(one.ran))
  assert.ok((await go([ask(1), ask(2)])).ran.filter((x) => x.startsWith('team.ask')).length === 2)
  assert.ok((await go([ask(1)], { tools: TOOLS.filter((t) => t.gateName !== 'web.search') })).ran.some((x) => x.startsWith('team.ask')), 'who cannot search has to ask')
})
