/**
 * Which of its tools a coworker sees at a step. A model that sees many tools, or two that look alike, picks badly, and a
 * tool that is not in sight is not used for something a web page asks for. So a coworker begins with the few it needs most
 * and opens a group when it wants more. This is only about what is shown: the gate still checks every call against the full
 * list. Everything here follows from the talk, so a second run of a job shows the same.
 */
export interface ShelfTool { gateName: string }
export interface Shelf {
  /** `tool.action` names seen from the start. */
  first: readonly string[]
  /** What each group is for, and how its own coworker works with it. */
  about: Readonly<Record<string, { about: string; how?: string }>>
  /** The model's own number, when its list says one. */
  start?: number
}

/** For models up to about 40 billion numbers. Bigger ones carry 30, set in the model list. */
export const SHOWN_AT_START = 15
/** Room for one more group on top. */
const MORE = 6
/** And for what was asked for together in one message: closing one of these before it was used would send the coworker in a circle. */
const TOGETHER = 6
export const OPEN_TOOL = 'tools.open'
/** The list of groups grows with every tool that is added. Longer than this it says less about each group, but still names every one. */
export const MOST_OPENER = 12_000
const SHORT_ABOUT = 60

/** Shown only once there is a reason for them. */
export const LATER = ['person.withdraw', 'plan.tick', 'team.again', 'team.tell', 'team.stop', 'results.read', 'results.find'] as const
/** Always in sight: how it works with the person and the plan. */
const ALWAYS = ['plan.set', 'person.ask', 'person.help', 'team.question', 'standing.notes', 'standing.wording', 'library.next', 'library.write']

/** `shorter`: the same tool with fewer words about it. */
export interface ShelfRoom<T> { most: number; sizeOf: (t: T) => number; shorter: (t: T) => T }

/** Rare tools of a big group stand apart: they would crowd out what is needed on every page. */
const APART: Readonly<Record<string, { tools: readonly string[]; about: string }>> = {
  'site-picture': { tools: ['site.see', 'site.point', 'site.pressat'], about: 'for a map, a plan or a button on a website that is only drawn: take a picture of the page, find a place in it, press there' },
}
const groupOf = (gateName: string): string => Object.keys(APART).find((g) => APART[g]!.tools.includes(gateName)) ?? gateName.slice(0, gateName.indexOf('.'))

export class ToolShelf<T extends ShelfTool> {
  /** What is put away at the start, by group. Empty when everything fits: then there is nothing to open. */
  readonly groups: ReadonlyMap<string, readonly T[]>
  private readonly first: readonly T[]
  private readonly added: T[] = []
  /** Open groups, in the order they were opened, so the list moves as little as it can. */
  private open: string[] = []
  private readonly usedAt = new Map<string, number>()
  private uses = 0
  /** Opened in the message at hand, and not used yet. */
  private fresh: Set<string> | null = null
  private readonly most: number

  /** `room`: how much all that is shown may take of what the model can read. A firm's own tools may each bring a long form. */
  constructor(private readonly all: readonly T[], private readonly shelf?: Shelf, private room?: ShelfRoom<T>) {
    const start = shelf?.start ?? SHOWN_AT_START
    this.most = start + MORE
    const later = all.filter((t) => (LATER as readonly string[]).includes(t.gateName))
    const rest = all.filter((t) => !later.includes(t))
    // One place is for the call that ends the job.
    const put = shelf && rest.length + 1 > start ? rest.filter((t) => !shelf.first.includes(t.gateName) && !ALWAYS.includes(t.gateName)) : []
    this.first = rest.filter((t) => !put.includes(t))
    const groups = new Map<string, T[]>()
    for (const t of put) groups.set(groupOf(t.gateName), [...(groups.get(groupOf(t.gateName)) ?? []), t])
    this.groups = groups
    // A set that fits is shown whole.
    if (!shelf || all.length + 1 <= start) this.added.push(...later)
  }

  /** New ones come at the end, so what stands before them stays as it was. */
  get shown(): T[] { return this.fitted().shown }

  private get wanted(): T[] { return [...this.first, ...this.added, ...this.open.flatMap((g) => this.groups.get(g)!)] }
  private sizeOf = (ts: readonly T[]): number => ts.reduce((n, t) => n + this.room!.sizeOf(t), 0)

  /** Too much even with one group: first with fewer words about each, then only as many as fit. The rest can be called by name. */
  private fitted(): { shown: T[]; hidden: T[] } {
    const all = this.wanted
    if (!this.room || this.sizeOf(all) <= this.room.most) return { shown: all, hidden: [] }
    const short = all.map(this.room.shorter)
    if (this.sizeOf(short) <= this.room.most) return { shown: short, hidden: [] }
    const rank = (t: T): number => (ALWAYS.includes(t.gateName) || this.added.includes(t) ? 0 : this.called.has(t.gateName) ? 1 : 2)
    let left = this.room.most
    const fits = new Set<string>()
    for (const [i, t] of [...all.entries()].sort(([i, a], [j, b]) => rank(a) - rank(b) || i - j)) { const size = this.room.sizeOf(short[i]!); if (size <= left) { left -= size; fits.add(t.gateName) } }
    return { shown: short.filter((t) => fits.has(t.gateName)), hidden: all.filter((t) => !fits.has(t.gateName)) }
  }
  private readonly called = new Set<string>()

  /** In reach, but not in sight. */
  get hidden(): string[] { return this.fitted().hidden.map((t) => t.gateName) }

  /** Another model reads more or less at once. */
  setRoom(most: number): void { if (this.room) this.room = { ...this.room, most } }
  get roomFor(): number | null { return this.room?.most ?? null }

  /** The reason for them has come: a plan was made, a result was cut, a helper was asked. */
  need(...names: Array<(typeof LATER)[number]>): void {
    for (const n of names) {
      const t = this.all.find((x) => x.gateName === n)
      if (t && !this.added.includes(t)) this.added.push(t)
    }
  }

  /** The tools of a coworker changed during its job: what was in sight stays in sight, as far as it is still there. */
  carryOn(from: ToolShelf<T>): this {
    this.need(...LATER.filter((n) => from.added.some((t) => t.gateName === n)))
    for (const n of from.called) this.called.add(n)
    for (const g of from.open) if (this.groups.has(g)) this.openGroup(g)
    return this
  }

  private tooBig = (): boolean => this.room !== undefined && this.sizeOf(this.wanted) > this.room.most

  /** The coworker's next message begins. */
  nextMessage(): void { this.fresh = new Set() }

  /** Null when there is no such group. `beside`: it was not opened, because these were opened in the same message and fill the room. */
  openGroup(id: string): { now: T[]; was: boolean; how: string | null; closed: string[]; beside?: string[] } | null {
    const now = this.groups.get(id)
    if (!now) return null
    const was = this.open.includes(id)
    const before = this.open
    if (!was) this.open = [...this.open, id]
    this.usedAt.set(id, ++this.uses)
    const closed: string[] = []
    // Two more places: the call that ends the job and the one that opens groups.
    while ((this.wanted.length + 2 > this.most || this.tooBig()) && this.open.length > 1) {
      const old = this.open.filter((g) => !this.fresh?.has(g) && (g !== id || !this.fresh))
      if (old.length === 0) {
        if (this.wanted.length + 2 <= this.most + TOGETHER && !this.tooBig()) break
        this.open = before
        return { now: [], was: false, how: null, closed: [], beside: [...this.fresh!] }
      }
      const oldest = old.reduce((a, b) => (this.usedAt.get(a)! < this.usedAt.get(b)! ? a : b))
      this.open = this.open.filter((g) => g !== oldest)
      closed.push(oldest)
    }
    this.fresh?.add(id)
    return { now: [...now], was, how: this.shelf?.about[id in APART ? APART[id]!.tools[0]!.split('.')[0]! : id]?.how ?? null, closed }
  }

  /** A call to a tool that is put away works as well, and brings its group into sight. */
  use(t: T): void {
    this.called.add(t.gateName)
    if (this.groups.get(groupOf(t.gateName))?.includes(t)) this.openGroup(groupOf(t.gateName))
  }

  /** The words for the call that opens a group. They change only with the tools or with the model. */
  opener(toModelName: (n: string) => string): { name: string; description: string; parameters: Record<string, unknown> } | null {
    const none = this.hidden
    if (this.groups.size === 0) return null
    const aboutOf = (id: string): string => APART[id]?.about ?? this.shelf?.about[id]?.about ?? id
    const line = ([id, tools]: [string, readonly T[]]): string => `- ${id} (${tools.map((t) => (id in APART ? t.gateName : t.gateName.slice(id.length + 1))).join(', ')}): ${aboutOf(id)}`
    const all = [...this.groups]
    // The names of all groups stand in the choices below as well, so even the shortest list hides none.
    const lists = [() => all.map(line), () => all.map(([id]) => `- ${id}: ${aboutOf(id)}`), () => all.map(([id]) => `- ${id}: ${aboutOf(id).slice(0, SHORT_ABOUT)}`)].map((l) => () => l().join('\n'))
    const list = (lists.find((l) => l().length <= MOST_OPENER) ?? (() => 'There are too many to describe here: choose by the name.'))()
    return {
      name: toModelName(OPEN_TOOL),
      description: `You have more tools than you see here. Open a group to use it from your next step on. If a job needs a tool you do not see, look here before you say it cannot be done.\n${list}${none.length > 0 ? `\nYours too, only not shown because there are too many: ${none.map(toModelName).join(', ')}. Call one by its name.` : ''}`,
      parameters: { type: 'object', additionalProperties: false, required: ['group'], properties: { group: { enum: [...this.groups.keys()] } } },
    }
  }
}
