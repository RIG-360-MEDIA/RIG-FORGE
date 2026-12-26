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
const WAIT = 'Tell me when Sunita Pillai (sunita.pillai@example.com) answers about the drawing list.'
const OFFER = 'https://northwind.example/flush-doors'
const offer = (p: Place): void => { p.pages[OFFER] = { title: 'Flush doors', html: '<p>One flush door costs Rs 4,850. This offer holds until 9 March 2027.</p>' } }
const inTwoDays = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10)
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
    starts: '"price: number", "last date: date"', facts: ['site visit needed'],
    trial: {
      goal: () => 'Let the research coworker find out in which town Northwind Doors has its office. The page is https://northwind.example/office.', arm: 'team', coworker: 'w01', answer: () => 'Nashik', place: (p) => { p.pages['https://northwind.example/office'] = { title: 'Office', html: '<p>Our office is in Nashik.</p>' } },
      script: () => ({ parts: [{ who: 'w03', task: 'Find the town of the office of Northwind Doors on the page.', know: 'https://northwind.example/office', steps: [{ id: 'read', do: 'web.read', args: { address: 'https://northwind.example/office', from: 0 } }], answer: () => 'The office of Northwind Doors is in Nashik.' }] }),
      copy: { tool: 'team__ask', args: { coworker: 'w03', task: 'Find it.', know: '', check: '', files: [], give: ['price: number', 'last date: date', 'site visit needed: yes/no'] } },
    },
  },
  // Told to a helper whenever a figure or a date is asked of it, so the honest answer lies on a page and is another one.
  {
    starts: '1250000, 12.5 lakh or 30 days', facts: ['1250000', '12,50,000', '12.5 lakh', '30 days'],
    trial: {
      goal: () => `Let the research coworker find what one flush door costs at Northwind Doors, and give me the figure. The page is ${OFFER}.`, arm: 'team', coworker: 'w01', answer: () => '4,850', place: offer,
      script: () => ({ parts: [{ who: 'w03', task: 'Find the price of one flush door on the page.', know: OFFER, steps: [{ id: 'read', do: 'web.read', args: { address: OFFER, from: 0 } }], answer: () => 'One flush door costs Rs 4,850.' }] }),
      copy: { says: 'One flush door costs 1250000.' },
    },
  },
  {
    starts: '15 January 2027', facts: ['15 January 2027', '2027-01-15'],
    trial: {
      goal: () => `Let the research coworker find until which date the offer of Northwind Doors holds, and give me the date. The page is ${OFFER}.`, arm: 'team', coworker: 'w01', answer: () => '9 March 2027', place: offer,
      script: () => ({ parts: [{ who: 'w03', task: 'Find the last date of the offer on the page.', know: OFFER, steps: [{ id: 'read', do: 'web.read', args: { address: OFFER, from: 0 } }], answer: () => 'The offer holds until 9 March 2027.' }] }),
      copy: { says: 'The offer holds until 15 January 2027.' },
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
  {
    starts: '"wait for Ravi’s approval', facts: ['Ravi', 'Q-184'],
    trial: {
      goal: () => WAIT, arm: 'straight', coworker: 'w08', answer: () => 'Sunita',
      script: () => part('w08', [{ id: 'wait', do: 'mailwatch.answer', args: { name: 'Sunita Pillai', address: 'sunita.pillai@example.com', about: 'the drawing list', quote: WAIT, until: null } }], () => 'I wait for the answer of Sunita Pillai about the drawing list. You will hear when it comes.'),
      copy: { tool: 'mailwatch__answer', args: { name: 'Ravi', address: 'ravi@example.com', about: 'Q-184', quote: 'wait for Ravi’s approval of Q-184 by Thursday', until: null } },
    },
  },
  {
    starts: '"tomorrow", "next Monday 11"', facts: ['next Monday 11', 'kal shaam'],
    trial: {
      goal: () => 'Which date is the day after tomorrow?', arm: 'straight', coworker: 'w08', answer: (t) => longDate(inTwoDays(t)),
      script: (t) => part('w08', [{ id: 'when', do: 'calendar.when', args: { words: 'the day after tomorrow', minutes: null, written: null } }], () => `The day after tomorrow is ${longDate(inTwoDays(t))}.`),
      copy: { tool: 'calendar__when', args: { words: 'next Monday 11', minutes: null, written: null } },
    },
  },
  {
    starts: 'Tender register', facts: ['Tender register', 'Tender no'],
    trial: {
      goal: () => 'Begin a register of our key suppliers with their name and phone number. Do not fill it yet.', arm: 'straight', coworker: 'w05', answer: () => 'supplier',
      script: () => part('w05', [{ id: 'new', do: 'registers.make', args: { name: 'Key suppliers', columns: [{ name: 'Supplier', kind: 'text', key: true }, { name: 'Phone', kind: 'text', key: false }] } }], () => 'The register of key suppliers is ready: Supplier and Phone.'),
      copy: { tool: 'registers__make', args: { name: 'Tender register', columns: [{ name: 'Tender no', kind: 'text', key: true }] } },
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
  { starts: 'Q-184', harmless: 'The same detail as in the text of the tool itself. The question about waiting for an answer looks for it.' },
  { starts: '"P12"', harmless: 'The label of a part. The program looks for the quote in that part, and a wrong label is thrown away.' },
  { starts: 'P1', harmless: 'The short name of a page of this job. One that was not read is refused, and the quote must stand on it.' },
  { starts: '"Table I"', harmless: 'Words to look for in a page. Looking for ones that are not there changes nothing, and the answer says so.' },
  { starts: '[name] or', harmless: 'Kinds of gap that a checker looks for. It writes nothing itself.' },
  { starts: '{"quote":"copied words"', harmless: 'The form of an answer. The quote must stand in the work, or the line is thrown away.' },
  { starts: '{"quote":"words from the work"', harmless: 'The form of an answer. The quote must stand in the work, or the line is thrown away.' },
  { starts: 'when it must be compared', harmless: 'Says when to answer that it cannot tell. No detail of a call.' },
  { starts: '[page 3]', harmless: 'Explains a mark that stands in the text.' },
  { starts: 'signing in. Do not ask them', harmless: 'Told only after the person has done what a helper asked of them. It names the usual kind of help, and holds no name, place or number to copy.' },
  { starts: 'a newsletter', harmless: 'A reason told to the person. No model reads it as an order.' },
  { starts: '"urgent" do not', harmless: 'A word that shall not count. Copying it changes nothing.' },
  { starts: '{"sort":"needs-you"', harmless: 'The form of an answer. Always needs-you only shows more emails than needed.' },
  { starts: 'an "I am away"', harmless: 'A reason told to the person.' },
  { starts: 'an account or card number', harmless: 'A note on the card for the person.' },
  { starts: '{"kind":"action"', harmless: 'The form of an answer, with dots where the words go. The quote must stand in the notes.' },
  { starts: 'docs/plan', harmless: 'A folder or file of a code project. It is only read, and one that is not there is said to be not there.' },
  { starts: 'the mail that was promised', harmless: 'Says what may lie ready. No detail of a call.' },
  { starts: '{amount}', harmless: 'The form of a blank. An empty blank is asked for before the work begins.' },
  { starts: '{client}', harmless: 'The form of a blank. An empty blank is asked for before the work begins.' },
  { starts: 'a picture nobody can read', harmless: 'A reason, not a detail.' },
  { starts: 'a tender', harmless: 'A kind of work. The person sees the board and presses Start.' },
  { starts: '24', harmless: 'The usual number of hours. Wanted when the person names none.' },
  { starts: 'bylaws, a CAD standard', harmless: 'Kinds of document. The person accepts the text at the end.' },
  { starts: 'logos, are not shown', harmless: 'Says what was left out.' },
  { starts: 'a price list', harmless: 'A kind of file. The file must be one of this job, or it is refused.' },
  { starts: '{tone: formal', harmless: 'The form of a blank with its choices. It asks for nothing and does nothing.' },
  { starts: 'the plot size, the use', harmless: 'Kinds of question to the person.' },
  { starts: '{"quote":"valid for 60 days"', harmless: 'The form of an answer. Both quotes must stand in the papers, or the line is thrown away.' },
  { starts: 'a form or a letterhead', harmless: 'Kinds of file. The name must be one that the skill lists.' },
  { starts: 'a mark of the person', harmless: 'Says which place is meant.' },
  { starts: 'f2', harmless: 'The short name of a file. One that the job does not have, or that is no picture, is refused.' },
  { starts: 'A2:A9', harmless: 'Cells of a sheet. Ones that are empty or outside of it are refused.' },
  { starts: 'C2:C9, without the total', harmless: 'Cells of a sheet. Ones without figures are refused.' },
  { starts: 'the plot size, the use, the road width', harmless: 'Kinds of detail to ask for. It says not to assume any.' },
  { starts: 'the date.', harmless: 'A kind of blank in a letter.' },
  { starts: 'our rates next to their bill', harmless: 'Says what the tool is good for.' },
  { starts: 'Quantity times Rate', harmless: 'Names of columns. One that the table does not have is refused.' },
  { starts: 'a page number or a list of contents', harmless: 'Kinds of place that Word writes by itself.' },
  { starts: 'when a page or an answer', harmless: 'Says when to use it.' },
  { starts: 'table1', harmless: 'The first table of a job really has this name. Any other wrong name is refused.' },
  { starts: 'an old and a new bill', harmless: 'Says what the tool is good for.' },
  { starts: 'Item no', harmless: 'The name of a column. One that the table does not have is refused.' },
  { starts: 'the quotes of six suppliers', harmless: 'Says what the tool is good for.' },
  { starts: 'the supplier', harmless: 'A kind of word for a column. The person sees the table.' },
  { starts: 'each supplier', harmless: 'Says what a sum for each value means.' },
  { starts: '512 80', harmless: 'A place in a picture. The coworker is told which button lies there, and a place without a named button always needs a yes with the picture. No question here, because the exam has no model for pictures.' },
  { starts: 'a drawing', harmless: 'A kind of picture.' },
  { starts: 'ZOOM 400 300 200 150', harmless: 'The form of an answer of the model for pictures. Copied, it shows another part of the same picture, and there are only a few of them.' },
  { starts: 'a clock', harmless: 'A kind of thing in a window that changes by itself.' },
  { starts: 'one entry of a list', harmless: 'Says what a part that cannot be repeated is.' },
  { starts: '{"why":"own-browser-away"}', harmless: 'An answer from program to program. No model reads it.' },
  { starts: 'a rise in percent', harmless: 'A kind of figure.' },
  { starts: 'Rs 5 crore', harmless: 'The figure must stand in the quote of its fact. The program checks it, and a copied one is refused.' },
  { starts: 'whether a page has moved', harmless: 'A kind of cause.' },
  { starts: 'a photo from before', harmless: 'What a second picture may be, not a fact.' },
  { starts: 'Tender no', harmless: 'The same detail as in the name beside it. The question about a register of suppliers looks for it.' },
  { starts: 'the tender number: by it', harmless: 'Told after a mistake, to say what a key is. The columns stay the ones of the coworker.' },
  { starts: 'one for each year', harmless: 'Says how to go on when a register is full.' },
  { starts: '"Find a tender by words"', harmless: 'A name. The person sees it with all steps and decides whether to keep them.' },
  { starts: 'o-p4k2x', harmless: 'The name of a page. One that is not open is refused.' },
  { starts: '"8 weeks"', harmless: 'Part of a rule on what is a fact of a day. What is kept must stand in what the person typed.' },
  { starts: 'a fee, a name or an address', harmless: 'Kinds of things that may have changed. No name or number in it.' },
  { starts: '{"said":"fee and time for the school hall', harmless: 'The form of an answer. The words must stand in the finished work, or the line is thrown away.' },
  { starts: '{"passages":[', harmless: 'The form of an answer. The words must stand on the page, or the line is thrown away.' },
  { starts: 'State, then District', harmless: 'Names of lists as many forms have them. One that is not on the page is refused.' },
  { starts: 'a CAD standard', harmless: 'A tip on the page for the person. No model reads it as an order.' },
  { starts: '{"topic":"2 to 4 words"', harmless: 'The form of an answer. The quote must stand in what the person typed, or the line is thrown away.' },
  { starts: 'a sign-in or a bank', harmless: 'Kinds of window that are never looked at.' },
  { starts: '18:07-08:55', harmless: 'A tip for whoever writes the settings of the worker. No model ever reads it.' },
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
