/**
 * The engine: asks the model what to do next and passes every action to the gate. It has no other way to act:
 * no database, files, network, keys or approvals. It is built to be run again from the start: each step has a
 * fixed id, and the doors give the stored answer for a step that already happened. So after a crash, a restart
 * or a day's wait for a yes, it arrives at the same point without doing or paying for anything twice. For that
 * to hold, nothing here may depend on the time, chance or anything outside its input and those stored answers.
 */
import { untrueIn } from './claim-look'
import { peopleIn, type Ran, reached } from './claims'
import { nowhereLine, ReadFigures, unsourced, type Unsourced } from './figures'
import { asksAll, Coverage, saysAll, typedAddresses, type Thing } from './coverage'
import { differLine, differNote, toldBy, unsaid, type Told } from './differ'
import { MANY, MANY_FROM, MANY_TOOL, type ManyGot, manyResult, MOST_CALLS, readManyAsk, shareOf, onlyFields } from './many'
import { type Lack, meantTool, nearest, notYours } from './nearby'
import { fadedLines, FOLD_RULES, factsIn, foldAgain, foldFaults, foldQuestion, foldOutput, foldedLine, goodFold, mustFold, putAway, roomFor, skillsIn, split, strangeFigures, talkSize, tokensOf, middle, type Line, type Room, missingHeadings } from './fold'
import type { GateAnswer } from './gate'
import { onlyGoOn } from './go-on'
import type { DoorAnswer, ModelAsk, ModelMessage, ModelReply } from './model-door'
import type { Think } from './model-settings'
import { namesForPeople } from './own-names'
import { impossibleSteps, openSteps, planAfter, planNote, proofIn, type Plan } from './plan'
import { beforeRepeats, likelyName, parseArgs, shapeArgs, shortSchema, tidyReply } from './repair'
import { ASK_FROM, LIMIT_RULES, limitsIn, quotedLimits, tidy, withMore } from './limits'
import { wrongScript } from './script'
import { holdsCutNote } from './short-details'
import { type Kind, kindOf, kindOfEnd, type Line as NeedsLine, neededFor, readNeeds, toThePerson, WAY_OUT } from './step-needs'
import { OPEN_TOOL, ToolShelf, type Shelf } from './tool-shelf'
import type { Risk } from './tools'
import { ProgressWatch, readsText, type Stuck } from './watch'
import { askedValue, keptValue, notGiven, wrongKinds } from './asked-values'
import { COUNT, countFaults, countLine, countNote, MOST_COUNTS } from './counted'
import { freshNote, worthALook, type Fault } from './fresh-look'
import { gapNote, saysNotFound, type GapFound, type GapOpen } from './gap-note'
import { lawLine, lawName, lawsNotLooked } from './law'
import { asData, askedNote, awayLine, CALL_CUT, CALL_IN_CIRCLES, CLOSED_PAGE, closingCheck, DEFAULT_ROOM, describe, DO_AS_WRITTEN, FINDING_FIRST, FINISH, FINISH_TOOL, finishTool, FROM_LEAD, GO_ON_LONGER, helperAsks, HOME, HOUSE_RULES, HOW_TO_WORK, IN_CIRCLES, isClosing, isPromise, isRecord, notYoursWords, ONE_FOR_ALL, ONLY_PERSON_OPENS, lastWordsAsk, MISSING_ASK, missingNote, newTools, NOT_SHOWN, REWORD, ownLastWords, personsWords, READ_LONG, readable, REASONS, shownFor, shownParts, sortedJson, stamp, stepsNote, stillWorking, toModelName, unprovedLine, worthTelling, youAnswered, shorterTool } from './words'

/** From so many looks on, what was found is worth more than a few lines when it has to stop. */
const MUCH_READ = 12

export interface EngineTool {
  /** `tool.action` as the gate knows it. */
  gateName: string
  description: string
  parameters: Record<string, unknown>
  /** Missing counts as the strictest: asked one at a time, its details never touched. */
  risk?: Risk
  sideBySide?: boolean
  /** What people call the tool it belongs to. */
  title?: string
}
/** `more`: what Forge adds to a message, such as its files. `from`: the coworker that gave the work, writing again. `drops`: limits the person takes back. */
export interface Said { text: string; /** What the coworker had said when it stopped here, before they wrote. */ mine?: string; more?: string; files?: readonly Thing[]; /** Forge found out later what became of a step. */ news?: { step: string | null; state: 'done' | 'failed' | 'unsure'; /** The person took it back. */ undone?: boolean; /** They put it back again after that. */ again?: boolean; aside?: boolean; /** The person said no to its card. */ no?: boolean }; at?: Date; from?: 'coworker'; drops?: readonly string[] }

/** How a coworker was set up from this place of its talk on: a tool was connected, or Forge was updated, while the job was there. */
export interface LaterSetup { from: number; instructions: string; tools: readonly EngineTool[]; shelf?: Shelf; lacks?: Readonly<Record<string, Lack>> }

export interface EngineInput {
  instructions: string
  later?: readonly LaterSetup[]
  /** What the person asked, or the brief of the coworker that asked for help. */
  goal: string
  /** Whom the job is for, as the coworker was told it. */
  personName?: string
  /** What Forge adds to it: ways of working, what is remembered, the files. */
  more?: string
  /** The firm's own rules, fixed when the job began. Repeated after each result. */
  firmRules?: string
  /** Files the person gave with it. */
  files?: readonly Thing[]
  /** Who wrote the goal. A helper's task comes from another coworker, and never has the weight of the person's own words. */
  from?: 'person' | 'coworker'
  /** For a helper: what the person wrote and the limits they set, copied by the program. */
  brought?: Brought | null
  /** When the person asked. "Tomorrow" is counted from here. */
  askedAt?: Date
  tools: readonly EngineTool[]
  shelf?: Shelf
  /** What Forge can do and this coworker cannot, each with the coworker it may ask for it ("w10 (Desktop)"), or nothing. */
  lacks?: Readonly<Record<string, Lack>>
  /** What the job's model can read at once. Fixed for the whole job. */
  contextTokens?: number
  maxTurns?: number
  /** The person wants to see the plan first. */
  planFirst?: boolean
  /** Values the asking coworker wants back one by one, each with its kind (see asked-values.ts). */
  give?: readonly string[]
  /** Finished work gets one look by a fresh reader before the person sees it. */
  review?: boolean
  /** What it calls "not found" is asked of the pages once more. For helpers too: what they miss, the one they help writes into the file. */
  gaps?: boolean
  /** The head is asked back once before it gives a whole question to one coworker. */
  aloneFirst?: boolean
}

export interface Brought { said: string[]; limits: string[]; files?: Thing[]; /** Points the program counts in the files before this helper is finished (right-when.ts). */ checks?: readonly unknown[] }

export interface EngineDoors {
  askModel: (requestKey: string, ask: ModelAsk) => Promise<DoorAnswer>
  /** With `onlyAsk` the gate may put the question to the person, but starts nothing (`not-asked`). */
  act: (requestKey: string, tool: string, action: string, args: unknown, onlyAsk?: boolean) => Promise<GateAnswer>
  /** What the person wrote, to be read at this place of the talk. The same place always gives the same messages. */
  hear?: (place: number, answer: string | null) => Promise<readonly Said[]>
  /** Did the job go on from this place in an earlier run? Then it must not end before it now, or what the person wrote later is lost. */
  wentOn?: (place: number) => Promise<boolean>
  /** The steps of this turn that the gate has already dealt with. Asked when the person's words stand in the middle of a turn. */
  begun?: (turn: number) => Promise<readonly string[]>
  /** Limits the person set, to be kept with the job: for its helpers, for the person to see, and for later checks. */
  keepLimits?: (limits: readonly string[]) => Promise<void>
  /** Whose results are read at this place, and who is still at work. `goOn`: the person wrote, so do not wait for the others. */
  helpers?: (place: number, asked: ReadonlyArray<{ step: string; jobId: string }>) => Promise<{ ready: readonly string[]; open: readonly string[]; goOn: boolean }>
  /** What these helpers asked back in this turn, always in the same order. */
  questions?: (turn: number, place: number, asked: ReadonlyArray<{ step: string; jobId: string }>) => Promise<ReadonlyArray<{ id: string; coworker: string; question: string; guess: string }>>
  /** Something for the person to read while the job goes on. */
  tell?: (place: number, text: string) => Promise<void>
  /** The talk does not fit into the model that was changed to at this question: the job stays with the one before. */
  stay?: (requestKey: string) => Promise<void>
}

export type EngineResult =
  | { state: 'done'; answer: string; place: number; values?: Record<string, string>; /** Something that was asked is not done. */ left?: true; /** Which step shows which line of "finished when". */ shownBy?: Array<{ what: string; step: string }> }
  | { state: 'waiting'; actionIds: string[]; /** For the coworker that leads, not for the person. */ lead?: true; /** Only cards that were set aside are left; the rest is done. */ beside?: true; /** How a helper ends when only reading still waits for a yes: the runner closes those cards. */ instead?: EngineResult }
  | { state: 'waiting-helper'; jobIds: string[] }
  | { state: 'later'; why: 'model-away' }
  | { state: 'stopped'; why: Stuck | 'too-many-turns' | 'empty-answers' | 'job-out-of-steps' | 'stuck' | 'not-mine'; answer: string; place: number }
  | { state: 'blocked'; why: string; message: string }
type StopWhy = (EngineResult & { state: 'stopped' })['why']

/** Both give the id of a helper's job, whose result is then waited for. */
const sizes = new WeakMap<EngineTool, number>()
const sizeOfTool = (t: EngineTool): number => { const n = sizes.get(t) ?? tokensOf(JSON.stringify([toModelName(t.gateName), t.description, t.parameters])); sizes.set(t, n); return n }
const HELP_TOOLS = ['team.ask', 'team.again']
const ANSWER = { tool: 'team', action: 'answer' }
export const COLLECT = { tool: 'team', action: 'collect' }
export const REVIEW = { tool: 'review', action: 'look' }
export const GAPS = { tool: 'review', action: 'gaps' }
export const MORE = { tool: 'team', action: 'more' }
/** After these the model must first read the answer. */
const isQuestion = (gateName: string | undefined): boolean => gateName === 'team.question' || (gateName?.startsWith('person.') ?? false)
const NOT_KNOWN = /^\W*(?:sorry\W+)?(?:i|we)\s+(?:do\s+not|don.?t|cannot|can.?t)\s+(?:know|say|tell)/i

const MAX_TURNS = 60
const MAX_ANSWER = 8000
const EMPTY_LIMIT = 2
/** Text this long beside a call is a finding, not a remark: the person should not have to wait for it until the end. */
const LONG_WORDS = 500
/** Rounds of nothing but reading before it is asked to write down what it knows. */
const READ_ROUNDS = 8
/** How often a stretch that still brings something new may go on, and for how many rounds. */
const LONGER = { times: 2, rounds: 30 }
/** What the tools in sight may take of what the model can read. More, and the talk itself is shortened all the time. */
const TOOLS_SHARE = 0.2
/** A helper that is still finding things draws more steps when so few are left, this often. Enough of them to come to an end when it gets none. */
const FEW_LEFT = 8
const MOST_DRAWS = 2
const MAKES_FILE = /^(?:docs|files|tables|pdf)\./
/** Steps kept for what it makes of many things it read in one call. */
const FOR_THE_END = 3
const MAX_CHECKS = 2
const SMALL_JOB = 6
const MAX_PIECES = 4
const SIDE_BY_SIDE = 4
/** Longer plans are where small models lose the thread. */
const LONG_PLAN = 7
/** Less than this for the talk itself, and no work is possible. */
const LEAST_ROOM = 2_500
/** Of the room, for all results of one turn together. */
const TURN_SHARE = 0.3
/** However many results there are, this many characters of each are shown. */
const LEAST_PART = 600
/** A result longer than this that already stands in the talk is not written there a second time. */
const SAME_FROM = 400
const noStep = (text: string): string => text.replace(/\(step \w+\)/, '')
/** Tools for the coworker's own work. Doing them for many things at once makes no sense. */
const OWN_READS = /^(?:results|plan|person|team|skills|memory|job)\./
const NOT_FOUND = /no-such-|not-found|not there|name-does-not-match/
/** The time is told again when this much has passed since it was last told. */
const TELL_TIME_AFTER_MS = 60 * 60_000

/** Opens a group of tools that is put away. It only changes what is shown, so it never goes to the gate. */
const OPEN = toModelName(OPEN_TOOL)

/** Two places in every turn where the person is heard: before the model is asked, and before its next actions run. */
const before = (turn: number): number => turn * 2
const between = (turn: number): number => turn * 2 + 1

interface Step extends Ran { step: string; about: string; why: string | null }
interface StepOut { line: Line; /** For the record of the job. */ did?: Step; helper?: string; waiting?: string[]; end?: EngineResult; /** What was done before the job had to end. */ kept?: StepOut; note?: () => string | null; at?: string; /** The same with less of the result shown. */ shorter?: (shown: number) => StepOut }
type Call = ModelReply['toolCalls'][number]

/** The model is away while something was asked in passing. The job waits and does the same again. */
class ModelAway extends Error {}

export const runEngine = (input: EngineInput, doors: EngineDoors): Promise<EngineResult> => new Run(input, doors).go().catch((e: unknown): EngineResult => { if (e instanceof ModelAway) return { state: 'later', why: 'model-away' }; throw e })

class Run {
  private byName!: ReadonlyMap<string, EngineTool>
  private shelf!: ToolShelf<EngineTool>
  private lacks!: Readonly<Record<string, Lack>>
  private opener!: ReturnType<ToolShelf<EngineTool>['opener']>
  private readonly finish: ReturnType<typeof finishTool>
  /** Once the plan says when the job is finished. */
  private readonly finishWithProof: ReturnType<typeof finishTool>
  /** Every name it may call, also of tools that are put away: a stored answer must be read the same way each time. */
  private names!: string[]
  private head: Line[]
  /** Changes only when the person changes the model, at a question that is kept with the job. */
  private most: number
  /** How far the model's own count is from our guess. Learned from its answers, which are stored, so a second run learns the same. */
  private scale = 1
  private answerRoom: number
  private canRead!: boolean
  private readonly shown: number
  /** Everything the model was ever given: a typed call that stands in it is a quote and never runs. */
  private readonly given: string[]
  private lines: Line[] = []
  private watch = new ProgressWatch()
  private steps: Step[] = []
  private plan: Plan | null = null
  private empty = 0
  /** The count of what was left unread, as told to the model. Told once: it may be right to leave it so. */
  private toldUnread: string | null = null
  private checks = 0
  private left: number
  /** Rounds in this stretch, counted from the person's last words. */
  private rounds: number
  private longer = 0
  /** How many more steps the job as a whole had after its last one. */
  private jobLeft: number | null = null
  /** Where the steps after the person's last words begin. */
  private since = 0
  /** What was done in this turn before the call at hand. */
  private now: Step[] = []
  /** Set while a turn is gone through again in which the job had stopped: only these steps of it were ever begun. */
  private only: ReadonlySet<string> | null = null
  /** Rounds in a row that only read. */
  private reads = 0
  /** Until where the person knows what was found. */
  private toldTo = 0
  private toldFinding = false
  private toldScript = false
  private toldAnswer = false
  /** The page it looked at last stays shut until the person signs in there, and they were not asked since. */
  private closedPage = false
  private toldClosed = false
  /** Sent back once, word for word. After that the one who asked is told which value is not in its form. */
  private toldMisfit = false
  private pieces: string[] = []
  /** The newest text meant for the person, in case the model only says "finished" after the check. */
  private answer = ''
  /** What it said was not done, beside that text, and how much it had done by then. */
  private lacked = { words: '', did: 0 }
  private kept: { facts: string[]; said: string[]; skills: string[]; /** Figures an account made up. */ strange: string[] } = { facts: [], said: [], skills: [], strange: [] }
  private told: number
  /** What was asked, in the asker's own words, newest last. */
  private asked: string[]
  /** The person's last words that asked for work, not "go on" or "thanks". */
  private wish: string
  /** The person's limits, word for word. */
  private limits: string[]
  private readonly cover = new Coverage()
  /** All that was given or read, for its figures. What the model wrote itself is never in it. */
  private readonly read = new ReadFigures()
  private toldNowhere = false
  private toldLaw = false
  /** What it searched for or asked of pages, whole: did it look whether a law still holds? */
  private askedWeb: string[] = []
  /** Helpers whose results are not read yet. More than those of this turn only when the person wrote in between. */
  private pending: string[] = []
  /** What each helper was asked, for the model to read. */
  private readonly helpers = new Map<string, { coworker: string; task: string; part: string }>()
  /** What the helpers looked at, from the record, each with the name of the one who did. */
  private helpersLooked = new Map<string, string[]>()
  private assumed: string[] = []
  /** The values each helper gave back one by one, to see where they differ. */
  private readonly gave = new Map<string, Told[]>()
  private toldDiffer: string | null = null
  /** Finished work is looked at once by a reader that did not make it. */
  private reviewed = false
  private askedGaps = false
  private counts = 0
  private readonly proof = new Map<number, string>()
  private toldUnproved = false
  /** The person wrote while helpers were at work and has no answer yet: it does not go back to waiting before it has spoken. */
  private owes = false
  private toldBusy = ''
  /** How hard to think next: deep at the start, after the person wrote and at the last look, less when an answer was cut off. */
  private think: Think = 'deep'
  /** Stuck: the next answer may come from the stronger model. Decided here, because a weak model misjudges when it needs one. */
  private strong = false
  private unfit = 0
  /** Many things came into reach: from now on one step can be done for all of them at once. */
  private many = false
  /** The next free step number of this turn, for the items of such a step. */
  private free = 0

  constructor(private readonly input: EngineInput, private readonly doors: EngineDoors) {
    this.finish = finishTool(input.give ?? [], input.from === 'coworker')
    this.finishWithProof = finishTool(input.give ?? [], input.from === 'coworker', true)
    this.useTools(input)
    this.rounds = this.left = input.maxTurns ?? MAX_TURNS
    this.told = input.askedAt?.getTime() ?? 0
    const helper = input.from === 'coworker'
    const goal = `${helper ? 'This task comes from the coworker who leads this job, not from the person.\n\n' : ''}${input.goal}${input.more ?? ''}${input.askedAt ? `\n\n(Written on ${stamp(input.askedAt)}. ${HOME}.)` : ''}`
    this.asked = [input.goal]
    this.wish = input.goal
    this.limits = [...(input.brought?.limits ?? [])]
    this.cover.give([...(input.files ?? []), ...(input.brought?.files ?? []), ...pagesIn(input.goal)])
    this.head = [
      this.rules(input),
      { m: { role: 'user', text: goal } },
      ...(input.brought?.said.length ? [{ m: { role: 'user' as const, text: personsWords(input.brought.said) } }] : []),
    ]
    const context = input.contextTokens ?? DEFAULT_ROOM
    this.answerRoom = Math.min(MAX_ANSWER, Math.floor(context / 5))
    this.shown = shownFor(context)
    this.most = roomFor(context, this.answerRoom)
    this.given = this.head.map((l) => l.m.text)
    this.head.forEach((l) => this.read.add(l.m.text))
    this.offerMany()
  }

  private rules = (s: Pick<EngineInput, 'instructions' | 'tools'>): Line => ({ m: { role: 'system', text: [HOUSE_RULES, ...(s.tools.length > 0 ? [HOW_TO_WORK] : []), s.instructions].join('\n\n') } })

  private useTools({ tools, shelf, lacks }: Pick<EngineInput, 'tools' | 'shelf' | 'lacks'>): void {
    const was = this.shelf as ToolShelf<EngineTool> | undefined
    this.byName = new Map(tools.map((t) => [toModelName(t.gateName), t]))
    this.shelf = new ToolShelf(tools, shelf, { most: Math.floor((this.input.contextTokens ?? DEFAULT_ROOM) * TOOLS_SHARE), sizeOf: sizeOfTool, shorter: shorterTool })
    this.lacks = lacks ?? {}
    if (was) this.shelf.carryOn(was)
    this.opener = this.shelf.opener(toModelName)
    this.names = tools.length > 0 ? [...this.byName.keys(), this.finish.name, OPEN, MANY_TOOL] : []
    this.canRead = this.byName.has('results__read')
  }

  /** Changes only between two turns, at a place that is kept with the job, so a second run changes at the same one. */
  private setUp(place: number): void {
    for (const s of (this.input.later ?? []).filter((l) => l.from <= place && l.from > this.setUpTo)) {
      const [had, has] = [[...this.byName.keys()], s.tools.map((t) => toModelName(t.gateName))]
      this.useTools(s)
      const rules = this.rules(s)
      this.head = [rules, ...this.head.slice(1)]
      this.given.push(rules.m.text)
      const [came, gone] = [has.filter((n) => !had.includes(n)), had.filter((n) => !has.includes(n))]
      if (came.length + gone.length > 0) this.forge(newTools(came.slice(0, 20), gone.slice(0, 20)))
    }
    this.setUpTo = Math.max(this.setUpTo, place)
  }
  private setUpTo = 0

  /** What the model sees now. New ones come at the end. */
  private get tools(): Array<{ name: string; description: string; parameters: Record<string, unknown> }> {
    if (this.byName.size === 0) return []
    const own = this.shelf.shown.map((t) => ({ name: toModelName(t.gateName), description: t.description, parameters: t.parameters }))
    return [this.plan?.finishedWhen ? this.finishWithProof : this.finish, ...(this.opener ? [this.opener] : []), ...own, ...(this.many ? [MANY] : [])]
  }
  private get fixed(): number { return talkSize(this.head) + tokensOf(JSON.stringify(this.tools)) }

  /**
   * Every question goes through here. When the person changed the model, the first question without an answer is where the new
   * one begins: the talk is first made short enough for it, by the one before where that is still allowed.
   */
  private async askDoor(key: string, make: () => ModelAsk): Promise<DoorAnswer> {
    let k = key
    for (let said = await this.doors.askModel(k, make()); ; said = await this.doors.askModel(k, make())) {
      if (said.ok || said.why !== 'model-changed') return said
      await this.moveTo(k, said.room ?? DEFAULT_ROOM)
      k = `${k}m`
    }
  }
  private async moveTo(key: string, context: number): Promise<void> {
    const had = { most: this.most, answerRoom: this.answerRoom, scale: this.scale }
    const shelfHad = this.shelf.roomFor
    this.fitTools(Math.floor(context * TOOLS_SHARE))
    this.scale = 1
    this.answerRoom = Math.min(MAX_ANSWER, Math.floor(context / 5))
    this.most = roomFor(context, this.answerRoom)
    if (this.most < had.most && this.room.most - this.fixed >= LEAST_ROOM) await this.makeRoom(`${key}f`, talkSize(this.lines) + this.room.fixed > this.room.most * 0.8, true)
    if (this.room.most - this.fixed >= LEAST_ROOM && talkSize(this.lines) + this.room.fixed <= this.room.most) {
      // What one model thought is of no use to another.
      this.lines = this.lines.map((l) => (l.m.role === 'assistant' && l.m.thought ? { ...l, m: { ...l.m, thought: undefined } } : l))
      return
    }
    Object.assign(this, had)
    if (shelfHad !== null) this.fitTools(shelfHad)
    await this.doors.stay?.(key)
  }
  private fitTools(most: number): void { this.shelf.setRoom(most); this.opener = this.shelf.opener(toModelName) }

  private get room(): Room { return { most: Math.floor(this.most / this.scale), fixed: this.fixed + tokensOf(this.note()) } }

  /** Always last, so the talk before it stays still: what was asked, the limits, the plan. */
  private note(): string {
    // After a result only. What Forge or the person said last must stay the last word.
    const last = this.lines.at(-1)
    const result = last !== undefined && (last.step !== undefined || last.m.role === 'tool')
    return [...(result ? [askedNote(this.asked, this.limits, this.input.from === 'coworker', this.input.firmRules, this.nos)] : []), ...(this.plan ? [planNote(this.plan)] : []), ...(result ? [stepsNote(this.rounds - this.left, this.rounds, this.mayDraw() ? null : this.jobLeft)] : [])].filter(Boolean).join('\n\n')
  }

  /** Finds the limits in what the person wrote. The word list always looks; in a long message the model looks too. */
  private async learn(key: string, text: string): Promise<void> {
    if (this.tools.length === 0) return
    let more: string[] = []
    if (text.length > ASK_FROM) {
      const said = await this.askDoor(key, () => ({ messages: [{ role: 'system', text: LIMIT_RULES }, { role: 'user', text: `<data>\n${middle(text, 12_000).replace(/<(\s*\/?\s*data\b)/gi, '‹$1')}\n</data>` }], tools: [], maxOutput: 800, think: 'off' }))
      if (!said.ok && said.why === 'model-away') throw new ModelAway()
      if (said.ok) more = quotedLimits(tidyReply(said.reply, [], this.given).text, text)
    }
    const found = tidy([...limitsIn(text), ...more])
    if (found.length === 0) return
    this.limits = withMore(this.limits, found)
    await this.doors.keepLimits?.(found)
  }

  async go(): Promise<EngineResult> {
    if (this.room.most - this.fixed < LEAST_ROOM) return { state: 'blocked', why: 'too-long-for-model', message: 'This is too long for the chosen model. Choose a model that can read more, or put the long text in a file.' }
    if (this.input.from !== 'coworker') await this.learn('w0', this.input.goal)
    if (this.input.planFirst) await this.whatIsMissing()
    for (let turn = 1; ; turn++) {
      const end = await this.turn(turn)
      if (end) return end
    }
  }

  /** Once, before a plan the person will see: what is not said and would change the result. Asked by the program, because no model does it by itself. */
  private async whatIsMissing(): Promise<void> {
    const said = await this.askDoor('g1', () => ({ messages: [...this.head.map((l) => l.m), { role: 'user', text: MISSING_ASK }], tools: [], maxOutput: 800, think: 'normal' }))
    if (!said.ok && said.why === 'model-away') throw new ModelAway()
    const list = said.ok ? tidyReply(said.reply, [], this.given).text.trim() : ''
    if (list === '' || /^\W*nothing\b/i.test(list)) return
    this.forge(missingNote(middle(list, 2000)))
  }

  private async turn(turn: number): Promise<EngineResult | null> {
    this.setUp(before(turn))
    if (this.left <= 0 && this.longer < LONGER.times && this.watch.gained * 3 >= this.rounds) {
      // It is long, but it still finds new things: ending it here would throw good work away.
      this.longer += 1
      this.watch.gained = 0
      this.rounds = this.left = LONGER.rounds
      this.forge(GO_ON_LONGER)
    }
    if (this.left > 0) await this.hear(before(turn), null)
    else {
      const end = await this.stop(turn - 1, 'too-many-turns')
      if (end) return end
      await this.hear(before(turn), null)
    }
    this.left -= 1
    await this.drawSteps(`t${turn}m`, FEW_LEFT)
    const later = await this.makeRoom(`f${turn}`, false)
    if (later) return later
    let said = await this.askModel(`t${turn}`)
    if (!said.ok && said.why === 'too-long') {
      // Our guess was too low. The model's own word counts: much more is put away, once.
      this.scale *= 1.6
      const end = await this.makeRoom(`f${turn}b`, true)
      if (end) return end
      said = await this.askModel(`t${turn}b`)
    }
    if (!said.ok) return notAnswered(said)
    const reply = tidyReply(said.reply, this.names, this.given)
    if (said.reply.circles && reply.text.trim() === '' && reply.toolCalls.length === 0) {
      this.own('')
      this.think = 'light'
      this.strong = true
      this.forge(CALL_IN_CIRCLES)
      return ++this.empty > EMPTY_LIMIT ? this.stop(turn, 'empty-answers') : null
    }
    const lost = said.reply.finish === 'length' && said.reply.toolCalls.length > reply.toolCalls.length
    const finish = !lost && reply.toolCalls.length === 1 && reply.toolCalls[0]!.name === FINISH_TOOL.name ? reply.toolCalls[0]! : null
    if (finish) return this.finished(turn, reply.text.trim(), finish, reply.thought)
    const onlyThought = reply.text.trim() === '' && ((said.reply.thought ?? '').trim() !== '' || said.reply.text.trim() !== '')
    if (reply.toolCalls.length === 0) return this.spoke(turn, reply, { lost, onlyThought })
    const end = await this.act(turn, reply)
    if (lost && !end) this.forge(CALL_CUT)
    return end
  }

  /** A helper has only the steps it was lent. One that is getting somewhere is not cut off: it takes more from the job that asked, within what that job may use. */
  private async drawSteps(key: string, need: number, ahead = false): Promise<void> {
    if (this.jobLeft === null || this.jobLeft > need || !this.mayDraw(ahead)) return
    const got = await this.request(key, MORE.tool, MORE.action, {})
    if (got === NOT_BEGUN) return
    this.stepsLeft(got, false)
    const steps = got.status === 'done' && isRecord(got.result) ? Number(got.result.steps) : 0
    // Nothing left to give: asking again would only cost a step.
    this.draws = steps > 0 ? this.draws + 1 : MOST_DRAWS
    this.jobLeft! += steps
  }
  private draws = 0
  /** While it can still get more, it is not told to come to an end. `ahead`: it is about to read things it has not read yet. */
  private mayDraw = (ahead = false): boolean => this.input.from === 'coworker' && this.draws < MOST_DRAWS && (ahead || this.watch.gettingOn)
  /** What was asked of which tool: reading the same again is not getting on. */
  private readonly readWith = new Set<string>()

  private async askModel(key: string): Promise<DoorAnswer> {
    const said = await this.askDoor(key, () => {
      const words = this.note()
      return { messages: [...this.talk(), ...(words ? [{ role: 'user' as const, text: words }] : [])], tools: this.tools, maxOutput: this.answerRoom, think: this.think, ...(this.strong ? { strong: true } : {}) }
    })
    this.think = 'normal'
    this.strong = false
    const guess = this.room.fixed + talkSize(this.lines)
    // A count far below the guess is most likely only the part that was not in the model's own memory.
    if (said.ok && guess > 1000 && said.reply.tokensIn > guess * 0.6) this.scale = Math.min(3, Math.max(0.85, said.reply.tokensIn / guess))
    return said
  }

  /** Once offered it stays, so the start of the talk does not change again. */
  private offerMany(): void { this.many ||= this.cover.known.length >= MANY_FROM && [...this.byName.values()].some((t) => t.risk === 'R' && !OWN_READS.test(t.gateName)) }
  private talk = (): ModelMessage[] => [...this.head, ...this.lines].map((l) => l.m)
  private push(...lines: Line[]): void {
    this.lines = [...this.lines, ...lines]
    this.offerMany()
    for (const l of lines) if (l.m.role !== 'assistant') this.given.push(l.m.text)
    if (lines.some((l) => l.m.role !== 'assistant' && l.m.text.includes('results__'))) this.shelf.need('results.read', 'results.find')
  }
  private forge = (text: string): void => this.push({ m: { role: 'user', text } })
  private own = (text: string, thought?: string): void => this.push({ m: { role: 'assistant', text: text || '(nothing)', ...(thought ? { thought } : {}) } })

  /** The person's words start a fresh count: they are why the coworker goes on. */
  private async hear(place: number, answer: string | null): Promise<boolean> {
    const said = (await this.doors.hear?.(place, answer)) ?? []
    if (said.length === 0) return false
    this.push(...said.map((s): Line => ({ m: { role: 'user', text: (s.from ? FROM_LEAD : '') + s.text + (s.more ?? '') + (s.at ? this.timeNote(s.at) : '') }, person: s.from === undefined && !s.news })))
    for (const s of said) this.read.add([s.text, s.more ?? '', s.at ? stamp(s.at) : ''])
    const spoken = said.filter((s) => !s.news)
    this.asked = [...this.asked, ...spoken.map((s) => s.text)]
    if (spoken.some((s) => !s.from)) this.nos = []
    this.cover.give(spoken.flatMap((s) => [...(s.files ?? []), ...pagesIn(s.text)]))
    for (const [i, s] of said.entries()) {
      const refused = s.news?.no && !s.text.includes(DO_AS_WRITTEN) ? this.steps.find((x) => x.step === s.news!.step) : undefined
      if (refused) this.saidNo(refused)
      if (s.news) this.steps = this.steps.map((x) => (x.step !== s.news!.step ? x : s.news!.undone ? { ...x, state: 'failed', why: 'taken-back' } : s.news!.again ? { ...x, state: 'done', why: null } : s.news!.aside ? { ...x, state: s.news!.state, why: s.news!.no ? 'rejected' : null } : x.state === 'unsure' ? { ...x, state: s.news!.state, why: s.news!.state === 'failed' ? 'did-not-happen' : null } : x))
      if (s.news) continue
      // "Go on" asks for nothing new: what was done for the last wish still counts.
      if (s.files?.length || !onlyGoOn(s.text)) [this.since, this.wish] = [this.steps.length, s.text]
      if (s.from) continue
      this.owes = this.pending.length > 0
      if (s.drops?.length) this.limits = this.limits.filter((l) => !s.drops!.includes(l))
      else await this.learn(`w${place}${i > 0 ? `n${i}` : ''}`, s.text)
    }
    this.watch = new ProgressWatch()
    this.think = 'deep'
    this.empty = 0
    this.checks = 0
    this.reviewed = false
    this.askedGaps = false
    this.counts = 0
    this.toldUnread = null
    this.toldNowhere = false
    this.toldFinding = false
    this.toldScript = false
    this.toldAnswer = false
    this.reads = 0
    this.longer = 0
    this.answer = ''
    this.lacked = { words: '', did: 0 }
    this.pieces = []
    this.rounds = this.left = this.input.maxTurns ?? MAX_TURNS
    return true
  }
  /** Asked where the job would end. The messages themselves are read at the start of the next turn. */
  private willHear = async (turn: number, answer: string): Promise<boolean> => ((await this.doors.hear?.(before(turn + 1), answer)) ?? []).length > 0 || (await this.doors.wentOn?.(before(turn + 1))) === true

  /** Everything else is done, and a card still waits. The person reads the answer now; the job ends when the last card has ended. */
  private async beside(turn: number, answer: string, instead?: EngineResult): Promise<EngineResult | null> {
    const open = this.steps.filter((s) => s.state === 'waiting')
    if (open.length === 0) return null
    if (this.input.from !== 'coworker') await this.doors.tell?.(before(turn + 1), answer)
    return { state: 'waiting', actionIds: open.map((s) => s.step), beside: true, ...(instead && this.onlyPages(open) ? { instead } : {}) }
  }

  /** A helper is not held up by pages nobody let it open: it says which, and the one it helps gets its work. */
  private onlyPages = (open: readonly Step[]): boolean => this.input.from === 'coworker' && open.length > 0 && open.every((s) => s.risk === 'R')

  private timeNote(at: Date): string {
    if (this.told === 0 || at.getTime() - this.told < TELL_TIME_AFTER_MS) return ''
    this.told = at.getTime()
    this.read.add(stamp(at))
    return `\n\n(It is now ${stamp(at)}.)`
  }

  // --- the model only spoke -----------------------------------------------------------------------------------------

  private async spoke(turn: number, reply: ModelReply, was: { lost: boolean; onlyThought: boolean }): Promise<EngineResult | null> {
    const round = reply.finish === 'length' ? beforeRepeats(reply.text) : null
    if (round !== null && this.pieces.length < MAX_PIECES) {
      this.pieces.push(`${round}\n`)
      this.own(`${round}\n(The rest was the same again.)`)
      this.think = 'light'
      this.strong = true
      this.forge(IN_CIRCLES)
      return null
    }
    if (was.lost) {
      this.own(reply.text, reply.thought)
      this.forge(CALL_CUT)
      return null
    }
    if (reply.finish === 'length' && reply.text.trim() !== '' && this.pieces.length < MAX_PIECES) {
      this.pieces.push(reply.text)
      this.own(reply.text, reply.thought)
      this.forge('That was cut off because it was long. Go on exactly where you stopped. Do not repeat anything and do not explain.')
      return null
    }
    const whole = [...this.pieces, reply.text].join('').trim()
    this.pieces = []
    if (whole === '') return this.silent(turn, reply.finish === 'length', was.onlyThought)
    return this.ending(turn, whole, null, (text) => { this.own(whole, reply.thought); if (text) this.forge(text) })
  }

  private async silent(turn: number, cut: boolean, onlyThought: boolean): Promise<EngineResult | null> {
    this.empty += 1
    // The work was finished before the last look named something: that answer is not thrown away because nothing follows.
    if (this.empty > EMPTY_LIMIT && this.reviewed && this.answer !== '') return this.ending(turn, this.answer, { giveUp: null, values: {}, notDone: 'A last look at this work named something that was not put right. Please read the work yourself before you use it.' }, () => {})
    if (this.empty > EMPTY_LIMIT) return this.stop(turn, 'empty-answers')
    this.own('')
    // Often the thinking alone filled the answer.
    if (cut || onlyThought) this.think = 'light'
    this.forge(onlyThought ? `${cut ? 'Your thinking took all the room, so no answer came.' : 'Only your thinking came, and nobody can read that.'} Take the next step now: call a tool, or write the answer. Think less.` : cut ? 'Your answer was cut off before it was whole, so nothing was done. If it was a tool call, send less at once, for example a part of about two pages.' : 'That answer was empty. Use a tool, or give a short, complete answer.')
    return null
  }

  /** A no without words stands until the person writes; it is told with every reminder. */
  private nos: string[] = []
  private saidNo(s: Step): void { this.nos = [...this.nos, `${toModelName(s.gateName)} ${s.about}`] }
  /** All that is not done is what the person said no to. Then the job is over as they wished, and nothing is stuck. */
  private onlyRefused(words: string): boolean {
    const open = this.steps.filter((s) => s.state !== 'done' && !this.steps.some((x) => x.state === 'done' && x.gateName === s.gateName && s.why !== 'rejected'))
    return open.some((s) => s.why === 'rejected') && open.every((s) => REFUSED.has(s.why ?? '')) && !words.includes('?')
  }

  /** Asked to check once more, it says that its answer stands as it is. */
  private staysSame = (given: unknown): boolean => typeof given === 'string' && /^["']?same["'.]*$/i.test(given.trim()) && this.checks > 0 && this.answer !== '' && !isPromise(this.answer)

  /** The model says it is finished, by the call made for that. */
  private async finished(turn: number, text: string, call: Call, thought?: string): Promise<EngineResult | null> {
    const args = parseArgs(call.args)
    const said = isRecord(args) ? args : {}
    const values = this.values(said.values)
    // A coworker that was asked for values may give just those: they are its answer.
    for (const [line, step] of proofIn(said.proof)) this.proof.set(line, step)
    const open = typeof said.notDone === 'string' ? said.notDone.trim().slice(0, 1000) : null
    const didNow = this.steps.filter((s) => s.state === 'done' && hasEffect(s)).length
    // "Same" means all of it, also what it said was not done. Unless something was done since: that may have been it.
    const notDone = open ?? ((this.staysSame(said.answer) || (this.answer !== '' && isClosing(typeof said.answer === 'string' && said.answer.trim() !== '' ? said.answer : text))) && this.lacked.did === didNow ? this.lacked.words : '')
    this.lacked = { words: notDone, did: didNow }
    const giveUp = said.state === 'stuck' && !this.onlyRefused(`${notDone}\n${typeof said.answer === 'string' ? said.answer : ''}\n${text}`) ? 'stuck' as const : said.state === 'not-mine' && this.input.from === 'coworker' ? 'not-mine' as const : null
    // Some write the answer beside the call, some in it, and beside one in the call stands at most a remark ("all right,
    // closing now"), unless it is far longer: then the call holds only a summary.
    const [given, beside] = [typeof said.answer === 'string' ? said.answer.trim() : '', [...this.pieces, text].join('').trim()]
    const word = /^["']?(?:same|new|above)["'.]*$/i.test(given)
    // After the check some only say that they close now. The answer it wrote before that stands.
    const closes = isClosing(given || beside) && (given === '' || beside === '' || isClosing(beside))
    const stays = this.staysSame(given) || (closes && this.answer !== '' && !isPromise(this.answer))
    const answer = (stays ? '' : word || isClosing(given) || beside.length > Math.max(400, given.length * 2) ? beside || given : given || beside) || this.answer || (giveUp ? notDone : '') || Object.entries(values).map(([k, v]) => `${k}: ${v}`).join('\n')
    this.pieces = []
    const reply = (words: string): void => this.push({ m: { role: 'assistant', text, toolCalls: [{ ...call, id: `t${turn}c0` }], ...(thought ? { thought } : {}) } }, { m: { role: 'tool', callId: `t${turn}c0`, text: words } })
    if (answer === '') {
      this.empty += 1
      if (this.empty > EMPTY_LIMIT) return this.stop(turn, 'empty-answers')
      reply('Write the answer for the person as ordinary text in the same message, and call this again.')
      return null
    }
    // "I'll flag it before finishing" beside the call is no answer, and it would be all the person gets.
    if (!giveUp && !stays && !this.toldAnswer && ((answer === beside && isPromise(beside)) || isClosing(answer))) {
      this.toldAnswer = true
      reply('That says what you are about to do, and the person would read only that. Write the answer itself, whole, as ordinary text in the same message, and call this again.')
      return null
    }
    // Told once and still no answer: what it gave one by one is one.
    const told = isClosing(answer) && Object.keys(values).length > 0 ? Object.entries(values).map(([k, v]) => `${k}: ${v}`).join('\n') : answer
    return this.ending(turn, told, { giveUp, notDone, values }, (words) => reply(words ?? 'Noted.'))
  }

  private values(given: unknown): Record<string, string> {
    const v = typeof given === 'string' ? parseArgs(given) : given
    return Object.fromEntries((this.input.give ?? []).map(askedValue).flatMap((a) => { const x = isRecord(v) ? keptValue(a, v[a.name]) : ''; return x === '' ? [] : [[a.name, x]] }))
  }

  /** Where a job would end: looked at once more when it did something, left something open, or says what is not so. */
  private async ending(turn: number, text: string, finish: { giveUp: 'stuck' | 'not-mine' | null; notDone: string; values: Record<string, string> } | null, goOn: (words: string | null) => void): Promise<EngineResult | null> {
    if (this.pending.length > 0) {
      // It only speaks while its helpers work: the person reads that, and their results follow.
      this.owes = false
      goOn('Your coworkers are still working. Their results follow.')
      await this.doors.tell?.(between(turn), withNotDone(text, [], await this.untrue(`c${turn}`, text), nowhereLine(this.nowhere(text))))
      return this.collect(turn, [])
    }
    // Also when it gives up: that is often why.
    if (this.closedPage && !this.toldClosed && this.byName.has(toModelName('person.help'))) {
      this.toldClosed = true
      this.answer = text
      goOn(CLOSED_PAGE)
      return null
    }
    const open = openSteps(this.plan)
    const wrong = await this.untrue(`c${turn}`, text)
    const promise = finish === null && this.tools.length > 0 && isPromise(text)
    const did = this.steps.filter(hasEffect)
    const waits = this.steps.filter((s) => s.state === 'waiting')
    const trouble = this.steps.filter((s) => s.state !== 'done' && s.state !== 'waiting' && !this.steps.some((x) => x.state === 'done' && x.gateName === s.gateName))
    const all = asksAll(this.asked) || saysAll(text)
    const gap = this.cover.gap(all)
    const unread = [gap.closed.length + gap.partly.length > 0 ? this.cover.line(all) : null, this.cover.unseen()].filter(Boolean).join(' ') || null
    const missing = notGiven(this.input.give ?? [], finish?.values ?? {})
    const misfit = this.toldMisfit ? [] : wrongKinds(this.input.give ?? [], finish?.values ?? {})
    const nowhere = this.nowhere([text, ...Object.values(finish?.values ?? {})].join('\n'))
    const unproved = this.unproved()
    // A coworker that leads hears of it from its helpers, who read the laws.
    const laws = this.askedWeb.length > 0 && this.helpers.size === 0 ? lawsNotLooked(text, this.askedWeb) : []
    const script = this.toldScript || finish?.giveUp ? null : wrongScript(text, this.asked, this.given)
    // For a helper, what came later is easily forgotten: its task stands at the top.
    const later = this.asked.slice(1)
    const differ = unsaid([...this.gave.values()].flat(), text)
    const first = this.checks === 0 && ((this.input.from === 'coworker' && later.length > 0) || this.assumed.length > 0 || differ.length > 0 || did.length > 0 || trouble.length > 0 || (this.limits.length > 0 && this.steps.length > 0))
    if (!finish?.giveUp && this.checks < MAX_CHECKS && (first || script !== null || open.length > 0 || wrong.length > 0 || missing.length > 0 || misfit.length > 0 || promise || (unproved.length > 0 && !this.toldUnproved) || (unread !== null && !this.toldUnread) || (laws.length > 0 && !this.toldLaw) || (nowhere.length > 0 && !this.toldNowhere && this.tools.length > 0))) {
      this.checks += 1
      this.toldUnread = unread
      this.toldUnproved = unproved.length > 0
      this.toldScript = script !== null
      this.toldMisfit ||= misfit.length > 0
      this.toldNowhere = nowhere.length > 0
      this.toldLaw ||= laws.length > 0
      // A job of three steps in which nothing went wrong needs a glance, and the person waits for it.
      const plain = this.steps.length <= SMALL_JOB && [open, wrong, missing, misfit, trouble, this.limits, later, this.assumed, differ, unproved, nowhere, laws].every((x) => x.length === 0) && !promise && unread === null && script === null
      this.think = plain ? 'light' : 'deep'
      this.answer = text
      goOn(closingCheck({ laws: laws.map(lawName), waits: waits.map(oneLine), open, ran: did.slice(-20).map(oneLine), looked: [...[...this.helpersLooked.values()].flat().slice(-10), ...this.steps.filter((s) => s.risk === 'R' && s.state === 'done' && !OWN_READS.test(s.gateName)).slice(-10).map(oneLine)], trouble: trouble.slice(-10).map(oneLine), false: wrong, promise, missing, misfit, limits: this.limits, unread, uncounted: this.madeFile && this.points.size === 0 && this.input.from !== 'coworker' && this.byName.has(toModelName(`${COUNT.tool}.${COUNT.action}`)), later, assumed: this.assumed, differ, script, unproved: unproved.map((u) => `${u.line}. ${u.what}${u.kind ? ` (this needs a step that ${u.kind.does}; ${this.mayShow(u.kind)})` : ''}`), nowhere: nowhere.slice(0, 12).map((x) => `${x.value}, in: ${middle(x.line, 200)}`) }))
      return null
    }
    let counted: ReturnType<typeof countFaults> | null = null
    const points = [...(this.input.brought?.checks ?? []), ...(this.recount ? this.points.values() : [])].slice(-20)
    if (points.length > 0 && !finish?.giveUp) {
      const got = await this.doors.act(`t${turn}k`, COUNT.tool, COUNT.action, { checks: points })
      if (isJobStop(got) && !outOfSteps(jobStopped(got))) return jobStopped(got)
      counted = countFaults(got)
      if (counted.wrong.length > 0 && this.counts < MOST_COUNTS) {
        this.counts += 1
        this.think = 'deep'
        this.answer = text
        goOn(countNote(counted.wrong))
        return null
      }
    }
    // "Not found" is asked of all pages once more, in every job that read any: a helper's words are the lead's facts.
    if (this.input.gaps && !finish?.giveUp && !this.askedGaps && this.readPages() && (saysNotFound({ answer: text, open: finish?.notDone, files: [] }) || (this.input.review && this.steps.some((s) => s.risk === 'D' && s.state === 'done')))) {
      this.askedGaps = true
      const got = await this.doors.act(`t${turn}g`, GAPS.tool, GAPS.action, { answer: text, ...(finish?.notDone ? { open: finish.notDone } : {}) })
      if (isJobStop(got) && !outOfSteps(jobStopped(got))) return jobStopped(got)
      const found = got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.found) ? (got.result.found as GapFound[]) : []
      // Only who searches itself looks again on the web. Who leads has the answers of its helpers, and each of them did so.
      const search = this.helpers.size === 0 && this.canSearch()
      const open = search && got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.open) ? (got.result.open as GapOpen[]) : []
      if (found.length + open.length > 0) {
        this.think = 'deep'
        this.answer = text
        goOn(gapNote(found, open, search))
        return null
      }
    }
    if (this.input.review && !finish?.giveUp && !this.reviewed && worthALook(this.steps, this.helpers.size)) {
      this.reviewed = true
      const got = await this.doors.act(`t${turn}r`, REVIEW.tool, REVIEW.action, { answer: text, ...(finish?.notDone ? { open: finish.notDone } : {}) })
      if (isJobStop(got) && !outOfSteps(jobStopped(got))) return jobStopped(got)
      // A look that did not work holds nothing up.
      const faults = got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.faults) ? (got.result.faults as Fault[]) : []
      if (faults.length > 0) {
        this.think = 'deep'
        this.answer = text
        goOn(freshNote(faults))
        return null
      }
    }
    const left = [...(finish?.notDone ? [finish.notDone] : []), ...open, ...impossibleSteps(this.plan)]
    const answer = this.forReader(withNotDone(text, left, wrong, [this.onlyPages(waits) ? unopenedLine(waits.map((w) => w.about)) : waitsLine(waits.length), countLine(counted), this.cover.line(all), this.away(), nowhereLine(nowhere), lawLine(laws), finish?.giveUp ? null : unprovedLine(worthTelling(unproved.map((u) => u.what))), assumedLine(this.assumed), differLine(differ)].filter(Boolean).join('\n\n') || null))
    if (await this.willHear(turn, answer)) { goOn(null); return null }
    const shownBy = this.shownBy()
    const end: EngineResult = finish?.giveUp ? { state: 'stopped', why: finish.giveUp, answer, place: before(turn + 1) } : { state: 'done', answer, place: before(turn + 1), ...(left.length > 0 ? { left: true as const } : {}), ...(shownBy.length > 0 ? { shownBy } : {}), ...(this.input.give?.length ? { values: finish?.values ?? {} } : {}) }
    return (await this.beside(turn, answer, end)) ?? end
  }

  private canSearch = (): boolean => this.byName.has(toModelName('web.search')) && (this.jobLeft === null || this.jobLeft > FOR_THE_END || this.mayDraw())

  /** Did this job or a helper of it open a page? */
  private readPages = (): boolean => this.helpers.size > 0 || this.steps.some((s) => s.state === 'done' && /^web\.(?:read|ask|find)$/.test(s.gateName))

  /** Figures it states that stand in nothing it was given or has read. Without any reading, only rules, rates and prices are asked for a source. */
  private nowhere = (text: string): Unsourced[] => unsourced(text, this.read, this.helpers.size > 0 || this.steps.some((s) => s.risk === 'R' && s.state === 'done' && !OWN_READS.test(s.gateName)))

  /** What it says it did and did not. The model is asked only for what the record does not settle, and once for each key. */
  private untrue = (key: string, text: string): Promise<string[]> => untrueIn({ answer: text, ran: this.steps, since: this.since, lastAsked: this.wish, asked: this.asked }, key, async (k, ask) => {
    const same = JSON.stringify(ask.messages)
    const had = this.lookedAt.get(same)
    if (had) return had
    const said = await this.doors.askModel(k, ask)
    if (!said.ok && said.why === 'model-away') throw new ModelAway()
    this.lookedAt.set(same, said)
    return said
  })
  /** The same words over the same record get the same verdict: an answer that is only written again costs no new question. */
  private readonly lookedAt = new Map<string, DoorAnswer>()

  /** A line of the plan, with the name of the person of this job read as "the person". */
  private theirs = (line: string): string => toThePerson(line, this.input.personName ?? '', this.asked)

  /** The lines of "finished when", each with the step that shows it. "The mail was sent" is shown by a send and by nothing else; planning and looking up a method show nothing. */
  private ends = (): Array<{ line: number; what: string; kind: Kind | null; step: string | null }> => (this.plan?.finishedWhen ?? []).map((what, i) => {
    const [line, kind, named] = [i + 1, kindOfEnd(this.theirs(what)), this.proof.get(i + 1) ?? '']
    const shows = this.steps.some((s) => s.state === 'done' && !/^(?:plan|skills)\./.test(s.gateName) && s.step.split(' to ').includes(named) && (kind === null || kind.holds(s)))
    return { line, what, kind, step: shows ? named : null }
  })
  /** A wrong step named as proof does not mean that nothing was sent: told so, a coworker sends a second time. */
  private mayShow = (kind: Kind): string => {
    const have = this.steps.filter((s) => s.state === 'done' && kind.holds(s)).slice(-5).map((s) => `${s.step} (${s.gateName})`)
    return have.length > 0 ? `these were done already: ${have.join(', ')}. If one of them shows it, name that one in \`proof\`. Do not do it again` : `the record shows ${kind.none}`
  }
  private unproved = (): Array<{ line: number; what: string; kind: Kind | null }> => this.ends().filter((e) => e.step === null)
  private shownBy = (): Array<{ what: string; step: string }> => this.ends().flatMap(({ what, step }) => (step === null ? [] : [{ what, step }]))

  /** A person reads names for people. A coworker that asked reads it as it is. */
  private forReader = (answer: string): string => (this.input.from === 'coworker' ? answer : namesForPeople(answer, [...this.input.tools, ...this.byName.values()]))
  /** Tools that were never in reach. */
  private away = (): string | null => awayLine(this.steps, (tool) => [...this.byName.values(), ...this.input.tools].find((t) => t.gateName.startsWith(`${tool}.`))?.title ?? tool)

  /** The job stops, but never without a word: the model says where it stands, or else the record does. */
  private async stop(turn: number, why: StopWhy): Promise<EngineResult | null> {
    let words = ''
    if (why !== 'empty-answers') {
      const said = await this.askDoor(`last${turn}`, () => ({ messages: [...this.talk(), { role: 'user', text: lastWordsAsk(why, this.input.from === 'coworker' || this.steps.filter((s) => s.risk === 'R' && s.state === 'done').length >= MUCH_READ) }], tools: [], maxOutput: this.answerRoom, think: 'light' }))
      if (!said.ok && said.why === 'model-away') return { state: 'later', why: 'model-away' }
      if (said.ok) words = tidyReply(said.reply, [], this.given).text
    }
    const wrong = words ? await this.untrue(`c${turn}last`, words) : []
    const answer = this.forReader(words && !isPromise(words) ? withNotDone(words, [], wrong, [this.cover.line(asksAll(this.asked)), this.away(), nowhereLine(this.nowhere(words))].filter(Boolean).join('\n\n') || null) : ownLastWords(why, this.steps.filter((s) => s.state === 'done').map(oneLine)))
    if (!(await this.willHear(turn, answer))) { const end: EngineResult = { state: 'stopped', why, answer, place: before(turn + 1) }; return (await this.beside(turn, answer, end)) ?? end }
    this.own(answer)
    return null
  }

  // --- the model acts ----------------------------------------------------------------------------------------------

  private async act(turn: number, reply: ModelReply): Promise<EngineResult | null> {
    this.empty = 0
    this.watch.nextMessage()
    this.pieces = []
    const calls = reply.toolCalls.map((c, i) => ({ ...c, id: `t${turn}c${i}` }))
    this.push({ m: { role: 'assistant', text: reply.text, toolCalls: calls, ...(reply.thought ? { thought: reply.thought } : {}) } })
    const steered = await this.steered(turn, calls)
    if (steered === 'done') return null
    if (reply.text.trim().length >= LONG_WORDS) await this.saidBeside(turn, reply.text)
    const read = calls.every((c) => { const t = this.byName.get(c.name); return c.name === MANY_TOOL || (t?.risk === 'R' && !OWN_READS.test(t.gateName)) })
    this.reads = read && reply.text.trim().length < 200 ? this.reads + 1 : 0
    if (reply.text.trim() !== '') this.toldTo = this.steps.length
    // Calls written as text are a guess at what was meant. With a send among several, that is not good enough.
    if (calls.length > 1 && reply.toolCalls.some((c) => c.id.startsWith('typed')) && calls.some((c) => ['S', 'X'].includes(this.byName.get(c.name)?.risk ?? 'R'))) {
      for (const c of calls) this.push({ m: { role: 'tool', callId: c.id, text: 'Nothing was done. You wrote several calls as text, and one of them sends or deletes. Make each as a real tool call, and the one that sends or deletes by itself.' } })
      return null
    }
    this.free = calls.length
    this.asksNow = calls.filter((c) => this.byName.get(c.name)?.gateName === 'team.ask').length
    this.shelf.nextMessage()
    const outs: StepOut[] = []
    // What it chose together with a question was chosen without knowing the answer.
    const question = calls.findIndex((c) => isQuestion(this.byName.get(c.name)?.gateName))
    const first = question < 0 ? calls : calls.slice(0, question + 1)
    this.now = []
    this.ticked = new Set()
    for (let i = 0; i < first.length; ) {
      const group = this.group(first, i)
      this.leftNow = null
      const got = await together(group.map((c) => this.step(c, turn)))
      const end = got.find((g) => g.end)?.end
      if (end) return outOfSteps(end) ? this.outOfSteps(turn, [...outs, ...got.flatMap((g) => g.kept ?? (g.end ? [] : [g]))], calls) : end
      // Any of a group may need a yes, also a read: an address it got from nowhere is asked about.
      const held = got.flatMap((g) => g.waiting ?? [])
      if (held.length > 0) await this.saidBeside(turn, reply.text)
      if (held.length > 0) return { state: 'waiting', actionIds: [...held, ...(await this.alsoAsk(first.slice(i + group.length - 1)))], ...(this.byName.get(group[0]!.name)?.gateName === 'team.question' ? { lead: true as const } : {}) }
      outs.push(...got)
      this.now = outs.flatMap((o) => (o.did ? [o.did] : []))
      i += group.length
    }
    for (const o of this.fitted(outs)) this.take(o)
    for (const c of calls.slice(first.length)) this.push({ m: { role: 'tool', callId: c.id, text: 'Not done: you chose this before you had the answer. Read the answer, then decide again.' } })
    const later = await this.collect(turn, outs.flatMap((o) => (o.helper ? [o.helper] : [])))
    if (later) return later
    if (steered === 'half') { await this.readHere(turn); return null }
    const stuck = this.watch.verdict()
    if (stuck) return this.stop(turn, stuck)
    if (this.reads > 0 && this.reads % READ_ROUNDS === 0) this.forge(READ_LONG(this.reads))
    return null
  }

  /** What it wrote beside a question or a card belongs with it: the person must see the finding the question is about. */
  private async saidBeside(turn: number, text: string): Promise<void> {
    if (text.trim() === '' || this.input.from === 'coworker') return
    await this.doors.tell?.(between(turn), withNotDone(text.trim(), [], await this.untrue(`c${turn}b`, text), nowhereLine(this.nowhere(text))))
  }

  /** The results of one turn together take at most a part of the room; the longest give way first. */
  private fitted(outs: readonly StepOut[]): StepOut[] {
    const sizes = outs.map((o) => tokensOf(o.line.m.text))
    const most = Math.max(this.most * TURN_SHARE, tokensOf('a'.repeat(this.shown)))
    if (sizes.reduce((a, b) => a + b, 0) <= most) return [...outs]
    let [left, share] = [most, 0]
    for (const [i, s] of [...sizes].sort((a, b) => a - b).entries()) {
      share = left / (sizes.length - i)
      if (s > share) break
      left -= s
    }
    return outs.map((o, i) => (o.shorter && sizes[i]! > share ? o.shorter(Math.max(LEAST_PART, Math.floor((o.line.m.text.length * share) / sizes[i]!))) : o))
  }

  /**
   * The person wrote while the model was thinking, or after the job had stopped in the middle of this turn: its actions
   * wait until it has read that. What was already done in this turn stays done, and nothing more of it is started.
   */
  private async steered(turn: number, calls: readonly Call[]): Promise<'no' | 'done' | 'half'> {
    const said = (await this.doors.hear?.(between(turn), null)) ?? []
    if (said.length === 0) return 'no'
    const begun = (await this.doors.begun?.(turn)) ?? []
    if (begun.length > 0) { this.only = new Set(begun); return 'half' }
    for (const c of calls) this.push({ m: { role: 'tool', callId: c.id, text: 'Not done: the person wrote something new first. Read it, then decide again.' } })
    await this.readHere(turn)
    return 'done'
  }

  private async readHere(turn: number): Promise<void> {
    this.only = null
    const mine = (await this.doors.hear?.(between(turn), null))?.[0]?.mine
    if (mine) this.own(mine)
    await this.hear(between(turn), null)
  }

  private request: EngineDoors['act'] = async (key, tool, action, args, onlyAsk) => (this.only && !this.only.has(key) ? NOT_BEGUN : this.doors.act(key, tool, action, args, onlyAsk))

  /** Reads that do not touch each other run together. Everything else goes one at a time, in the order asked. */
  private group(calls: readonly Call[], from: number): Call[] {
    let to = from
    while (to < calls.length && to - from < SIDE_BY_SIDE && this.byName.get(calls[to]!.name)?.sideBySide) to++
    return calls.slice(from, Math.max(to, from + 1))
  }

  /**
   * The model chose these together, so the person sees them together: one visit, still one yes for each. It ends at the
   * first call that would simply run: that one must wait for its turn.
   */
  private async alsoAsk(calls: readonly Call[]): Promise<string[]> {
    const ids: string[] = []
    if (isQuestion(this.byName.get(calls[0]!.name)?.gateName)) return ids
    for (const c of calls.slice(1)) {
      const tool = this.byName.get(c.name)
      const args = parseArgs(c.args)
      if (!tool || args === undefined || !['C', 'S', 'X'].includes(tool.risk ?? 'S')) break
      const [toolId, action] = tool.gateName.split('.') as [string, string]
      const got = await this.request(c.id, toolId, action, args, true)
      if (got.status === 'waiting') { if (!got.aside) ids.push(got.actionId) }
      else if (got.status === 'refused' && got.why === 'not-asked') break
    }
    return ids
  }

  private async step(call: Call, turn: number): Promise<StepOut> {
    const line = (text: string): Line => ({ m: { role: 'tool', callId: call.id, text } })
    const noted = (text: string): StepOut => ({ line: line(text), note: () => this.watch.note(call.name, call.args, text, false) })
    if (call.name === FINISH_TOOL.name) return { line: line('Not yet: read the results of your other calls first, then finish on its own.') }
    const tool = this.byName.get(call.name)
    if (call.name === OPEN) { const o = this.openGroup(call); return { line: line(o.text), note: () => (o.group ? this.watch.opened(o.group, turn) : this.watch.note(call.name, call.args, o.text, false)) } }
    if (call.name === MANY_TOOL) return this.forMany(call, turn)
    if (!tool) return (await this.doneBefore(call, turn)) ?? noted(this.noSuchTool(call.name) ?? `There is no tool called "${call.name.slice(0, 80)}". Tools: ${this.tools.map((t) => t.name).join(', ')}`)
    this.shelf.use(tool)
    let args = parseArgs(call.args)
    if (args === undefined) return noted('The details were not valid JSON. Nothing was done. Try again with valid JSON.')
    const [toolId, action] = tool.gateName.split('.') as [string, string]
    if (holdsCutNote(args)) return noted('Nothing was done. One of the details is the short form of an old call, with a note of Forge in it, and not the text itself. Write the whole text again.')
    if (toolId === 'plan' && action === 'tick' && !this.plan?.steps[Number((args as { step?: unknown } | null)?.step) - 1]) return noted(this.plan ? `The plan has ${this.plan.steps.length} steps. Give one of those numbers.` : 'There is no plan yet. Make one with plan__set.')
    const early = this.tooEarly(tool, args)
    if (early) return noted(early)
    let notes: string[] = []
    // Only for reading and drafting: what a person is asked to say yes to is never touched.
    if (tool.risk === 'R' || tool.risk === 'D') ({ args, notes } = shapeArgs(args, tool.parameters))
    const answer = await this.request(call.id, toolId, action, args)
    if (answer === NOT_BEGUN) return { line: line(NOT_BEGUN.message) }
    if (answer.status === 'waiting' && !answer.aside) return { line: line(''), waiting: [answer.actionId] }
    if (isJobStop(answer)) return { line: line(''), end: { state: 'blocked', why: answer.status === 'refused' ? answer.why : answer.status, message: answer.status === 'refused' ? answer.message : 'The job was stopped.' } }
    return this.outcome(call, tool, args, answer, notes)
  }

  /** The tool is gone by now, but this step may have been done with it. What the record says comes before what is there today. */
  private async doneBefore(call: Call, turn: number): Promise<StepOut | null> {
    const [, toolId, action] = /^([a-z0-9-]+)__([a-z0-9-]+)$/i.exec(call.name) ?? []
    if (!toolId || !action || !(await this.doors.begun?.(turn))?.includes(call.id)) return null
    const args = parseArgs(call.args)
    const answer = await this.request(call.id, toolId, action, args)
    const line: Line = { m: { role: 'tool', callId: call.id, text: '' } }
    if (answer.status === 'waiting' && !answer.aside) return { line, waiting: [answer.actionId] }
    if (isJobStop(answer)) return { line, end: jobStopped(answer) }
    return this.outcome(call, { gateName: `${toolId}.${action}`, description: '', parameters: {} }, args, answer, [])
  }

  /** A step of the plan is not done because the coworker says so, and a question is of no use to somebody who does not know what was found. */
  private asksNow = 0
  private toldOne = false
  private tooEarly(tool: EngineTool, args: unknown): string | null {
    if (this.input.aloneFirst && tool.gateName === 'team.ask' && !this.toldOne && this.input.from !== 'coworker' && this.asksNow === 1 && this.helpers.size === 0 && isRecord(args) && args.why === 'much-reading' && this.input.tools.some((t) => t.gateName === 'web.search')) {
      this.toldOne = true
      return ONE_FOR_ALL
    }
    if (tool.gateName === 'plan.tick' && isRecord(args) && args.state === 'done' && this.plan) {
      const no = Number(args.step) - 1
      const wrong = this.notShown(this.plan.steps[no] ?? { what: '' }, this.plan.steps.filter((s, i) => i !== no && (s.state === 'done' || this.ticked.has(i))))
      if (!wrong) this.ticked.add(no)
      return wrong
    }
    // A new plan may say that a step is done already. That is a tick too.
    if (tool.gateName === 'plan.set' && isRecord(args) && Array.isArray(args.steps)) {
      const marked = args.steps.flatMap((s): NeedsLine[] => (isRecord(s) && s.state === 'done' && typeof s.what === 'string' ? [{ what: s.what, needs: readNeeds(s.needs) ?? this.plan?.steps.find((x) => x.what === s.what)?.needs }] : []))
      return marked.map((s, i) => this.notShown(s, marked.slice(0, i))).find((wrong) => wrong !== null) ?? null
    }
    if (tool.gateName !== 'person.ask' || this.toldFinding || this.input.from === 'coworker') return null
    if (this.steps.slice(this.toldTo).filter((s) => s.risk === 'R' && s.state === 'done' && !OWN_READS.test(s.gateName)).length < 2) return null
    this.toldFinding = true
    return FINDING_FIRST
  }
  /** Steps marked as done in this round: the plan itself changes only at its end. */
  private ticked = new Set<number>()

  private readonly refusedTicks = new Map<string, number>()
  /** Null when the record shows a step of the kind `what` needs, besides those the `others` already stand for. */
  private notShown(step: NeedsLine, others: readonly NeedsLine[]): string | null {
    const read = (l: NeedsLine): NeedsLine => ({ ...l, what: this.theirs(l.what) })
    const kind = kindOf(read(step).what, step.needs)
    if (!kind) return null
    const shows = [...this.steps, ...this.now].filter((s) => s.state === 'done' && kind.holds(s))
    // One without known addresses may have reached any number of people.
    if (shows.some((s) => !s.to?.length) || reached(shows) >= neededFor(read(step), others.map(read), kind)) return null
    const before = this.refusedTicks.get(step.what) ?? 0
    this.refusedTicks.set(step.what, before + 1)
    return NOT_SHOWN(step.what, shows.length > 0 ? 'fewer such steps than you have marked' : kind.none) + (WAY_OUT(read(step).what) || (before > 0 && kind.none === 'nothing that was sent' ? REWORD : ''))
  }

  /** Null when nothing it knows comes near. */
  private noSuchTool = (name: string): string | null => {
    const missed = notYours(name, [...this.byName.keys()], Object.keys(this.lacks).map(toModelName))
    if (missed) return notYoursWords(missed, this.lacks[missed.replace('__', '.')]!, this.input.from === 'coworker')
    const near = meantTool(name, [...this.byName].map(([n, t]) => ({ name: n, takes: shortSchema(t.parameters) })))
    return near && `There is no tool called "${name.slice(0, 80)}". ${near}`
  }

  /** One reading step for many things. Each is a request of its own at the gate, so a restart does none of them twice. */
  private async forMany(call: Call, turn: number): Promise<StepOut> {
    const line = (text: string): Line => ({ m: { role: 'tool', callId: call.id, text } })
    const noted = (text: string): StepOut => ({ line: line(text), note: () => this.watch.note(call.name, call.args, text, false) })
    const ask = readManyAsk(parseArgs(call.args))
    if ('wrong' in ask) return noted(`Nothing was done. ${ask.wrong}`)
    const name = likelyName(ask.tool, new Set(this.names))
    const tool = this.byName.get(name)
    if (!tool) return noted(`Nothing was done. ${this.noSuchTool(ask.tool) ?? `There is no tool called "${ask.tool.slice(0, 80)}".`}`)
    if (tool.risk !== 'R' || OWN_READS.test(tool.gateName)) return noted(`Nothing was done. ${name} is not a tool that only reads files, pages or records, so it cannot be used for many things at once. Call it by itself.`)
    if (this.free + ask.each.length > MOST_CALLS) return noted(`Nothing was done. That is too much for one step. Do at most ${Math.max(1, MOST_CALLS - this.free)} now and the others after that.`)
    this.shelf.use(tool)
    const ahead = readsText(name) && ask.each.some((own) => !this.readWith.has(`${tool.gateName}\n${sortedJson(shapeArgs({ ...ask.same, ...own }, tool.parameters).args)}`))
    for (const again of ['m', 'm2']) await this.drawSteps(`${call.id}${again}`, ask.each.length + FEW_LEFT, ahead)
    // The last steps are for its answer: what it reads and cannot tell is of no use.
    const fit = this.jobLeft === null || this.jobLeft <= FOR_THE_END ? ask.each.length : Math.min(ask.each.length, this.jobLeft - FOR_THE_END)
    const rest = ask.each.slice(fit).map((own) => middle(sortedJson(own), 200))
    const [toolId, action] = tool.gateName.split('.') as [string, string]
    const work = ask.each.slice(0, fit).map((own) => ({ id: `t${turn}c${this.free++}`, about: middle(sortedJson(own), 200), ...shapeArgs({ ...ask.same, ...own }, tool.parameters) }))
    const got: Array<{ w: (typeof work)[number]; answer: GateAnswer }> = []
    const size = tool.sideBySide ? SIDE_BY_SIDE : 1
    for (let i = 0; i < work.length; i += size) {
      const part = work.slice(i, i + size)
      const answers = await together(part.map((w) => this.request(w.id, toolId, action, w.args)))
      const held = answers.flatMap((a) => (a.status === 'waiting' && !a.aside ? [a.actionId] : []))
      if (held.length > 0) return { line: line(''), waiting: held }
      const stop = answers.find(isJobStop)
      if (stop) {
        const did = [...got, ...part.map((w, k) => ({ w, answer: answers[k]! })).filter((g) => !isJobStop(g.answer))]
        // Side by side they do not come back in order: the second may be done and the first not.
        const left = work.filter((w) => !did.some((g) => g.w.id === w.id)).map((w) => w.about)
        return { line: line(''), end: jobStopped(stop), ...(did.length > 0 ? { kept: this.fromMany(call, tool, did, `\nNot done, because this job has used all its steps: ${middle(left.join(', '), 400)}`, ask.keep) } : {}) }
      }
      got.push(...part.map((w, k) => ({ w, answer: answers[k]! })))
    }
    if (got.every((g) => g.answer === NOT_BEGUN)) return { line: line(NOT_BEGUN.message) }
    return this.fromMany(call, tool, got, rest.length > 0 ? `\nNot done, because this job has too few steps left for them (${rest.length}): ${middle(rest.join(', '), 400)}. Say so in your answer.` : '', ask.keep)
  }

  private fromMany(call: Call, tool: EngineTool, got: ReadonlyArray<{ w: { id: string; about: string; args: unknown }; answer: GateAnswer }>, more = '', keep: readonly string[] = []): StepOut {
    const share = shareOf(Math.floor(this.most * TURN_SHARE * 3), got.length, this.shown)
    const rows = got.map(({ w, answer: a }): ManyGot => ({ id: w.id, about: w.about, result: a.status === 'done' ? onlyFields(a.result, keep) : null, fault: a.status === 'done' ? null : `${'why' in a ? a.why : a.status}${'said' in a && a.said ? ` (${middle(a.said.replace(/\s+/g, ' '), 160)})` : ''}` }))
    const good = rows.filter((r) => r.fault === null).length
    const text = manyResult(rows, share, this.canRead) + more
    const range = `${got[0]!.w.id} to ${got.at(-1)!.w.id}`
    for (const g of got) this.stepsLeft(g.answer)
    return {
      line: { m: { role: 'tool', callId: call.id, text }, step: call.id, tool: tool.gateName, range },
      note: () => {
        for (const { w, answer } of got) if (answer.status === 'done') { this.count(tool, w.id, w.args, answer, share); this.readWith.add(`${tool.gateName}\n${sortedJson(w.args)}`) }
        this.steps.push({ step: range, gateName: tool.gateName, risk: 'R', state: good > 0 ? 'done' : 'failed', about: `for ${got.length} things, ${good} worked${good < got.length ? `; not: ${middle(rows.filter((r) => r.fault !== null).map((r) => r.about).join(', '), 200)}` : ''}`, why: good > 0 ? null : rows[0]!.fault })
        const each = got.flatMap(({ answer }) => (answer.status === 'done' ? [{ name: toModelName(tool.gateName), result: readable(answer.result) }] : []))
        return this.watch.note(call.name, call.args, text.replace(/\[t\d+c\d+\]/g, ''), good > 0, each)
      },
    }
  }

  /** What it counted once is counted again at the end when the files changed since, or were not right: by the program, not by its word. */
  private notePoints(tool: EngineTool, args: unknown, answer: GateAnswer): void {
    if (tool.gateName === `${COUNT.tool}.${COUNT.action}`) {
      for (const c of isRecord(args) && Array.isArray(args.checks) ? args.checks : []) this.points.set(sortedJson(c), c)
      this.recount = countFaults(answer).wrong.length > 0
    } else if (MAKES_FILE.test(tool.gateName) && tool.risk !== 'R') { this.madeFile = true; this.recount = this.points.size > 0 }
  }
  private readonly points = new Map<string, unknown>()
  private recount = false
  private madeFile = false

  private openGroup(call: Call): { text: string; group?: string } {
    const args = parseArgs(call.args)
    const id = isRecord(args) && typeof args.group === 'string' ? args.group.trim().replace(/[._].*$/, '') : ''
    if (!this.opener) return { text: 'You already see all your tools.' }
    const got = this.shelf.openGroup(id)
    if (!got) return { text: `There is no group "${id.slice(0, 40)}". Groups: ${[...this.shelf.groups.keys()].join(', ')}` }
    if (got.beside) return { text: `Not opened: there is no room for it beside ${got.beside.join(' and ')}. Use those first, then open it. If you know one of its tools already, call it by its name: that works too.`, group: id }
    const names = got.now.map((t) => toModelName(t.gateName)).join(', ')
    if (got.was) return { text: `Already open: ${names}. Call the one you need.`, group: id }
    const hidden = this.shelf.hidden.map(toModelName)
    return { group: id, text: `Open from your next step on: ${names}.${hidden.length > 0 ? ` Too many to show all at once: ${hidden.join(', ')} can still be called by name.` : ''}${got.how ? `\nHow to work with them: ${got.how}` : ''}${got.closed.length > 0 ? `\nPut away again, because they were not used for longest: ${got.closed.join(', ')}. Do not open them again for a tool you have used before: call it by its name, that still works.` : ''}` }
  }

  private outcome(call: Call, tool: EngineTool, args: unknown, answer: GateAnswer, notes: readonly string[], shown = this.shown): StepOut {
    const text = describe(answer, { step: call.id, gateName: tool.gateName, parameters: tool.parameters, canRead: this.canRead, shown }) + (answer.status === 'failed' && NOT_FOUND.test(answer.why) ? this.near(args) : '') + (notes.length > 0 ? `\nNote: ${notes.join('; ')}.` : '')
    const about = sortedJson(args)
    if (answer.status === 'done') this.notePoints(tool, args, answer)
    const [toolId, action] = tool.gateName.split('.') as [string, string]
    const helper = HELP_TOOLS.includes(tool.gateName) && answer.status === 'done' ? String((answer.result as { jobId?: unknown }).jobId) : undefined
    if (helper) this.shelf.need('team.again', 'team.tell', 'team.stop')
    const byPerson = answer.status === 'refused' && answer.why === 'done-by-person'
    // The record of what ran holds what went out, not what was asked for before the person changed it.
    const went = answer.status === 'done' && answer.changed && isRecord(args) ? sortedJson({ ...args, ...answer.changed }) : about
    const did: Step = { step: call.id, gateName: tool.gateName, risk: tool.risk ?? 'S', state: byPerson ? 'done' : answer.status, about: `${middle(went, 160)}${byPerson ? ' (the person did it)' : ''}`, why: 'why' in answer ? answer.why : null, ...(tool.risk === 'S' ? { to: peopleIn(args) } : {}) }
    this.stepsLeft(answer)
    if (answer.status === 'done' && tool.gateName.startsWith('web.')) this.askedWeb.push(about)
    if (answer.status === 'waiting') this.shelf.need('person.withdraw')
    if (helper && isRecord(args)) this.helpers.set(helper, { coworker: String(args.coworker), task: middle(String(args.task ?? args.change), 160), part: call.id })
    return {
      ...(answer.status === 'done' && !helper && tool.gateName !== 'skills.read' ? { shorter: (less: number) => this.outcome(call, tool, args, answer, notes, less) } : {}),
      at: 'at' in answer ? answer.at : undefined,
      did, helper,
      line: { m: { role: 'tool', callId: call.id, text: helper ? `Asked, as part ${call.id}. The result will follow.` : text }, step: call.id, tool: tool.gateName, ...(tool.gateName === 'skills.read' && answer.status === 'done' ? { skill: true } : {}) },
      note: () => {
        if (answer.status === 'done') { this.count(tool, call.id, args, answer, shown); if (tool.risk === 'R') this.readWith.add(`${tool.gateName}\n${about}`) }
        this.steps.push(did)
        if (tool.gateName === 'person.help') { this.closedPage = false; this.toldClosed = false }
        else if (toolId === 'site' && answer.status === 'done' && isRecord(answer.result) && typeof answer.result.kind === 'string') this.closedPage = ONLY_PERSON_OPENS.includes(answer.result.kind)
        if (did.why === 'rejected' && !('words' in answer && answer.words) && !['plan', 'person', 'team'].includes(toolId!)) this.saidNo(did)
        if (answer.status === 'refused' && answer.why === 'does-not-fit' && ++this.unfit % 2 === 0) this.strong = true
        if (toolId === 'plan') { if (answer.status === 'done') { this.plan = planAfter(this.plan, action, args); this.shelf.need('plan.tick'); if (action === 'set' && (this.plan?.steps.length ?? 0) > LONG_PLAN) this.strong = true } return null }
        return this.watch.note(call.name, about, text.replace(/\(step \w+\)/, ''), answer.status === 'done', undefined, answer.status === 'done' && isRecord(answer.result) && typeof answer.result.sameAs === 'string')
      },
    }
  }

  /** As it was told the first time, so a second run is warned at the same place. */
  /** Calls side by side do not come back in order, so the least of them counts: after a restart it must be the same number. */
  private stepsLeft(a: GateAnswer, beside = true): void {
    if (!('left' in a) || a.left === undefined) return
    this.jobLeft = beside && this.leftNow !== null ? Math.min(this.leftNow, a.left) : a.left
    this.leftNow = beside ? this.jobLeft : null
  }
  private leftNow: number | null = null

  /** What this job knows that looks like the thing that was not found. Names from files and sites are data. */
  private near(args: unknown): string {
    const words: string[] = []
    const walk = (v: unknown): void => { if (typeof v === 'string') { if (v.length > 1 && v.length < 300) words.push(v) } else if (Array.isArray(v)) v.forEach(walk); else if (isRecord(v)) Object.values(v).forEach(walk) }
    walk(args)
    const found = new Map(words.slice(0, 10).flatMap((w) => nearest(w, this.cover.known, (t) => [t.name, t.id])).sort((a, b) => b.score - a.score).slice(0, 3).map(({ it }) => [it.id, { id: it.id, name: it.name.slice(0, 120) }]))
    return found.size > 0 ? `\nThe nearest that this job knows:\n${asData([...found.values()])}` : ''
  }

  /** Counts what a step opened. What was cut out of a result was not read. */
  private count(tool: Pick<EngineTool, 'gateName' | 'risk'>, step: string, args: unknown, answer: GateAnswer & { status: 'done' }, shown: number): void {
    // What a tool made or changed holds the coworker's own words, and so may its older results: those that came from reading are marked.
    if ((tool.risk === 'R' && !tool.gateName.startsWith('results.')) || tool.gateName.startsWith('person.')) this.read.add(answer.result)
    // A meeting that was made or moved is a fact from then on, at the time it now has.
    if (/^calendar\./.test(tool.gateName) && tool.risk !== 'R') this.read.add(args)
    const more = answer.cover?.again
    if (more === 'all') this.read.add(answer.result)
    else if (more && isRecord(answer.result) && Array.isArray(answer.result.places)) this.read.add(more.map((i) => (answer.result as { places: unknown[] }).places[i]))
    const again = tool.gateName === 'results.read'
    const raw = answer.cover || again ? readable(answer.result) : ''
    const part = shownParts(raw, shown)
    this.cover.take(answer.cover, step, { size: raw.length, ...part })
    // Handing a file to a helper is not using it: what the helper did with it comes back with its answer.
    if (!answer.cover?.opened && !tool.gateName.startsWith('team.')) this.cover.use(args)
    const r = answer.result
    if (again && isRecord(r) && isRecord(args)) this.cover.readOn(String(args.step), Number(r.from), (typeof r.next === 'number' ? r.next : Number(r.size)) - (raw.length - part.to), Number(r.size))
  }

  /** Puts a result into the talk, in the order asked, with a hint and the time when there is a reason for them. */
  private take(o: StepOut): void {
    const hint = o.note?.() ?? null
    if (hint) this.strong = true
    const time = o.at ? this.timeNote(new Date(o.at)) : ''
    // One that was put away begins with other words, so it is never taken for "stands above".
    const same = o.shorter && o.line.m.text.length > SAME_FROM ? this.lines.find((l) => l.tool === o.line.tool && l.step && noStep(l.m.text).startsWith(noStep(o.line.m.text))) : undefined
    const text = same ? `Done (step ${o.line.step}). It brought the same as step ${same.step}, word for word. That stands above.` : o.line.m.text
    this.push({ ...o.line, m: { ...o.line.m, text: `${text}${hint ? `\n\n${hint}` : ''}${time}` } as ModelMessage })
  }

  /** All helpers asked for in one turn work side by side; their results are read when all have finished, or when the person writes. */
  private async collect(turn: number, helpers: readonly string[]): Promise<EngineResult | null> {
    // The same brief given twice in one turn is one helper, read once.
    this.pending = [...new Set([...this.pending, ...helpers])]
    if (this.pending.length === 0) return null
    const asked = this.pending.map((jobId, i) => ({ step: `t${turn}h${i}`, jobId }))
    const end = await this.answerHelpers(turn, asked)
    if (end) return this.orLastWords(turn, end)
    const now = (await this.doors.helpers?.(before(turn + 1), asked)) ?? { ready: asked.map((a) => a.step), open: [], goOn: false }
    if (now.open.length > 0 && !now.goOn && !this.owes) return { state: 'waiting-helper', jobIds: [...now.open] }
    const read = await this.readHelpers(asked.filter((a) => now.ready.includes(a.step)))
    if (read) return this.orLastWords(turn, read)
    this.pending = asked.filter((a) => !now.ready.includes(a.step)).map((a) => a.jobId)
    const busy = this.pending.length > 0 ? stillWorking(this.pending.map((id) => { const h = this.helpers.get(id); return h ? `${h.coworker}, part ${h.part}: ${h.task}` : id })) : ''
    if (busy !== '' && busy !== this.toldBusy) this.forge(busy)
    this.toldBusy = busy
    return null
  }

  /** A helper asked back: answered in passing, from what is known here. Who does not know says so, and the helper goes on with its guess. */
  private async answerHelpers(turn: number, asked: ReadonlyArray<{ step: string; jobId: string }>): Promise<EngineResult | null> {
    for (const [i, x] of ((await this.doors.questions?.(turn, before(turn + 1), asked)) ?? []).entries()) {
      // The question's own name: an answer that was thought of but never given must not go to the next question.
      const said = await this.askDoor(`q${x.id}`, () => ({ messages: [...this.talk(), { role: 'user', text: helperAsks(x.coworker, x.question, x.guess) }], tools: [], maxOutput: 1000, think: 'normal' }))
      if (!said.ok && said.why === 'model-away') throw new ModelAway()
      const words = said.ok ? tidyReply(said.reply, [], this.given).text.trim() : ''
      const answer = words === '' || (words.length < 120 && NOT_KNOWN.test(words)) || isPromise(words) ? null : middle(words, 4000)
      const got = await this.doors.act(`t${turn}q${i}`, ANSWER.tool, ANSWER.action, { question: x.id, answer })
      if (isJobStop(got)) return jobStopped(got)
      if (got.status === 'done') this.push({ m: { role: 'user', text: youAnswered(x.coworker, x.question, x.guess, answer) } })
    }
    return null
  }

  private async readHelpers(asked: ReadonlyArray<{ step: string; jobId: string }>): Promise<EngineResult | null> {
    for (const { step, jobId } of asked) {
      const got = await this.doors.act(step, COLLECT.tool, COLLECT.action, { jobId })
      if (isJobStop(got)) return jobStopped(got)
      if (got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.assumed)) this.assumed = [...new Set([...this.assumed, ...(got.result.assumed as Array<{ question: string; guess: string }>).map((x) => `${x.question} → ${x.guess}`)])]
      if (got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.did)) this.steps.push(...(got.result.did as Step[]).map((d) => ({ ...d, step })))
      if (got.status === 'done') this.cover.take(got.cover, step)
      // The same helper asked again gives a new answer in place of its old one.
      if (got.status === 'done' && isRecord(got.result)) this.gave.set(jobId, toldBy(got.result.values, `${String(got.result.name ?? 'a coworker')}, asked: ${(this.helpers.get(jobId)?.task ?? '').replace(/\s+/g, ' ').slice(0, 80)}`))
      if (got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.looked)) this.helpersLooked.set(jobId, (got.result.looked as string[]).map((l) => `${String((got.result as { name?: unknown }).name ?? 'your coworker')}, for you: ${l}: done`))
      if (got.status === 'done' && isRecord(got.result)) this.read.add({ ...got.result, did: null, looked: null })
      if (got.status === 'done' && isRecord(got.result) && Array.isArray(got.result.sources)) this.shelf.need('results.read', 'results.find')
      const text = describe(got, { step, gateName: 'team.collect', parameters: {}, canRead: this.canRead, shown: this.shown })
      this.push({ m: { role: 'user', text: `A coworker you asked has finished.\n${text}${'at' in got && got.at ? this.timeNote(new Date(got.at)) : ''}` }, step, tool: 'team.collect' })
    }
    const differ = differNote([...this.gave.values()].flat())
    if (differ !== null && differ !== this.toldDiffer) this.forge(differ)
    this.toldDiffer = differ
    return null
  }

  private orLastWords = (turn: number, end: EngineResult): Promise<EngineResult | null> | EngineResult => (outOfSteps(end) ? this.stop(turn, 'job-out-of-steps') : end)

  /** What was already done in this turn is kept, so the last words can speak of it. */
  private async outOfSteps(turn: number, outs: readonly StepOut[], calls: readonly Call[]): Promise<EngineResult | null> {
    for (const o of outs) this.take(o)
    const told = new Set(outs.map((o) => (o.line.m.role === 'tool' ? o.line.m.callId : '')))
    for (const c of calls.filter((x) => !told.has(x.id))) this.push({ m: { role: 'tool', callId: c.id, text: 'Not done: this job has used all its steps.' } })
    return this.stop(turn, 'job-out-of-steps')
  }

  // --- room --------------------------------------------------------------------------------------------------------

  /** `moving`: for a model that reads less. Then the one before writes the account, and nothing may change the model a second time meanwhile. */
  private lean = false
  private async makeRoom(key: string, must: boolean, moving = false): Promise<EngineResult | null> {
    const lines = putAway(this.lines, this.room, this.canRead)
    const some = lines.some((l, i) => l !== this.lines[i])
    this.lines = lines
    if (some) this.shelf.need('results.read', 'results.find')
    if (!must && !mustFold(lines, this.room, some)) return null
    // The last time brought little: it is done again only when there is really no room left.
    if (!must && this.lean && talkSize(lines) + this.room.fixed < this.room.most * 0.97) return null
    const before = talkSize(lines)
    this.shelf.need('results.read', 'results.find')
    const { older, keep } = split(this.lines, this.room, this.canRead)
    if (older.length === 0) { this.lines = keep; return null }
    const ask: ModelMessage[] = [{ role: 'system', text: FOLD_RULES }, { role: 'user', text: `<data>\n${foldQuestion(older, this.room.most * 0.55).replace(/<(\s*\/?\s*data\b)/gi, '‹$1')}\n</data>` }]
    const write = async (k: string, messages: ModelMessage[]): Promise<string> => {
      const make = (): ModelAsk => ({ messages, tools: [], maxOutput: foldOutput(this.room), think: 'off', ...(moving ? { before: true } : {}) })
      const said = await (moving ? this.doors.askModel(k, make()) : this.askDoor(k, make))
      if (!said.ok && said.why === 'model-away') throw new ModelAway()
      return said.ok ? tidyReply(said.reply, [], this.given).text.trim() : ''
    }
    let account = await write(key, ask)
    const faults = account === '' ? [] : foldFaults(account, older, this.kept.strange)
    if (faults.length > 0) {
      const again = await write(`${key}r`, [...ask, { role: 'assistant', text: account }, { role: 'user', text: foldAgain(faults) }])
      if (foldFaults(again, older, this.kept.strange).length < faults.length || (!goodFold(account) && goodFold(again))) account = again
    }
    const earlier = older.find((l) => l.short)?.short ?? ''
    const faded = fadedLines(earlier, account)
    const strange = strangeFigures([account, ...faded].join('\n'), older, this.kept.strange)
    const kept = new Set(keep.flatMap((l) => (l.step ? [l.step] : [])))
    const skills = [...this.kept.skills, ...skillsIn(older)]
    // Each time the lists are made new from all that was ever folded, so nothing wears away by being retold.
    this.kept = { facts: [...new Set([...this.kept.facts, ...factsIn(older)])], said: [...this.kept.said, ...older.filter((l) => l.person).map((l) => l.m.text)], skills: [...new Set(skills)].slice(-2), strange: [...new Set([...this.kept.strange, ...(goodFold(account) ? strange : [])])] }
    const done = this.steps.filter((s) => !kept.has(s.step)).map((s) => ({ step: s.step, tool: s.gateName, about: s.about, state: s.state }))
    this.lines = [foldedLine({ ...(goodFold(account) ? { account, faded, strange } : { account: null }), silent: goodFold(account) ? missingHeadings(account) : [], find: this.canRead && this.byName.has('results__find'), facts: this.kept.facts, done, said: this.kept.said, skills: this.kept.skills }, this.room), ...keep]
    this.lean = before - talkSize(this.lines) < this.room.most * 0.1
    return null
  }
}

/** All finish before a fault is passed on, so nothing of this run is still at work when the job is run again. */
async function together<T>(work: ReadonlyArray<Promise<T>>): Promise<T[]> {
  const all = await Promise.allSettled(work)
  return all.map((x) => { if (x.status === 'rejected') throw x.reason; return x.value })
}

/** What a person's own no looks like in the steps. */
const REFUSED: ReadonlySet<string> = new Set(['rejected', 'said-no', 'no-web-now'])
const hasEffect = (s: Step): boolean => s.risk !== 'R' && !/^(?:plan|memory|person|team|standing)\./.test(s.gateName)
/** The person reads the answer while a card is open: it must not sound finished. */
const unopenedLine = (what: readonly string[]): string => `Not opened, because it needed a yes and nobody answered: ${what.slice(0, 5).join('; ')}${what.length > 5 ? ` and ${what.length - 5} more` : ''}.`
const waitsLine = (n: number): string | null => (n === 0 ? null : n === 1 ? 'One thing still waits for your yes. It is not done yet.' : `${n} things still wait for your yes. They are not done yet.`)
const oneLine = (s: Step): string => `${s.gateName} ${s.about}: ${s.state}${s.why && s.state !== 'done' ? ` (${s.why})` : ''}`

/** What stays undone, or was claimed without being so, is said by the program, whatever the model wrote. */
function withNotDone(text: string, open: readonly string[], wrong: readonly string[], count: string | null = null): string {
  const missing = open.filter((o) => !text.includes(o))
  return `${text}${missing.length > 0 ? `\n\nNot done:\n${missing.map((o) => `- ${o}`).join('\n')}` : ''}${wrong.length > 0 ? `\n\nForge's check: ${wrong.join('; ')}.` : ''}${count ? `\n\n${count}` : ''}`
}

/** A guess nobody confirmed reaches the person as a guess, whatever the model wrote. */
const assumedLine = (rows: readonly string[]): string | null => (rows.length > 0 ? `Taken for true while working, because nobody could answer it:\n${rows.map((r) => `- ${r}`).join('\n')}` : null)

/** Pages the person typed. A long pasted text full of links is not a list of things to read. */
const pagesIn = (text: string): Thing[] => (text.length > 1500 ? [] : typedAddresses(text).slice(0, 10).map((a) => ({ id: a, name: a, kind: 'page' })))

const notAnswered = (said: DoorAnswer & { ok: false }): EngineResult => (said.why === 'model-away' ? { state: 'later', why: 'model-away' } : { state: 'blocked', why: said.why, message: said.message })

/**
 * Refusals about the moment, not about the action. They are not stored, so a second run could get another answer:
 * the run must end here instead of telling the model about it.
 */
const isJobStop = (a: GateAnswer): boolean => a.status === 'refused' && (/^(job|ticket)-/.test(a.why) || a.why === 'switched-off' || a.why === 'stopped')
const NOT_BEGUN: GateAnswer & { status: 'refused' } = { status: 'refused', actionId: null, why: 'not-begun', message: 'Not done: the job stopped before this, and something new was written since. Read it, then decide again.' }
const outOfSteps = (r: EngineResult): boolean => r.state === 'blocked' && r.why === 'job-out-of-steps'
const jobStopped = (got: GateAnswer): EngineResult => ({ state: 'blocked', why: got.status === 'refused' ? got.why : got.status, message: got.status === 'refused' ? got.message : 'The job was stopped.' })
export { REASONS }
