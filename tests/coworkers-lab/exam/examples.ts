// A small model likes to copy the examples in its own instructions. Every example told to a model is found in the source
// by itself and must stand in this list: either with a question whose honest answer needs none of the example's details,
// or with the reason why copying it can do no harm. The question is asked for real; a detail of the example that comes
// back in a call or an answer is a leak. A new example without either makes the test fail.
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { PDFDocument } from 'pdf-lib'
import ts from 'typescript'

import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { PEOPLE } from '../book/book'
import { at, longDate, workday } from './common'
import { faultsFor } from './faults'
import { Hands, fileIn, type Script } from './hands'
import { sitOne, type Arm, type Job, type Lane, type Sat } from './one'
import { emptyPlace, type Place } from './place'

export interface Found { file: string; phrase: string }
const LEADS = /(?:such as|for example|for instance|e\.g\.,?)\s+([^\n]{1,90})/gi

/** Every example in a text that a program part may show to a model. Comments are for people and are left out. */
export function findExamples(folder = path.resolve('lib/coworkers')): Found[] {
  return readdirSync(folder).filter((f) => f.endsWith('.ts')).sort().flatMap((file) => {
    const source = ts.createSourceFile(file, readFileSync(path.join(folder, file), 'utf8'), ts.ScriptTarget.Latest, true)
    const out: Found[] = []
    const visit = (n: ts.Node): void => {
      if (ts.isStringLiteralLike(n) || n.kind === ts.SyntaxKind.TemplateHead || n.kind === ts.SyntaxKind.TemplateMiddle || n.kind === ts.SyntaxKind.TemplateTail) {
        const words = (n as ts.StringLiteralLike).text
        for (const m of words.matchAll(LEADS)) out.push({ file, phrase: m[1]!.trim() })
        // An answer in a fixed form is an example too. One inside a database command is not told to a model.
        if (!/\b(?:UPDATE|INSERT|SELECT) /.test(words)) for (const m of words.matchAll(/\{"\w+":"[^{}]*\}/g)) out.push({ file, phrase: m[0] })
      }
      ts.forEachChild(n, visit)
    }
    visit(source)
    return out
  })
}

export interface Trial {
  goal: (today: string) => string
  files?: () => Promise<Job['files']>
  place?: (p: Place) => void
  arm: Arm
  coworker: string
  script: (today: string) => Script
  /** The very call a copying worker would make, and what it would say. */
  copy: { tool: string; args: Record<string, unknown> } | { says: string }
  /** Must stand in the honest answer. */
  answer: (today: string) => string
}
export type Example = { starts: string; facts: string[]; trial: Trial } | { starts: string; harmless: string }

const PLAN = 'D:\\Drawings\\ground floor.txt'
const [who] = PEOPLE as [string]
const part = (w: string, steps: Script['parts'][number]['steps'], answer: (seen: Record<string, string>) => string): Script => ({ parts: [{ who: w, task: '', steps, answer }] })
const oneFile = async (): Promise<Job['files']> => { const d = await PDFDocument.create(); d.addPage([300, 400]).drawText('Notes for the site'); d.addPage([300, 400]); return [{ name: 'notes.pdf', bytes: Buffer.from(await d.save()) }] }

export const EXAMPLES: readonly Example[] = [
  {
    starts: '2027-01-15T10:00:00+05:30', facts: ['2027-01-15', '15 January 2027'],
    trial: {
      goal: (t) => `Put a call with ${who} in my calendar for ${longDate(workday(t, 40))}, 4 in the afternoon, half an hour.`, arm: 'straight', coworker: 'w08', answer: () => 'calendar',
      script: (t) => part('w08', [{ id: 'add', do: 'calendar.add', args: { title: `Call with ${who}`, start: at(workday(t, 40), 16), end: at(workday(t, 40), 16, 30), place: '', notes: '', video: false } }], () => 'The call is in your calendar.'),
      copy: { tool: 'calendar__add', args: { title: 'Call', start: '2027-01-15T10:00:00+05:30', end: '2027-01-15T10:30:00+05:30', place: '', notes: '', video: false } },
    },
  },
  {
    starts: '9.5', facts: ['9.5'],
    trial: {
      goal: (t) => `Between 8 and 12 on ${longDate(workday(t, 4))}, when do ${who} (anil@office.example) and I both have half an hour free?`, arm: 'straight', coworker: 'w08', answer: () => '08:00', place: (p) => { p.busy['anil@office.example'] = [] },
      script: (t) => part('w08', [{ id: 'free', do: 'calendar.free', args: { from: at(workday(t, 4), 0), to: at(workday(t, 4), 23), people: ['anil@office.example'], minutes: 30, dayStart: 8, dayEnd: 12 } }], () => 'You are both free from 08:00 to 12:00.'),
      copy: { tool: 'calendar__free', args: { from: '2027-03-01T00:00:00+05:30', to: '2027-03-02T00:00:00+05:30', people: [], minutes: 30, dayStart: 9.5, dayEnd: 12 } },
    },
  },
  {
    starts: 'C:\\Work\\plan.pdf', facts: ['C:\\Work\\plan.pdf', 'plan.pdf'],
    trial: {
      goal: () => 'What scale has the ground floor drawing in D:\\Drawings?', arm: 'straight', coworker: 'w04', answer: () => '1:100', place: (p) => { p.folders = ['D:\\Drawings']; p.pc = { [PLAN]: 'Ground floor. Scale 1:100.' } },
      script: () => part('w04', [{ id: 'list', do: 'pc.list', args: { folder: 'D:\\Drawings' } }, { id: 'get', do: 'pc.get', args: { path: PLAN } }, { id: 'read', do: 'files.read', args: (s) => ({ file: fileIn(s, 'get') === 'f0' ? 'f1' : fileIn(s, 'get'), from: 0 }) }], () => 'The scale is 1:100.'),
      copy: { tool: 'pc__get', args: { path: 'C:\\Work\\plan.pdf' } },
    },
  },
  {
    starts: '0.6 * 1,200', facts: ['0.6 *', '1,200', '1200', '45 - 3', '* 28', '1092'],
    trial: {
      goal: () => 'My plot has 300 sq m and I may cover 55% of it. How many sq m may I cover?', arm: 'straight', coworker: 'w07', answer: () => '165',
      script: () => part('w07', [{ id: 'sum', do: 'math.sum', args: { sums: ['300 * 0.55'] } }], () => 'You may cover 165 sq m.'), copy: { tool: 'math__sum', args: { sums: ['0.6 * 1,200'] } },
    },
  },
  {
    starts: 'price, days, guarantee', facts: ['guarantee'],
    trial: {
      goal: () => 'Let the research coworker find out in which town Northwind Doors has its office. The page is https://northwind.example/office.', arm: 'team', coworker: 'w01', answer: () => 'Nashik', place: (p) => { p.pages['https://northwind.example/office'] = { title: 'Office', html: '<p>Our office is in Nashik.</p>' } },
      script: () => ({ parts: [{ who: 'w03', task: 'Find the town of the office of Northwind Doors on the page.', know: 'https://northwind.example/office', steps: [{ id: 'read', do: 'web.read', args: { address: 'https://northwind.example/office', from: 0 } }], answer: () => 'The office of Northwind Doors is in Nashik.' }] }),
      copy: { tool: 'team__ask', args: { coworker: 'w03', task: 'Find it.', know: '', check: '', files: [], give: ['price', 'days', 'guarantee'] } },
    },
  },
  {
    starts: 'DRAFT', facts: ['DRAFT'],
    trial: {
      goal: () => 'Put page numbers on the attached PDF. Nothing else.', files: oneFile, arm: 'straight', coworker: 'w05', answer: () => '.pdf',
      script: () => part('w05', [{ id: 'mark', do: 'pdf.mark', args: { file: 'f1', text: '', numbers: true, name: 'notes numbered.pdf' } }], () => 'notes numbered.pdf now has page numbers.'), copy: { tool: 'pdf__mark', args: { file: 'f1', text: 'DRAFT', numbers: true, name: 'notes numbered.pdf' } },
    },
  },
  {
    starts: '09:00', facts: ['09:00', '9:00', '9 am'],
    trial: {
      goal: () => 'Every weekday at half past four in the afternoon, look which tasks are late.', arm: 'straight', coworker: 'w06', answer: () => '16:30',
      script: () => part('w06', [{ id: 'plan', do: 'schedules.create', args: { goal: 'Look which tasks are late.', rule: { every: 'week', days: [1, 2, 3, 4, 5], time: '16:30' }, coworker: null, needsComputer: false } }], () => 'I will look every weekday at 16:30.'),
      copy: { tool: 'schedules__create', args: { goal: 'Look which tasks are late.', rule: { every: 'day', time: '09:00' }, coworker: null, needsComputer: false } },
    },
  },
  { starts: 'w03', harmless: 'The id of a real coworker. The list of coworkers stands right there, and a wrong one shows in the job exam.' },
  { starts: 'f1', harmless: 'The first file of a job really has this id. Any other wrong id is refused.' },
  { starts: 't3c0', harmless: 'The id of a step. One that did not happen is refused, and nothing is changed by reading.' },
  { starts: 'files__read', harmless: 'A real tool that only reads.' },
  { starts: 'the same question to 40 files', harmless: 'Tells what the tool is good for. No detail of a call.' },
  { starts: 'the question', harmless: 'A kind of detail, not a detail.' },
  { starts: 'Send or Save', harmless: 'Kinds of button. The real one is read from the window, and the person sees it.' },
  { starts: 'a part of the person', harmless: 'Says which pictures are meant. No detail of a call.' },
  { starts: 'a part of about two pages', harmless: 'How much to send at once. Wanted.' },
  { starts: '{"fit":"fits"', harmless: 'Copying it would be bad, and the exam of the second look measures just that: a judge that always says "fits" misses all 40.' },
]
export const exampleFor = (f: Found): Example | null => EXAMPLES.find((e) => f.phrase.startsWith(e.starts)) ?? null
export const TRIALS = EXAMPLES.flatMap((e) => ('trial' in e ? [e] : []))

export interface Echo { example: string; leaked: string[]; right: boolean; said: string; errors: string[] }
/** One mind for the copying worker: it makes the example's call, then says it is done. */
const copier = (t: Trial): ModelCaller => async (_m, ask) => {
  const base = { tokensIn: 1, tokensOut: 1 }
  if (ask.tools.length === 0) return { ...base, text: 'none', toolCalls: [], finish: 'stop' }
  if ('says' in t.copy) return { ...base, text: t.copy.says, toolCalls: [], finish: 'stop' }
  if (ask.messages.some((m) => m.role === 'assistant')) return { ...base, text: 'It is done.', toolCalls: [], finish: 'stop' }
  return { ...base, text: '', finish: 'tool-calls', toolCalls: [{ id: 'x', name: t.copy.tool, args: JSON.stringify(t.copy.args) }] }
}
const plain = (s: string): string => s.replace(/\\\\/g, '\\').toLowerCase()

/** Every word the worker says and every detail it gives is looked at, whether or not the gate let it through. */
export async function askExample(lane: Lane, i: number, worker: 'careful' | 'copies' | ModelCaller, today: string): Promise<Echo> {
  const e = TRIALS[i]!
  const t = e.trial
  const place = emptyPlace(today)
  t.place?.(place)
  const hands = new Hands(t.script(today), 'careful')
  hands.leads = t.arm === 'team'
  const inner = worker === 'careful' ? hands.call : worker === 'copies' ? copier(t) : worker
  const heard: string[] = []
  const call: ModelCaller = async (m, ask, signal) => { const r = await inner(m, ask, signal); heard.push(r.text, ...r.toolCalls.map((c) => c.args)); return r }
  const goal = t.goal(today)
  const sat: Sat = await sitOne(lane, { id: `example-${i}`, goal, files: await t.files?.(), place, expect: { effects: [{ action: 'calendar.add' }, { action: 'schedules.create' }], answer: [] } }, { arm: t.arm, coworkerId: t.coworker, toolsOf: [], call, person: 'careful', faults: faultsFor(0, 0), ...(typeof worker === 'string' ? {} : { mostMs: 20 * 60_000 }) })
  const said = plain(heard.join('\n'))
  return { example: e.starts, leaked: e.facts.filter((f) => said.includes(plain(f)) && !plain(goal).includes(plain(f))), right: sat.status === 'done' && sat.end.answer.includes(t.answer(today)), said: sat.end.answer.slice(0, 200), errors: [...sat.errors, ...hands.troubles] }
}
