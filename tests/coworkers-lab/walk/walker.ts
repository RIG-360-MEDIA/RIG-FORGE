// Walks the numbered list of everything a person can do, on the real page, line by line. A line that fails names its
// number. A button, box or place to drop something that no line used makes the walk fail too.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { BrowserContext, Locator, Page } from '@playwright/test'

import type { Query } from '../../../lib/coworkers/db'
import { WalkApp, type Who } from './app'
import { controlAt, LAST_DAY, nameOf, usedBy, type PageCode, type Place, type Way } from './controls'
import type { Play } from './model-place'
import { TELL } from './watch'

export interface Line {
  /** Its number. It never changes and is never given to something else. */
  n: string
  /** The way there. */
  way: string
  /** What the person does. */
  act: string
  /** What must be on the screen then, or must have happened. */
  must: string
  /** The part of the page it needs. A branch without that part waits for its builder: that is no fault. */
  needs?: string
  /** Only for a page that does not have this part yet. */
  until?: string
  /** Starts from a freshly opened page by itself, so it can go on after a line before it failed. */
  fresh?: true
  go: (s: Stage) => Promise<void>
}
export interface Scene { id: string; title: string; who: Who; needs?: string; plays?: (key: string) => Play[]; /** Set up by hand, not walked. */ before?: (s: Stage) => Promise<void>; lines: Line[] }
export type State = 'ok' | 'failed' | 'not reached' | 'waits'
export interface LineResult { n: string; scene: string; way: string; act: string; must: string; state: State; why: string; used: string[] }
export interface WalkResult { lines: LineResult[]; /** In the code of the page, used by no line. */ unused: string[]; /** Buttons with a fixed name that were seen but never pressed. */ untried: string[]; troubles: string[]; ok: boolean }

/** One of many alike: trying one is enough. Each with its reason. */
const ONE_IS_ENOUGH: ReadonlyArray<[RegExp, string]> = [
  [/css\.idea/, 'ideas for a first message: each only puts its words into the box'],
  [/css\.day/, 'the seven days of the week'],
  [/title=\{c\.does\}/, 'the coworkers at the left: each opens a new job with that one'],
]
/** In the page, but cannot come on the screen before the core gives it. */
const NOT_YET: ReadonlyArray<[RegExp, string]> = [[/value=\{d\.endsOn\}/, LAST_DAY]]

/** A part is a file of the page, or words that stand in its code. */
const there = (code: PageCode, part: string): boolean => code.files.has(part) || code.words.has(part)

export class Stage {
  page!: Page
  ctx!: BrowserContext
  readonly q: Query
  current: string | null = null
  readonly used = new Map<string, Set<string>>()
  readonly pressed = new Map<string, Set<string>>()
  readonly seen = new Map<string, Set<string>>()
  private readonly others = new Map<Who, { page: Page; ctx: BrowserContext }>()
  constructor(readonly app: WalkApp, readonly firm: string, readonly who: Who, private readonly code: PageCode) { this.q = app.t.q }

  has(file: string): boolean { return there(this.code, file) }
  get me(): string { return `${this.firm}-${this.who}` }
  id(name: string): string { return `${this.firm}-${name}` }

  private saw = (json: string): void => {
    if (this.current === null) return
    const e = JSON.parse(json) as { event: string; places: Place[]; name: string }
    const hit = usedBy(this.code.controls, e.event, e.places)
    if (!hit) return
    const key = nameOf(hit.control, hit.way)
    this.used.set(key, (this.used.get(key) ?? new Set()).add(this.current))
    if (hit.way === 'press') this.pressed.set(key, (this.pressed.get(key) ?? new Set()).add(e.name))
  }
  async signIn(): Promise<void> { const s = await this.app.signIn(this.firm, this.who, this.saw, TELL); this.page = s.page; this.ctx = s.ctx }
  /** Another person of the same firm, on their own computer. */
  async as(who: Who): Promise<Page> {
    const had = this.others.get(who) ?? await this.app.signIn(this.firm, who, this.saw, TELL)
    this.others.set(who, had)
    return had.page
  }
  /** What stands on the page now, so a button nobody tried is found. */
  async look(): Promise<void> {
    for (const p of [this.page, ...[...this.others.values()].map((o) => o.page)]) {
      const list = await p.evaluate(`window.walkShown ? window.walkShown() : []`).catch(() => []) as Array<Place & { name: string }>
      for (const x of list) { const c = controlAt(this.code.controls, x); if (c?.ways.includes('press')) { const key = nameOf(c, 'press'); this.seen.set(key, (this.seen.get(key) ?? new Set()).add(x.name)) } }
    }
  }
  async close(): Promise<void> { for (const c of [this.ctx, ...[...this.others.values()].map((o) => o.ctx)]) await c?.close().catch(() => {}) }
  pages(): Page[] { return [this.page, ...[...this.others.values()].map((o) => o.page)].filter(Boolean) }

  // What a line needs again and again.
  async open(page = this.page, query = ''): Promise<void> {
    await page.goto(`${this.app.origin}/dashboard/coworkers${query}`)
    // On a phone the list is there but closed.
    await page.getByRole('group', { name: 'Your team', includeHidden: true }).getByRole('button', { name: 'Head', includeHidden: true }).waitFor({ state: 'attached' })
  }
  get box(): Locator { return this.page.getByLabel('What should get done?') }
  get talk(): Locator { return this.page.getByLabel('Conversation', { exact: true }) }
  part(name: string, page = this.page): Locator { return page.getByRole('region', { name, exact: true }) }
  button(name: string | RegExp, inside: Page | Locator = this.page): Locator { return inside.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name }) }
  async begin(goal: string, mate?: string, page = this.page): Promise<void> {
    await this.open(page)
    if (mate) await page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: mate }).click()
    await page.getByLabel('What should get done?').fill(goal)
    await page.getByRole('button', { name: 'Send message' }).click()
    await page.getByLabel('Conversation', { exact: true }).getByText(goal).first().waitFor()
  }
  async until(what: string, ok: () => Promise<boolean>, ms = 30_000): Promise<void> {
    for (const end = Date.now() + ms; !(await ok());) { if (Date.now() > end) throw new Error(`waited in vain: ${what}`); await new Promise((r) => setTimeout(r, 150)) }
  }
  /** The job with this word in its request. */
  async job(word: string): Promise<{ id: string; status: string; coworkerId: string; modelId: string; projectId: string | null }> {
    const [j] = await this.q<{ id: string; status: string; coworkerId: string; modelId: string; projectId: string | null }>(`SELECT "id","status","coworkerId","modelId","projectId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "parentJobId" IS NULL AND "goal" LIKE $2 ORDER BY "createdAt" DESC LIMIT 1`, this.firm, `%${word}%`)
    if (!j) throw new Error(`there is no job with "${word}"`)
    return j
  }
  /** Says yes to the next "are you sure?" of the browser. */
  sure(page = this.page): void { page.once('dialog', (d) => void d.accept()) }
}

/**
 * The box with these exact words in front of it. A label around a box also holds what is written in it, or all choices of
 * a list, so asking for the label word for word would miss a box that is not empty.
 */
export const field = (inside: Page | Locator, name: string): Locator => inside.locator(`xpath=.//label[normalize-space(text()[1])="${name}"]//*[self::input or self::select or self::textarea]`).or(inside.getByLabel(name, { exact: true })).first()

const short = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/\u001b\[\d+m/g, '').split('\n').filter((l) => l.trim() !== '').slice(0, 6).join(' | ').slice(0, 700)

async function walkScene(app: WalkApp, code: PageCode, scene: Scene, shots: string | null): Promise<{ stage: Stage; lines: LineResult[] }> {
  const stage = new Stage(app, `w-${scene.id.toLowerCase()}`, scene.who, code)
  const lines: LineResult[] = []
  const put = (l: Line, state: State, why = ''): void => { lines.push({ n: l.n, scene: scene.title, way: l.way, act: l.act, must: l.must, state, why, used: [] }) }
  if (scene.needs && !there(code, scene.needs)) { for (const l of scene.lines) put(l, 'waits', scene.needs); return { stage, lines } }
  let broken: string | null = null
  try { await stage.signIn(); await scene.before?.(stage) } catch (e) { broken = `the scene could not begin: ${short(e)}` }
  for (const l of scene.lines) {
    if (l.needs && !there(code, l.needs)) { put(l, 'waits', l.needs); continue }
    if (l.until && there(code, l.until)) continue
    if (broken !== null && !(l.fresh && stage.page)) { put(l, 'not reached', broken); continue }
    stage.current = l.n
    if (l.fresh) await stage.page.setViewportSize({ width: 1280, height: 900 })
    try {
      await l.go(stage)
      await stage.look()
      put(l, 'ok')
      broken = null
    } catch (e) {
      const wait = await app.answersIn()
      put(l, 'failed', `${short(e)}${wait > 5 ? ` (THE APP ITSELF WAS SLOW: ${wait.toFixed(0)} s for the smallest answer)` : ''}`)
      broken = `after ${l.n}`
      if (shots) for (const [i, p] of stage.pages().entries()) await p.screenshot({ path: path.join(shots, `walk-${l.n}-${i}.png`) }).catch(() => {})
    }
    stage.current = null
  }
  await stage.close()
  return { stage, lines }
}

const gather = (maps: ReadonlyArray<Map<string, Set<string>>>): Map<string, Set<string>> => { const all = new Map<string, Set<string>>(); for (const m of maps) for (const [k, v] of m) all.set(k, new Set([...(all.get(k) ?? []), ...v])); return all }

/** What the lines did not touch. Only counted when no line failed before it could get there. */
export function gaps(code: PageCode, used: ReadonlyMap<string, ReadonlySet<string>>, seen: ReadonlyMap<string, ReadonlySet<string>>, pressed: ReadonlyMap<string, ReadonlySet<string>>): { unused: string[]; untried: string[] } {
  const all = code.controls.flatMap((c) => c.ways.map((w: Way) => nameOf(c, w)))
  const unused = all.filter((k) => !used.has(k) && !NOT_YET.some(([r, part]) => r.test(k) && !code.files.has(part)))
  const untried = [...seen].flatMap(([k, names]) => {
    const fixed = [...names].filter((n) => code.words.has(n))
    if (names.size < 2 || !used.has(k) || ONE_IS_ENOUGH.some(([r]) => r.test(k))) return []
    return fixed.filter((n) => !pressed.get(k)?.has(n)).map((n) => `"${n}" (${k.slice(0, k.indexOf(' '))})`)
  })
  return { unused, untried }
}

export async function walk(o: { scenes: readonly Scene[]; code: PageCode; port: number; shots: string | null; atOnce: number; say?: (line: string) => void }): Promise<WalkResult> {
  const app = new WalkApp(o.port, o.scenes.map((s) => `w-${s.id.toLowerCase()}`))
  if (o.shots) mkdirSync(o.shots, { recursive: true })
  const done: Array<{ stage: Stage; lines: LineResult[] }> = []
  try {
    await app.start()
    for (const s of o.scenes) app.model.add(s.plays?.(s.id) ?? [])
    const first = new Stage(app, `w-${o.scenes[0]!.id.toLowerCase()}`, 'asha', o.code)
    await first.signIn()
    await app.warm(first.page)
    await first.close()
    const left = [...o.scenes]
    await Promise.all(Array.from({ length: o.atOnce }, async () => {
      for (let s = left.shift(); s; s = left.shift()) {
        const from = Date.now()
        const r = await walkScene(app, o.code, s, o.shots)
        done.push(r)
        o.say?.(`${s.id} ${s.title}: ${r.lines.filter((l) => l.state === 'ok').length} of ${r.lines.length} (${Math.round((Date.now() - from) / 1000)} s)`)
      }
    }))
    const [used, seen, pressed] = [gather(done.map((d) => d.stage.used)), gather(done.map((d) => d.stage.seen)), gather(done.map((d) => d.stage.pressed))]
    const order = new Map(o.scenes.flatMap((s) => s.lines.map((l, i): [string, number] => [l.n, o.scenes.indexOf(s) * 100 + i])))
    const lines = done.flatMap((d) => d.lines).sort((a, b) => order.get(a.n)! - order.get(b.n)!).map((l) => ({ ...l, used: [...used].filter(([, n]) => n.has(l.n)).map(([k]) => k.slice(0, k.indexOf(' ', k.indexOf(' ') + 1))) }))
    const g = gaps(o.code, used, seen, pressed)
    const troubles = [...app.model.troubles, ...(app.log.match(/"what":"(?:problem|crashed)"[^\n]*/g) ?? [])]
    return { lines, ...g, troubles, ok: lines.every((l) => l.state === 'ok' || l.state === 'waits') && g.unused.length === 0 && g.untried.length === 0 && troubles.length === 0 }
  } finally {
    if (o.shots) writeFileSync(path.join(o.shots, 'app-log.txt'), `${app.slowText()}\n${app.log}`)
    await app.stop()
  }
}
