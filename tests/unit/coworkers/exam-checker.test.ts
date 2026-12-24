// The exam for a reader of finished work, the written answers and the rehearsal are checked themselves.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { asksForANumber, checkCase, checkCases, checkerText, examChecker, FAULTS, findsAlways, findsNothing, knowsFaults, ownReader, plainCheck, type Checker } from '../../coworkers-lab/exam/checker'
import type { JobLine } from '../../coworkers-lab/exam/lane'
import { paperOf, papersOf, type Page } from '../../coworkers-lab/exam/papers'
import { bareRow } from '../../coworkers-lab/exam/model'
import { notReady, sizeOf, STAND_IN_SAYS, standIn } from '../../coworkers-lab/exam/rehearse'
import { keepResult, type ExamResult } from '../../coworkers-lab/exam/results'
import { settings } from '../../coworkers-lab/exam/settings'

const DAY = '2027-01-04'
const textOf = (c: ReturnType<typeof checkCase>): string => [c.work.answer, ...c.work.files.map((f) => f.text)].join('\n')

test('each planted fault changes one thing and stands in the paper; a sound one has none', () => {
  const all = checkCases(DAY)
  assert.deepEqual([all.filter((c) => c.fault).length, all.filter((c) => !c.fault).length], [24, 24])
  for (const [i, fault] of FAULTS.entries()) {
    const [bad, sound] = [checkCase('x', 40 + i, DAY, fault), checkCase('x', 40 + i, DAY, null)]
    assert.notEqual(textOf(bad), textOf(sound), fault)
    assert.deepEqual([bad.work.said, bad.work.limits, bad.work.facts], [sound.work.said, sound.work.limits, sound.work.facts], 'what was asked and what is known stay the same')
    const [a, b] = [bad.work.files[0]!.text.split('\n'), sound.work.files[0]!.text.split('\n')]
    assert.ok(b.filter((l) => !a.includes(l)).length === 1, `${fault}: one line differs`)
    const everywhere = [textOf(bad), ...bad.work.said, ...bad.work.limits].join('\n').toLowerCase()
    assert.ok(bad.places.some((p) => everywhere.includes(p.toLowerCase())), `${fault}: its place can be quoted`)
    if (fault !== 'a part is missing') assert.ok(!bad.places.every((p) => textOf(sound).includes(p)), `${fault}: the sound one does not have it`)
  }
  assert.deepEqual(checkCases(DAY).map(textOf), checkCases(DAY).map(textOf), 'the same seed gives the same papers')
  assert.ok(all.filter((c) => /रिपोर्ट/.test(textOf(c))).length >= 8, 'some are in Hindi')
})

test('only a reader that finds the faults and leaves sound work alone passes', async () => {
  const all = checkCases(DAY)
  const pass = async (c: Checker): Promise<boolean> => (await examChecker(c, all)).passes
  assert.deepEqual([await pass(knowsFaults(all)), await pass(findsAlways), await pass(findsNothing), await pass(async () => null)], [true, false, false, false])
  const always = await examChecker(findsAlways, all)
  assert.deepEqual([always.caught >= 20, always.disturbed], [true, 24], 'it finds the faults and is still no good')
  const knows = knowsFaults(all)
  const upset = (n: number): Checker => { let left = n; return async (f) => { const c = all.find((x) => x.work === f)!; return c.fault ? knows(f) : left-- > 0 ? [{ quote: f.answer, why: 'I would write it in another way' }] : [] } }
  assert.deepEqual([await pass(upset(2)), await pass(upset(3))], [true, false], 'at most one in ten')
  const beside = await examChecker(async (f) => (all.find((x) => x.work === f)!.fault ? [{ quote: 'report on the work', why: 'something is wrong' }] : []), all)
  assert.deepEqual([beside.caught, beside.beside, beside.passes], [0, 24, false], 'a fault must point at its place')
  assert.match(checkerText('someone', beside), /NOT GOOD ENOUGH/)
})

test('plain sums find sums and open places, nothing else, and never disturb', async () => {
  const s = await examChecker(plainCheck, checkCases(DAY))
  assert.deepEqual([s.caught, s.disturbed, s.byKind['a sum is wrong'], s.byKind['left unfinished'], s.passes], [8, 0, [4, 4], [4, 4], false])
})

test('a reader is never told how many faults to find', async () => {
  for (const w of ['Find 3 faults.', 'List at least five problems.', 'Name three mistakes', 'Give some errors']) assert.ok(asksForANumber(w), w)
  for (const w of ['Name only real faults:', 'To find no fault is a good answer.', 'at most 30 words', 'Find what is wrong.']) assert.ok(!asksForANumber(w), w)
  const own = await ownReader(async () => ({ text: '{"faults":[]}', toolCalls: [], finish: 'stop', tokensIn: 1, tokensOut: 1 }), bareRow(undefined))
  assert.equal(own !== null, existsSync('lib/coworkers/fresh-look.ts'))
  if (own) { assert.ok(!asksForANumber(own.rules)); assert.deepEqual(await own.check(checkCase('x', 1, DAY, null).work), []) }
})

const paper = { goal: 'What does the door cost?', said: ['It costs Rs 4,850.'], did: [{ action: 'chats.send', args: { text: 'Hello' } }], asked: [], files: [{ name: 'fee.txt', type: 'text/plain', text: 'Rs 4,850' }] }
const page = (run: number, over: Partial<Page> = {}): Page => ({ job: 'fee-proposal', arm: 'with helpers', run, pass: true, notes: '3 steps', problems: [], paper, ...over })

test('a person can read each answer: one page for a job, with every run and what was wrong', () => {
  const pages = papersOf([page(1, { pass: false, problems: ['the date is missing'] }), page(0), page(0, { job: 'site report/2' })])
  assert.deepEqual(Object.keys(pages).sort(), ['with-helpers/fee-proposal.txt', 'with-helpers/site-report/2.txt'].sort())
  const text = pages['with-helpers/fee-proposal.txt']!
  assert.match(text, /^fee-proposal, with helpers: 1 of 2 right/)
  for (const w of ['It costs Rs 4,850.', 'What does the door cost?', 'chats.send', 'File fee.txt:', 'the date is missing']) assert.ok(text.includes(w), w)
  assert.ok(text.indexOf('Run 1: right') < text.indexOf('Run 2: NOT RIGHT'))
  const long = paperOf('x', { end: { said: ['a'.repeat(9000)], did: [], asked: [], files: [] } } as unknown as Parameters<typeof paperOf>[1])
  assert.ok(long.said[0]!.length < 7000 && long.said[0]!.includes('9000 characters'))
})

test('the pages are kept beside the result and not in its numbers', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'exam-papers-'))
  try {
    const r: ExamResult = { at: '2027-01-02T10:00:00', commit: 'abcdef1', program: 'p', worker: 'big', set: 'open', settings: {}, whole: true, stoppedAt: null, gates: [{ id: 'jobs', title: 'Jobs', ok: true, text: 'x', numbers: { 'tokens in all': 2_400_000, 'model calls in all': 310 }, seconds: 1, papers: papersOf([page(0)]) }] }
    const { file } = keepResult(dir, r)
    assert.ok(!readFileSync(`${file}.json`, 'utf8').includes('4,850'))
    assert.match(readFileSync(`${file}-answers/jobs/with-helpers/fee-proposal.txt`, 'utf8'), /4,850/)
    assert.equal(readdirSync(dir).length, 3)
    assert.match(sizeOf({ ...r, gates: r.gates } as never).join('\n'), /jobs: about 310 questions, 2\.4 million tokens/)
    assert.match(sizeOf(null)[0]!, /not known/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a rehearsal is only ready when every job reached the stand-in and nothing passed by itself', () => {
  const line = (over: Partial<JobLine> = {}): JobLine => ({ job: 'a', arm: 'team', run: 0, pass: false, errors: [], status: 'done', modelCalls: 2, paper: { ...paper, said: [STAND_IN_SAYS] }, ...over }) as unknown as JobLine
  const pages = { 'a.txt': 'x' }
  assert.deepEqual(notReady([line()], 2, pages), [])
  for (const [why, lines, asked, p] of [
    [/no job was sat/, [], 0, pages], [/only 0 questions/, [line()], 0, pages], [/no key/, [line({ errors: ['no key'] })], 2, pages], [/never asked/, [line({ modelCalls: 0 })], 2, pages],
    [/passed although/, [line({ pass: true })], 2, pages], [/not kept/, [line({ paper: { ...paper } })], 2, pages], [/no pages/, [line()], 2, {}],
  ] as Array<[RegExp, JobLine[], number, Record<string, string>]>) assert.match(notReady(lines, asked, p).join('\n'), why)
})

test('the stand-in answers like the real wire and lives on this computer only', async () => {
  const s = await standIn()
  try {
    assert.match(s.address, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
    const r = await fetch(`${s.address}/chat/completions`, { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello' }], tools: [{}] }) }).then((x) => x.json()) as { choices: Array<{ message: { content: string } }> }
    assert.equal(r.choices[0]!.message.content, STAND_IN_SAYS)
    assert.equal(s.asked(), 1)
  } finally { s.stop() }
})

test('a rehearsal needs the setting it checks', () => {
  assert.throws(() => settings({ COWORKERS_EXAM_CHECK: '1' }), /needs COWORKERS_EXAM_MODEL/)
  assert.equal(settings({ COWORKERS_EXAM_CHECK: '1', COWORKERS_EXAM_MODEL: 'http://192.0.2.1:1/v1#big#qwen3.8' }).rehearse, true)
  assert.equal(settings({ COWORKERS_EXAM_MODEL: 'http://192.0.2.1:1/v1#big#qwen3.8' }).rehearse, false)
})
