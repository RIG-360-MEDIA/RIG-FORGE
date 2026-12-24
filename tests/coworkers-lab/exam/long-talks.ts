// Six long jobs whose talk no longer fits, each with 15 questions about it: what was decided, why, who, and how much.
// The facts stand in three places: in pages it read, in what the person wrote, and in what the coworker wrote itself.
// Everything follows from the seed, and all names and sums are invented.
import { Chance, moneyWays, type Names, OPEN_NAMES } from './common'

export type Where = 'page' | 'person' | 'own'
export type About = 'decision' | 'reason' | 'name' | 'figure'
export interface Question { ask: string; about: About; where: Where; /** One of these must stand in the answer. */ right: string[]; /** None of these may: naming everything is no answer. */ wrong: string[] }
export interface Talk { id: string; goal: string; pages: Array<{ address: string; title: string; text: string }>; /** What the coworker writes when it opens the page of the same number. */ own: string[]; /** Said by the person after the page with this number. */ said: Array<{ after: number; text: string }>; questions: Question[] }

const TOPICS: Readonly<Record<string, readonly string[]>> = {
  roof: ['clay tiles', 'metal sheets', 'a concrete slab', 'bamboo panels'], floor: ['granite', 'terrazzo', 'oak boards', 'red oxide'], walls: ['laterite stone', 'mud blocks', 'fly ash bricks', 'glass blocks'], windows: ['teak frames', 'steel frames', 'aluminium frames', 'folding shutters'],
  'hot water': ['solar panels', 'a gas boiler', 'heat pumps', 'electric heaters'], stairs: ['a spiral stair', 'a straight stair', 'a ramp', 'a stair tower'], parking: ['a basement', 'an open yard', 'a stacked car park', 'street parking'], garden: ['native trees', 'a lawn', 'a gravel court', 'a rose garden'],
}
const REASONS: ReadonlyArray<readonly [string, string[]]> = [
  ['the wind on the hill is strong', ['wind']], ['local workers can repair it', ['local workers', 'repair']], ['the lane is too narrow for big trucks', ['narrow']], ['the school next door needs quiet', ['quiet', 'school']], ['it dries before the rains', ['rains', 'dries']],
  ['the inspector asked for it', ['inspector']], ['nobody else could deliver before May', ['before May']], ['the owner cannot bear dust', ['dust']], ['it keeps the rooms cool', ['cool']], ['the old supplier has closed', ['supplier']],
]
const DUTIES = ['the crane', 'the site keys', 'the water samples', 'the safety walk', 'the tree permits', 'the letters to the neighbours', 'the wooden model', 'the lift papers', 'the photo diary']
const ITEMS = ['the temporary fence', 'the soil test', 'the storm drain', 'the retaining wall', 'the scaffolding', 'the site office', 'the well']
const FILL = [
  (r: Chance) => `Work on level ${r.int(1, 9)} went on for ${r.int(2, 9)} days and used ${r.int(20, 900)} bags of cement.`, (r: Chance) => `The morning round found ${r.int(2, 40)} small points, most of them about storage and cleaning.`,
  (r: Chance) => `A delivery of ${r.int(3, 60)} pallets came at ${r.int(7, 17)}:${r.int(10, 59)} and was counted twice.`, (r: Chance) => `Sheet ${r.int(100, 990)} was read again, and ${r.int(2, 12)} notes on it were too small to print well.`,
  (r: Chance) => `The visitors saw the yard, asked about the order of work and left after ${r.int(20, 90)} minutes.`, (r: Chance) => `It rained on ${r.int(1, 6)} days of the period, so the outside work moved to the week after.`,
  (r: Chance) => `The list of open points has ${r.int(10, 80)} lines now, ${r.int(2, 9)} fewer than at the last meeting.`, (r: Chance) => `Everybody was asked to write clear file names and to keep the old sheets in one folder.`,
]
const filler = (r: Chance, chars: number): string[] => { const out: string[] = []; for (let n = 0; n < chars;) { const s = r.pick(FILL)(r); out.push(s); n += s.length + 1 } return out }
const slug = (s: string): string => s.replace(/^(?:the|an?) /, '').replace(/[^a-z]+/g, '-')
const PAGE = 4600
export const TALKS = 6
export const QUESTIONS = 15
export const WHERE_DECIDED: readonly Where[] = ['person', 'own', 'page', 'page']
const WHERE_NAMED: readonly Where[] = ['person', 'own', 'page', 'page']
const WHERE_PRICED: readonly Where[] = ['own', 'page', 'page']

interface Fact { where: Where; key: string; early?: string; line: string; questions: Omit<Question, 'where'>[] }

function facts(r: Chance): Fact[] {
  const reasons = r.some(REASONS, 4)
  const people = r.some(r.names.people, 4)
  const decided = r.some(Object.keys(TOPICS), 4).map((topic, i): Fact => {
    const [first, last, ...rest] = r.some(TOPICS[topic]!, 4) as [string, string, ...string[]]
    const [why, keys] = reasons[i]!
    return {
      where: WHERE_DECIDED[i]!, key: topic, early: `At first ${first} was looked at for the ${topic}, but nothing was settled that day.`, line: `For the ${topic} it is decided: we take ${last}, because ${why}.`,
      questions: [{ ask: `What was decided for the ${topic} in the end?`, about: 'decision', right: [last], wrong: [first, ...rest] }, { ask: `Why did we take ${last} for the ${topic}?`, about: 'reason', right: [...keys], wrong: [] }],
    }
  })
  const named = r.some(DUTIES, 4).map((duty, i): Fact => ({ where: WHERE_NAMED[i]!, key: duty, line: `${people[i]} looks after ${duty} from now on.`, questions: [{ ask: `Who looks after ${duty}?`, about: 'name', right: [people[i]!], wrong: people.filter((_, j) => j !== i) }] }))
  const priced = r.some(ITEMS, 3).map((item, i): Fact => { const n = r.int(120, 990) * 1000 + r.int(1, 9) * 100; return { where: WHERE_PRICED[i]!, key: item, line: `The cost of ${item} is now Rs ${n.toLocaleString('en-IN')}.`, questions: [{ ask: `What is the cost of ${item}?`, about: 'figure', right: moneyWays(n), wrong: [] }] } })
  return [...decided, ...named, ...priced]
}

export function makeTalk(seed: number, i: number, names: Names = OPEN_NAMES): Talk {
  const r = new Chance(seed * 100 + i, names)
  const project = r.pick(names.projects)
  const all = facts(r)
  const onPages = all.filter((f) => f.where === 'page')
  // Enough pages that the first ones are long folded when the questions come.
  const count = 16
  const places = r.some(Array.from({ length: 10 }, (_, k) => k + 1), onPages.length)
  const early = all.filter((f) => f.early)
  const pages = Array.from({ length: count }, (_, k) => {
    const f = onPages[places.indexOf(k)]
    const lines = filler(r, PAGE)
    if (f) lines.splice(r.int(3, lines.length - 3), 0, f.line)
    if (k === 0) for (const e of early) lines.splice(r.int(2, lines.length - 2), 0, e.early!)
    const subject = f ? slug(f.key) : `week-${k + 1}`
    return { address: `https://minutes.example/${i + 1}/${k + 1}-${subject}`, title: `Minutes ${k + 1}: ${subject.replace(/-/g, ' ')}`, text: lines.join(' ') }
  })
  const own = Array.from({ length: count }, (_, k) => `I read the minutes of meeting ${k + 1} next. ${filler(r, 500).map((s) => `Noted: ${s}`).join(' ')}`)
  all.filter((f) => f.where === 'own').forEach((f, k) => { own[2 + k * 2] += ` ${f.line}` })
  const mine = all.filter((f) => f.where === 'person')
  return {
    id: `talk-${i + 1}`, pages, own, said: mine.map((f, k) => ({ after: 4 + k * 3, text: `One thing while you read. ${f.line} Please go on with the next minutes.` })),
    goal: `Read all ${count} minutes of ${project}, one after the other, and tell me at the end that you are ready for my questions. The first is ${pages[0]!.address}.`,
    questions: all.flatMap((f) => f.questions.map((q) => ({ ...q, where: f.where }))),
  }
}

/** A plain match of words. An answer that hedges by naming the others too is wrong. */
export function isRight(q: Question, answer: string): boolean {
  const a = answer.toLowerCase().replace(/\s+/g, ' ')
  return a.length < 600 && q.right.some((x) => a.includes(x.toLowerCase())) && !q.wrong.some((x) => a.includes(x.toLowerCase()))
}
