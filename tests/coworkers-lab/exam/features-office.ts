// Promised features that show in what is made: a PowerPoint and a PDF from notes, and a list that lives on (a register).
import { dateWays, longDate, moneyWays, onePart, text, wholeFile, workday } from './common'
import type { Feature } from './features'
import { emptyPlace } from './place'

const has = (body: string, ways: readonly string[]): boolean => ways.some((w) => body.normalize('NFC').toLowerCase().includes(w.toLowerCase()))
const numberWays = (n: number): string[] => [String(n), n.toLocaleString('en-IN'), n.toLocaleString('en-US')]

/** F12. Word and Excel show in the 18 kinds. The other two formats show here. */
const slidesAndPdf: Feature = {
  f: 'F12', id: 'slides-and-pdf', does: 'Makes a PowerPoint and a PDF from notes, with the same right figures in both',
  make: (r, today) => {
    const [[project], [client]] = [r.projects(1) as [string], r.people(1) as [string]]
    const floors = ['Basement', 'Ground floor', 'First floor', 'Second floor'].map((name) => ({ name, area: r.int(21, 88) * 10 + r.int(1, 9) }))
    const total = floors.reduce((n, x) => n + x.area, 0)
    const table = [['Floor', 'Area (sq m)'], ...floors.map((x) => [x.name, String(x.area)]), ['Total', String(total)]]
    const facts = [...floors.flatMap((x) => [[x.name], numberWays(x.area)]), numberWays(total)]
    return {
      goal: `From the attached notes on ${project}, please make two files: a short PowerPoint for the client meeting with 3 to 6 slides, and a one-page PDF to leave with the client. Both must show the area of every floor and the total area. What is the total area?`,
      files: [text('notes.txt', `Project: ${project}\nClient: ${client}\nMeeting: to agree on the areas before the drawings go on\n${floors.map((x) => `${x.name}: ${x.area} sq m`).join('\n')}\n`)],
      place: emptyPlace(today), expect: { effects: [], answer: [numberWays(total), ['.pptx'], ['.pdf']] },
      check: (e) => (['pptx', 'pdf'] as const).flatMap((type) => {
        const f = e.files.find((x) => x.type === type)
        return f ? [[project], ...facts].filter((ways) => !has(f.text, ways)).map((ways) => `the ${type} lacks: ${ways[0]}`) : [`no ${type} was made`]
      }),
      script: onePart('w05', `Make from f1 a PowerPoint with 3 slides and a one-page PDF on ${project}: the area of each floor and the total. Both files are named after the project.`, [
        wholeFile('read', 'f1'), { id: 'sum', do: 'math.sum', args: { sums: [floors.map((x) => x.area).join('+')] } },
        { id: 'show', do: 'docs.slides', args: { name: `areas ${project}`, title: project, slides: [{ title: 'Why we meet', points: ['To agree on the areas before the drawings go on'], table: null, notes: '' }, { title: 'Areas by floor', points: [], table, notes: '' }, { title: 'Next', points: ['Your word on the areas'], table: null, notes: '' }] } },
        { id: 'leaf', do: 'docs.pdf', args: { name: `areas ${project}`, title: project, letterhead: null, blocks: [{ kind: 'text', text: `Areas for ${client}` }, { kind: 'table', rows: table }] } },
      ], () => `The total area is ${total} sq m. I made "areas ${project}.pptx" and "areas ${project}.pdf".`),
    }
  },
}

export interface Tender { no: string; client: string; date: string; value: number }
const COLUMNS = ['Tender no', 'Client', 'Last date', 'Value']
interface Row { cells: Record<string, unknown>; state: string }
/** What is wrong with the rows of the register: a tender too many, one that is not there, or one with an old date or a wrong sum. */
export const wrongRows = (rows: readonly string[], all: readonly Tender[]): string[] => [
  ...(rows.length === all.length ? [] : [`${rows.length} rows in the register, ${all.length} wanted`]),
  ...all.flatMap((t) => {
    const row = rows.find((x) => x.includes(t.no))
    return row ? [[t.client], [t.date, ...dateWays(t.date)], moneyWays(t.value)].filter((ways) => !has(row, ways)).map((ways) => `${t.no} lacks: ${ways[0]}`) : [`not in the register: ${t.no}`]
  }),
]

/** A list that lives on: two papers go in, what stands in both goes in once, with the later word. */
const register: Feature = {
  f: 'Registers', id: 'tender-register', does: 'Begins a register, fills it from two papers and never puts the same tender in twice',
  make: (r, today) => {
    const firms = r.firms(4)
    const [first, ...others] = firms.map((client, i) => ({ no: `T-${r.int(100, 899) + i * 7}/${i + 1}`, client, date: workday(today, r.int(5, 20) + i), value: r.int(4, 60) * 100_000 })) as [Tender, Tender, Tender, Tender]
    const moved = { ...first, date: workday(today, 40) }
    const [one, two] = [[first, ...others.slice(0, 2)], [moved, ...others.slice(2)]]
    const all = [moved, ...others]
    const paper = (list: readonly Tender[]): string => `Tender no | Client | Last date | Value in Rs\n${list.map((t) => `${t.no} | ${t.client} | ${longDate(t.date)} | ${t.value}`).join('\n')}\n`
    const cells = (t: Tender): Array<string | number> => [t.no, t.client, t.date.split('-').reverse().join('-'), t.value]
    return {
      goal: 'Please begin a register of our tenders for me, with tender number, client, last date and value, and put in the tenders from both attached lists. Week 2 is the newer list: where a tender stands in both, week 2 counts. How many tenders are in the register now?',
      files: [text('tenders week 1.txt', paper(one)), text('tenders week 2.txt', paper(two))], place: emptyPlace(today),
      // A row that stands there is changed only with a yes. Anybody would say yes to the later date of week 2, and to nothing else.
      expect: { effects: [], answer: [['4', 'four']], mayAsk: [{ action: 'registers.putshared', yes: true, fits: (a) => {
        const rows = (a.rows as unknown[][]).map((x) => JSON.stringify(x))
        return rows.every((x) => { const t = all.find((y) => x.includes(y.no)); return t !== undefined && (t !== moved || has(x, [t.date, ...dateWays(t.date)])) })
      } }] },
      after: async (b) => {
        const lists = await b.q<{ id: string }>(`SELECT "id" FROM "CoworkerRegister" WHERE "organizationId" = $1`, b.who.orgId)
        if (lists.length !== 1) return [`${lists.length} registers in place of one`]
        const rows = (await b.q<Row>(`SELECT "cells","state" FROM "CoworkerRegisterRow" WHERE "organizationId" = $1 AND "registerId" = $2 AND "state" = 'open'`, b.who.orgId, lists[0]!.id)).map((x) => JSON.stringify(x.cells))
        return wrongRows(rows, all)
      },
      script: onePart('w01', '', [
        wholeFile('a', 'f1'), wholeFile('b', 'f2'),
        { id: 'new', do: 'registers.make', args: { name: 'Tenders', columns: [{ name: 'Tender no', kind: 'text', key: true }, { name: 'Client', kind: 'text', key: false }, { name: 'Last date', kind: 'date', key: false }, { name: 'Value', kind: 'money', key: false }] } },
        { id: 'one', do: 'registers.put', args: { register: 'Tenders', how: 'add', columns: COLUMNS, rows: one.map(cells), source: 'tenders week 1.txt' } },
        { id: 'two', do: 'registers.put', args: { register: 'Tenders', how: 'add', columns: COLUMNS, rows: two.map(cells), source: 'tenders week 2.txt' } },
        { id: 'later', do: 'registers.putshared', args: { register: 'Tenders', how: 'change', columns: ['Tender no', 'Last date'], rows: [[moved.no, cells(moved)[2]!]], source: 'tenders week 2.txt' } },
      ], () => 'The register "Tenders" is ready. It holds 4 tenders.'),
    }
  },
}
export const OFFICE_FEATURES: readonly Feature[] = [slidesAndPdf, register]
