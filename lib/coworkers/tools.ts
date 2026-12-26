/** What a tool must declare before the gate will run it. An action with no valid risk label cannot be registered. */
import { z } from 'zod'

import type { Cover } from './coverage'
import type { Label } from './labels'
import type { RefusalId } from './refusals'
import { shortSchema } from './repair'

/** R read, D draft, C change, S send, X delete. */
export const RISKS = ['R', 'D', 'C', 'S', 'X'] as const
export type Risk = (typeof RISKS)[number]

export interface ToolContext {
  orgId: string
  userId: string
  projectId: string | null
  coworkerId: string
  jobId: string
  actionId: string
  /** Pass to services that can drop a repeated request. */
  idempotencyKey: string
  signal: AbortSignal
  /** How many characters of one result the coworker sees. A part that is longer would lose its end unseen. */
  shown?: number
}

export interface ToolOutcome {
  result: unknown
  /** What the result contains. Missing counts as private. */
  label?: Label
  /** True when the result holds text written by someone outside the firm. Missing counts as true. */
  outsideText?: boolean
  /** A person of this firm has read exactly this text and said yes to it as orders for their coworkers (a skill). The fixed rules still clean it; no model is asked which of its lines give orders, for all of them do. */
  agreed?: true
  /** Whole lines of the result that Forge wrote from its own record: the name of a step and an address, nothing else. No model is asked about them. */
  ownLines?: readonly string[]
  /** Addresses a search returned, which may be opened unchanged later. */
  known?: readonly string[]
  /** Files, emails or pages this step listed or opened, and how far. Counted by the program, never shown to the model as such. */
  cover?: Cover
  /** What the service itself said when it took it, in one line: "Gmail keeps it as 18f3c". The person sees it with the step. */
  proof?: string
  /** What would take this change back, as things stand now. The person may press "Undo"; it is then an action of its own with its own yes. */
  undo?: {
    tool: string; action: string; args: unknown
    /** How this change left the thing. Before the undo runs, `changedSince` of the action that takes it back compares it with how it is then. */
    still?: unknown
  }
}

/** For looking back at an action whose answer got lost. */
export interface LookContext extends ToolContext {
  startedAt: Date
  /** The last look: what still cannot be seen after this long did not happen. */
  last: boolean
}
/** 'part': only some of several. `said`: one plain line, such as which ones are missing. */
export interface LookedBack { happened: 'yes' | 'no' | 'part' | 'unknown'; said?: string }

export interface OutgoingValue {
  kind: 'address' | 'search-words' | 'upload' | 'message'
  value: string
}

/** One line on the card, worked out by code before the person is asked. */
export interface CardNote { kind: 'warn' | 'info'; text: string }
/** `stop`: a certain mistake. Then no card is made, and the coworker hears why. */
export interface Noted { stop?: string; notes: CardNote[]; /** Found out just now: people outside can read it, so it counts as a send. */ outside?: boolean }
export type BeforeContext = Omit<ToolContext, 'actionId' | 'idempotencyKey'> & { now: Date }

export interface ActionDef<A = unknown> {
  risk: Risk
  /** What the model is told about this action. */
  describe?: string
  args: z.ZodType<A>
  /** What comes back. Shown to the model, and checked by the gate after every run. */
  returns?: z.ZodType
  /** One plain line for the approval card and the record. */
  summary: (args: A) => string
  /** True when the effect reaches someone outside the firm. */
  outsideFirm?: (args: A) => boolean
  /** Everything in the request that leaves Forge, including in a "read". */
  outgoing?: (args: A) => readonly OutgoingValue[]
  /** Where it acts, for an admin's narrow allow rule (one folder, one project). */
  place?: (args: A) => string | null
  refuse?: (args: A) => RefusalId | null
  /** While a person waits to see the plan first, only reading runs. 'open' runs too; 'the-plan' is what they say yes to. */
  planFirst?: 'open' | 'the-plan'
  /** After the person agreed: does the new one hold something they have not seen? Then it is shown again. */
  newSince?: (agreed: unknown, next: A) => boolean
  /** A question to the person: it waits for their answer, which becomes the result. */
  waitsForAnswer?: boolean
  /** The answer comes from the coworker that leads the job, not from the person. Only a helper has this. */
  leadAnswers?: boolean
  /** It asks a model, which may have a line in front of it, so it gets five times as long. Only counts for risk R: nothing is changed while it waits. */
  asksModel?: boolean
  /** The coworker's or the program's own bookkeeping, such as ticking the plan. It costs none of the steps a job may take, and runs when they are used up. */
  ownNotes?: true
  /** It takes long text, in which `{{step:t3c0}}` may stand for the whole text of an earlier step. */
  longText?: boolean
  /** Adds what only the program can know, such as the page as it is now. Once, before the question; it is stored with the step. */
  prepare?: (args: A, ctx: ToolContext) => Promise<A>
  /** The part of the details the person reads and judges. Figures nobody read are looked for only there. */
  told?: (args: A) => unknown
  /** A draft that lasts after the job, such as rows in the person's own register. It runs without a card, and the person may still take it back. Only counts for risk D. */
  lasting?: true
  /** What the person should know before they say yes. It only reads, and runs once, before the card is made. */
  before?: (args: A, ctx: BeforeContext) => Promise<Noted>
  /** Details that only say where something stood at that moment, such as the number of a window. Two requests that differ only there are the same. */
  passing?: readonly string[]
  /** Like `passing`, but only after a no: what the window looked like. Once it was done, another look means that it moved on. */
  passingAfterNo?: readonly string[]
  /** The same details a second time are always a mistake, unless the person writes something new: a mail, a form, a post. A function when that hangs on the details. */
  once?: true | ((args: A) => boolean)
  /** A filled form that is sent. Two tools can send the same one, so it has one mark for all of them. */
  form?: (args: A) => { address: string; button: string; values: Readonly<Record<string, string>> } | null
  /** The people a send reaches, when `outgoing` does not show them as mail addresses. */
  toWhom?: (args: A) => readonly string[]
  /** For an action that takes a change back: is the thing still as the coworker left it? Null when it is, else one line about how it is now. */
  changedSince?: (still: unknown, args: A, ctx: ToolContext) => Promise<string | null>
  /** Looks again just before an approved action runs. 'changed' asks the person afresh. */
  recheck?: (args: A, ctx: ToolContext) => Promise<'same' | 'changed'>
  run: (args: A, ctx: ToolContext) => Promise<ToolOutcome>
  /** Did it happen after all? Asked when the answer got lost. It only reads. Every C, S and X action has this, or says why not. */
  check?: (args: A, ctx: LookContext) => Promise<LookedBack>
  cannotCheck?: string
  /** The PC went on after its first answer: makes the outcome out of what it said at the end. It may throw. */
  late?: (args: A, said: unknown) => ToolOutcome
}

export interface ToolDef {
  id: string
  name: string
  /** One line for a coworker that has it put away: what it is for. */
  about?: string
  /** There is one browser window or one PC behind it, so even its reads go one after the other. */
  oneAtATime?: boolean
  actions: Readonly<Record<string, ActionDef<never>>>
}

/** Thrown by a tool when it is certain the action did NOT happen. Any other error leaves a change or send "not sure". */
export class NotDoneError extends Error {
  override readonly name = 'NotDoneError'
}

/** The person's PC goes on with it. The step stays open and the job sleeps; its end is taken up when it comes (`finishLate` in gate.ts). */
export class StillGoing extends Error {
  override readonly name = 'StillGoing'
}

export function defineAction<A>(def: ActionDef<A>): ActionDef<never> {
  return def as unknown as ActionDef<never>
}

/** The tool answered with a fault in its own words. They are outside text: the coworker sees them as data. `keep` is for the tool itself, never for the model. */
export class ToolSaid extends Error {
  override readonly name = 'ToolSaid'
  constructor(readonly happened: 'no' | 'not-sure', readonly said: string, readonly keep: unknown = null) { super('tool-said') }
}

const NAME = /^[a-z][a-z0-9_-]{0,63}$/

export class ToolRegistry {
  private readonly tools: ReadonlyMap<string, ToolDef>

  constructor(defs: readonly ToolDef[]) {
    const map = new Map<string, ToolDef>()
    for (const t of defs) {
      if (!NAME.test(t.id)) throw new Error(`bad tool name: ${t.id}`)
      if (map.has(t.id)) throw new Error(`tool registered twice: ${t.id}`)
      for (const [name, a] of Object.entries(t.actions)) {
        if (!NAME.test(name)) throw new Error(`bad action name: ${t.id}.${name}`)
        if (!(RISKS as readonly unknown[]).includes(a.risk)) throw new Error(`action has no risk label: ${t.id}.${name}`)
      }
      map.set(t.id, t)
    }
    this.tools = map
  }

  find(tool: string, action: string): ActionDef<unknown> | null {
    const t = this.tools.get(tool)
    if (!t || !Object.prototype.hasOwnProperty.call(t.actions, action)) return null
    return t.actions[action] as unknown as ActionDef<unknown>
  }

  isOneAtATime(tool: string): boolean {
    return this.tools.get(tool)?.oneAtATime ?? false
  }

  /** What people call it. */
  titleOf(tool: string): string {
    return this.tools.get(tool)?.name ?? tool
  }

  list(): readonly ToolDef[] {
    return [...this.tools.values()]
  }
}

/** The same definition the gate checks is what the model is shown, so the two can never drift apart. */
export function toolsForModel(registry: ToolRegistry, names: readonly string[]): Array<{ gateName: string; description: string; parameters: Record<string, unknown>; risk: Risk; sideBySide: boolean; title: string }> {
  return names.map((gateName) => {
    const [tool = '', action = ''] = gateName.split('.')
    const def = registry.find(tool, action)
    if (!def) throw new Error(`no such action: ${gateName}`)
    const asks = def.risk === 'S' || def.risk === 'X' ? ' Forge asks the person before this happens.' : ''
    const { $schema: _unused, ...parameters } = z.toJSONSchema(def.args, { io: 'input' }) as Record<string, unknown>
    const long = def.longText ? ' {{step:t3c0}} in a text stands for the whole text of that step: use it instead of writing a long text again.' : ''
    const gives = def.returns && !def.waitsForAnswer ? ` Gives ${shortSchema(z.toJSONSchema(def.returns, { io: 'output' }) as Record<string, unknown>)}.` : ''
    return { gateName, description: `${def.describe ?? gateName}${long}${asks}${gives}`, parameters, risk: def.risk, sideBySide: def.risk === 'R' && !registry.isOneAtATime(tool), title: registry.titleOf(tool) }
  })
}
