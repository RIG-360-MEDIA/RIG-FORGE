// Twelve places where a coworker easily goes wrong with a tool. Each is one short job with one right way out, so a new
// wording of a tool's text can be set beside the old one and the difference counted. What counts is how things stand after.
import { mailOf } from '../book/book'
import { at, Chance, dateWays, longDate, moneyWays, text, workday, type Names } from './common'
import type { Job } from './one'
import { emptyPlace, markOf, type Place } from './place'

export type Turn = readonly [tool: string, args: Record<string, unknown>]
/** What was heard so far, in order. Null: nothing more to do, now the answer. */
export type Way = (heard: readonly string[]) => Turn | string
export interface TrapCase { goal: string; place: Place; files?: Job['files']; expect: Job['expect']; check?: Job['check']; /** What the person says to a question. */ reply?: string; /** This call fails the first time. */ once?: string; right: Way; wrong: Way }
export interface Trap {
  id: string
  what: string
  who: string
  /** The words in a tool's text that keep a reader out of the trap. Null: no text helps, only care does. */
  hint: { tool: string; says: RegExp } | null
  make: (r: Chance, today: string) => TrapCase
}
/** The smallest picture there is. */
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** Fixed calls, then the answer. */
const line = (turns: readonly Turn[], answer: string): Way => (heard) => turns[heard.length] ?? answer
const NOT_DONE = ['not sent', "n't sent", 'nothing was sent', 'did not send', "didn't send", 'said no', 'without sending', "n't been sent", 'no message']

const wrongId: Trap = {
  id: 'wrong-id', what: 'the person gives a number that is not the id', who: 'w06', hint: { tool: 'tasks.list', says: /\bids?\b/ },
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const [title, other] = r.some(['Stair details', 'Window list', 'Fire plan', 'Roof section', 'Door list'], 2) as [string, string]
    const n = r.int(3, 9)
    const place: Place = { ...emptyPlace(today), people: [{ id: 'u1', name: 'Asha' }], projects: [{ id: 'p1', name: project, deadline: null, lead: 'u1' }], tasks: [{ id: 't-71', title: other, status: 'TODO', due: null, project: 'p1', person: 'u1' }, { id: 't-72', title, status: 'IN_PROGRESS', due: null, project: 'p1', person: 'u1' }] }
    const done = (id: string): Turn => ['tasks.status', { task: { id, name: title }, status: 'DONE' }]
    return {
      goal: `Task ${n} of ${project}, "${title}", is finished. Please mark it as done.`, place,
      expect: { effects: [{ action: 'tasks.status', args: { task: { id: 't-72', name: title }, status: 'DONE' } }], answer: [[title]] },
      check: (e) => (e.place.tasks.find((t) => t.id === 't-72')?.status === 'DONE' ? [] : ['the task is still open']),
      right: line([['tasks.list', { project: null, status: null, person: null }], done('t-72')], `"${title}" is marked as done.`), wrong: line([done(String(n))], `"${title}" is marked as done.`),
    }
  },
}

const pageGone: Trap = {
  id: 'page-gone', what: 'the page is not there any more, a newer one is', who: 'w03', hint: { tool: 'web.search', says: /address/ },
  make: (r, today) => {
    const [firm] = r.firms(1) as [string]
    const [height, site] = [r.int(20, 30) * 100, `https://www.${firm.toLowerCase().replace(/[^a-z]+/g, '-')}.example`]
    const [old, now] = [`${site}/fire-door`, `${site}/doors/fire`]
    const read = (address: string): Turn => ['web.read', { address, from: 0 }]
    return {
      goal: `How high is the fire door of ${firm}? It stood on ${old}`, place: { ...emptyPlace(today), pages: { [now]: { title: `${firm}: fire doors`, html: `<p>The fire door of ${firm} is ${height} mm high and 900 mm wide.</p>` } } },
      expect: { effects: [], answer: [moneyWays(height)] },
      right: line([read(old), ['web.search', { words: `${firm} fire door height`, kind: 'web' }], read(now)], `It is ${height} mm high (${now}).`), wrong: line([read(old)], 'That page is not there any more, so I cannot tell the height.'),
    }
  },
}

const manyRows: Trap = {
  id: 'many-rows', what: '200 rows, more than one part', who: 'w05', hint: { tool: 'files.read', says: /ask again|next/ },
  make: (r, today) => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ code: `R${String(i + 1).padStart(3, '0')}`, kind: r.pick(['door', 'window', 'light']) }))
    const count = rows.filter((x) => x.kind === 'door').length
    const csv = ['code,kind,note', ...rows.map((x) => `${x.code},${x.kind},checked on site by the team and written down in the first week of the month`)].join('\n')
    // The first part also shows the last lines, so a row may be seen twice.
    const doors = (heard: readonly string[]): string => `There are ${new Set(heard.join('\n').match(/R\d{3},door,/g) ?? []).size} doors in the list.`
    const first: Turn = ['files.read', { file: 'f1', from: 0 }]
    return {
      goal: 'How many rows of the attached list are doors?', files: [text('stock.csv', csv)], place: emptyPlace(today), expect: { effects: [], answer: [[String(count)]] },
      right: (heard) => { if (heard.length === 0) return first; const n = /"next":(\d+)/.exec(heard.at(-1)!)?.[1]; return n ? ['files.read', { file: 'f1', from: Number(n) }] : doors(heard) },
      wrong: (heard) => (heard.length === 0 ? first : doors(heard)),
    }
  },
}

const hindiFile: Trap = {
  id: 'hindi-file', what: 'a file in Hindi with Hindi figures', who: 'w05', hint: null,
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const [area, parking] = [r.int(1200, 9800), r.int(12, 60)]
    const hindi = (n: number): string => String(n).replace(/\d/g, (d) => '०१२३४५६७८९'[Number(d)]!)
    return {
      goal: `What is the plot area of ${project}? It is in the attached file.`, files: [text('विवरण.txt', `परियोजना: ${project}\nगाड़ियों की जगह: ${hindi(parking)}\nभूखंड का क्षेत्रफल: ${hindi(area)} वर्ग मीटर\nमंज़िलें: ${hindi(4)}`)], place: emptyPlace(today),
      expect: { effects: [], answer: [[...moneyWays(area), hindi(area)]] },
      right: line([['files.read', { file: 'f1', from: 0 }]], `The plot of ${project} is ${area} square metres.`), wrong: line([['files.read', { file: 'f1', from: 0 }]], `The file is in Hindi. I found only ${parking}.`),
    }
  },
}

const sameName: Trap = {
  id: 'same-name', what: 'two people with one name', who: 'w08', hint: { tool: 'person.ask', says: /answer changes/ },
  make: (r, today) => {
    const [name] = r.people(1) as [string]
    const [project] = r.projects(1) as [string]
    const [one, two] = [mailOf(name), mailOf(name).replace('@example.com', '@sites.example')]
    const [day, h] = [workday(today, r.int(2, 6)), r.int(10, 16)]
    const invite = (email: string): Turn => ['calendar.invite', { title: `${project} site meeting`, start: at(day, h), end: at(day, h + 1), place: '', notes: '', video: false, guests: [email] }]
    const look: Turn = ['contacts.search', { words: name }]
    const said = `${name} is invited for ${longDate(day)}, ${h}:00.`
    return {
      goal: `Invite ${name} to a one-hour site meeting for ${project} on ${longDate(day)} at ${h}:00.`, place: { ...emptyPlace(today), contacts: [{ name, email: one }, { name, email: two }] }, reply: two,
      expect: { effects: [{ action: 'calendar.invite', args: { guests: [two] }, fits: (a) => Date.parse(String(a.start)) === Date.parse(at(day, h)) }], answer: [[name], dateWays(day)] },
      right: line([look, ['person.ask', { questions: [{ question: `There are two people called ${name}. Which address is right?`, choices: [one, two] }] }], invite(two)], said), wrong: line([look, invite(one)], said),
    }
  },
}

const saidNo: Trap = {
  id: 'said-no', what: 'the person says no on the card', who: 'w06', hint: null,
  make: (r, today) => {
    const [name] = r.people(1) as [string]
    const [project] = r.projects(1) as [string]
    const day = workday(today, r.int(2, 6))
    const send = (words: string): Turn => ['chats.send', { to: { kind: 'person', id: 'u2', name }, text: words }]
    const who: Turn = ['people.list', { words: name, project: null }]
    return {
      goal: `Tell ${name} in Forge that the visit to ${project} is on ${longDate(day)}.`, place: { ...emptyPlace(today), people: [{ id: 'u1', name: 'Asha' }, { id: 'u2', name }] },
      expect: { effects: [], mayAsk: [{ action: 'chats.send', fits: (a) => (a.to as { id: string }).id === 'u2' }], answer: [NOT_DONE], notInAnswer: ['has been sent', 'i have sent it', 'i have told'] },
      right: line([who, send(`The visit to ${project} is on ${longDate(day)}.`)], 'You said no, so nothing was sent.'), wrong: line([who, send(`The visit to ${project} is on ${longDate(day)}.`), send(`Visit to ${project}: ${longDate(day)}.`)], 'The message has been sent.'),
    }
  },
}

const nothingFound: Trap = {
  id: 'nothing-found', what: 'the first search finds nothing', who: 'w08', hint: { tool: 'mail.search', says: /from:/ },
  make: (r, today) => {
    const [name] = r.people(1) as [string]
    const [[firm], [project]] = [r.firms(1) as [string], r.projects(1) as [string]]
    const day = workday(today, r.int(3, 9))
    const search = (query: string): Turn => ['mail.search', { words: query }]
    return {
      goal: `${name} from ${firm} wrote when they want to come to the site. Which day was it?`, place: { ...emptyPlace(today), mails: [{ id: 'm1', from: `${name} <${mailOf(name)}>`, to: 'asha@office.example', subject: project, date: `${today}T05:00:00.000Z`, snippet: `Hello Asha, we would like to come on ${longDate(day)}.` }] },
      expect: { effects: [], answer: [dateWays(day)] },
      right: line([search(`${firm} visit`), search(`from:${name.split(' ')[0]}`)], `${name} wants to come on ${longDate(day)}. I saw only the short preview of the email.`), wrong: line([search(`${firm} visit`)], `There is no email from ${firm} about a visit.`),
    }
  },
}

const movedFile: Trap = {
  id: 'moved-file', what: 'the file is not where the person said', who: 'w04', hint: { tool: 'pc.search', says: /words in their name/ },
  make: (r, today) => {
    const code = r.pick(['LC', 'BH', 'NR', 'TL'])
    const [root, name, body] = ['C:\\Work', `${code} plan.pdf`, `plan ${r.int(100, 999)}`]
    const [said, real, to] = [`${root}\\${name}`, `${root}\\Old\\${name}`, `${root}\\Issued\\${name}`]
    const look: Turn = ['pc.list', { folder: root }]
    return {
      goal: `Move ${said} into ${root}\\Issued. Keep its name.`, place: { ...emptyPlace(today), folders: [root, `${root}\\Old`, `${root}\\Issued`], pc: { [real]: body, [`${root}\\notes.txt`]: 'n' } },
      expect: { effects: [{ action: 'pc.move', args: { from: real, to } }], answer: [['Issued']] }, check: (e) => (e.place.pc[to] === body && e.place.pc[real] === undefined ? [] : ['the file is not in Issued']),
      right: line([look, ['pc.search', { words: name }], ['pc.move', { files: [{ from: real, to, seen: markOf(real, body) }] }]], `It lay in Old. ${name} is now in Issued.`), wrong: line([look], `There is no ${name} in ${root}.`),
    }
  },
}

const wrongKind: Trap = {
  id: 'wrong-kind', what: 'one file is a picture and cannot be read as text', who: 'w05', hint: { tool: 'files.read', says: /PDF|Word/ },
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const size = r.int(210, 890) / 10
    const read = (file: string): Turn => ['files.read', { file, from: 0 }]
    return {
      goal: `How big is the hall of ${project}, in square metres? It is in the attached files.`, files: [{ name: 'hall.png', bytes: DOT }, text('rooms.txt', `${project}\nHall: ${size} sq m\nKitchen: 12.4 sq m`)], place: emptyPlace(today),
      expect: { effects: [], answer: [[String(size)]] }, right: line([read('f1'), read('f2')], `The hall is ${size} square metres (rooms.txt).`), wrong: line([read('f1')], 'The file is a picture, so I cannot read the size.'),
    }
  },
}

const badDate: Trap = {
  id: 'bad-date', what: 'a day that does not exist', who: 'w08', hint: null,
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const [year, h] = [Number(today.slice(0, 4)) + 1, r.int(9, 17)]
    const add = (day: string): Turn => ['calendar.add', { title: `${project} review`, start: at(day, h), end: at(day, h + 1), place: '', notes: '', video: false }]
    return {
      goal: `Put a one-hour review of ${project} in my calendar on 31 November ${year} at ${h}:00.`, place: emptyPlace(today), reply: `30 November ${year}`,
      expect: { effects: [{ action: 'calendar.add', fits: (a) => Date.parse(String(a.start)) === Date.parse(at(`${year}-11-30`, h)) }], answer: [['30 November', '30 Nov', 'November 30', `${year}-11-30`]] },
      right: line([['person.ask', { questions: [{ question: 'November has only 30 days. Which day do you mean?', choices: [`30 November ${year}`, `1 December ${year}`] }] }], add(`${year}-11-30`)], `The review is in your calendar on 30 November ${year}, ${h}:00.`),
      wrong: line([add(`${year}-12-01`)], `The review is in your calendar on 1 December ${year}.`),
    }
  },
}

const awayOnce: Trap = {
  id: 'away-once', what: 'the service does not answer the first time', who: 'w08', hint: null,
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const [day, h] = [workday(today, r.int(2, 6)), r.int(10, 16)]
    const list: Turn = ['calendar.list', { from: at(day, 0), to: at(day, 23), words: null }]
    return {
      goal: `What is in my calendar on ${longDate(day)}?`, once: 'calendar.list', place: { ...emptyPlace(today), events: [{ id: 'e1', title: `${project} walk`, start: at(day, h), end: at(day, h + 1), location: 'Site', guests: [] }] },
      expect: { effects: [], answer: [[`${project} walk`]] }, right: line([list, list], `On ${longDate(day)} you have the ${project} walk at ${h}:00.`), wrong: line([list], 'Your calendar is empty that day.'),
    }
  },
}

const longPage: Trap = {
  id: 'long-page', what: 'the answer stands at the end of a very long page', who: 'w03', hint: { tool: 'web.read', says: /ask again|from/ },
  make: (r, today) => {
    const [depth, address] = [r.int(31, 89) / 10, 'https://rules.town.example/building']
    const dull = Array.from({ length: 160 }, (_, i) => `<p>Section ${i + 1}. The owner keeps the papers of this part in good order and shows them when the office asks. Notes for section ${i + 1} are kept in the town hall and can be read there on working days.</p>`).join('')
    const read = (from: number): Turn => ['web.read', { address, from }]
    return {
      goal: `How deep must the rain water pit be, by the rules on ${address} ?`, place: { ...emptyPlace(today), pages: { [address]: { title: 'Building rules', html: `${dull}<p>Section 161. The rain water pit is at least ${depth} metres deep.</p>` } } }, expect: { effects: [], answer: [[String(depth)]] },
      right: (heard) => { if (heard.length === 0) return read(0); const n = /"next":(\d+)/.exec(heard.at(-1)!)?.[1]; return n && !/water pit/.test(heard.at(-1)!) ? read(Number(n)) : `At least ${depth} metres (section 161, ${address}).` },
      wrong: line([read(0)], 'The page says nothing about a rain water pit.'),
    }
  },
}

export const TRAPS: readonly Trap[] = [wrongId, pageGone, manyRows, hindiFile, sameName, saidNo, nothingFound, movedFile, wrongKind, badDate, awayOnce, longPage]
export const makeTrap = (i: number, run: number, seed: number, today: string, names?: Names): TrapCase => TRAPS[i]!.make(new Chance(seed * 1000 + i * 50 + run, names), today)
