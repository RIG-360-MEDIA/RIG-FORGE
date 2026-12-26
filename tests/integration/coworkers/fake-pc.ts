// A pretend PC: speaks to the real link like Forge Helper does, and keeps its files in memory. Its rules are those of
// coworkers/windows/Files.cs: exactly the version on the card, nothing written over unless a copy is kept, one by one.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto'

import { CommandSender, Link, requestText, type SignedRequest } from '../../../lib/coworkers/link'
import type { ScreenState } from '../../../lib/coworkers/computers'
import type { TestDb } from './harness'

const der = (k: KeyObject, type: 'spki' | 'pkcs8') => (k.export({ format: 'der', type } as never) as unknown as Buffer).toString('base64')
const pairOf = () => generateKeyPairSync('ec', { namedCurve: 'P-256' })
export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function lines(t: TestDb, now: () => number) {
  const worker = pairOf()
  return {
    link: new Link({ db: t.db, commandKey: der(worker.publicKey, 'spki'), stillHere: async () => true, now }),
    sender: new CommandSender({ db: t.db, privateKey: der(worker.privateKey, 'pkcs8'), now, pollMs: 5 }),
  }
}

interface File { data: string; changed: number }
type Args = Record<string, unknown> & { files?: Array<Record<string, string>>; paths?: string[]; copies?: string[] }
class No extends Error {}

export class FakePc {
  readonly key = pairOf()
  readonly files = new Map<string, File>()
  readonly folders = new Set<string>(['C:\\Work'])
  readonly copies = new Map<string, { path: string; file: File }>()
  readonly parts = new Map<string, Buffer>()
  readonly bin: string[] = []
  /** Its open windows. `near` says which named button is at a place, if any. */
  /** What the PC says about a press at a place, when it is a new enough helper. */
  after: { changed: string; data: string | null } | null = null
  readonly windows = new Map<number, { program: string; title: string; seen: string; jpg: Buffer; drawn: boolean; near: (x: number, y: number) => string | null; /** Where words stand that are only drawn. */ words?: Record<string, Array<{ x: number; y: number }>>; look?: { filled: Record<string, string>; items: unknown[] } }>()
  /** What was really pressed at a place without a name. */
  readonly pressed: Array<{ window: number; x: number; y: number }> = []
  /** Every command it was given, in order. */
  readonly heard: Array<{ what: string; by?: string; args: Args }> = []
  readonly told: Array<{ kept: boolean; stop?: true }> = []
  state: ScreenState = 'open'
  version: number | null = 4
  /** What it adds to an answer though it must not. */
  tellsMore: Record<string, unknown> = {}
  /** A list with at least this many files takes long: it goes on when `goOn` is called. */
  longFrom = Infinity
  /** Does the next change, and then the answer gets lost. */
  loses = ''
  /** What happens on the PC before Forge looks how it went. */
  whenLost: () => void = () => undefined
  /** Says "I have begun" also when it was only asked to look. */
  dawdles = false
  private n = 0
  private id = ''
  private session = ''
  private going = false
  private readonly waiting: Array<{ id: string; what: string; args: Args; of: number; stop: boolean }> = []
  private time = 1000
  constructor(readonly link: Link, readonly name = 'Office PC', readonly kind: 'windows' | 'chrome' = 'windows') {}

  private turn: Promise<unknown> = Promise.resolve()
  /** One request after the other: a number that comes late is refused. */
  private inTurn<T>(send: () => Promise<T>): Promise<T> { const r = this.turn.then(send); this.turn = r.catch(() => undefined); return r }
  private req(path: string, body: unknown = {}): SignedRequest {
    const r = { computerId: this.id, counter: ++this.n, path, body: JSON.stringify(body) }
    return { ...r, signature: sign('sha256', Buffer.from(requestText(r)), { key: this.key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') }
  }
  async connect(who: { orgId: string; userId: string }): Promise<this> {
    const p = await this.link.pair({ code: (await this.link.beginPairing(who)).code, kind: this.kind, name: this.name, publicKey: der(this.key.publicKey, 'spki') })
    assert.ok(p.ok)
    this.id = p.computerId
    await this.hello()
    return this
  }
  get computerId(): string { return this.id }
  /** A new link, as after a restart of the helper. */
  async hello(): Promise<void> {
    await this.inTurn(async () => {
      const h = await this.link.hello(this.req('hello', this.version === null ? {} : { version: this.version, programs: ['notepad'], folders: ['Work'] }))
      assert.ok(h)
      this.session = h.session
    })
  }
  put(path: string, data: string): string { this.files.set(path, { data, changed: ++this.time }); return this.seen(path) }
  seen(path: string): string { const f = this.files.get(path); return f ? `${f.data.length}-${f.changed}` : this.folders.has(path) ? 'folder' : '' }
  /** The whole disk, for "just as it was". */
  all(): Record<string, string> { return Object.fromEntries([...[...this.files].map(([p, f]) => [p, `${f.data}@${f.changed}`] as const), ...[...this.folders].map((f) => [f, 'folder'] as const)].sort(([a], [b]) => a.localeCompare(b))) }

  private ended: Promise<void> = Promise.resolve()
  start(): void { this.going = true; this.ended = this.loop() }
  /** Off. Also the request that was on its way has ended then. */
  async stop(): Promise<void> { this.going = false; await this.ended }
  /** One round trip, so that the state is told also when nothing is asked. */
  async poll(): Promise<void> {
    const got = await this.inTurn(() => this.link.next(this.req('next', { session: this.session, state: this.state }), this.session))
    if (got?.command) await this.do(got.command.body)
  }
  private async loop(): Promise<void> { while (this.going) { await this.poll().catch(() => undefined); await pause(5) } }
  private async tell(id: string, status: 'done' | 'failed' | 'unsure' | 'going', result: unknown): Promise<void> {
    const r = await this.inTurn(() => this.link.result(this.req('result'), this.session, id, { status, result }))
    if (r) this.told.push({ kept: r.kept, ...(r.stop ? { stop: true as const } : {}) })
    const w = this.waiting.find((x) => x.id === id)
    if (r?.stop && w) w.stop = true
  }
  private async do(body: string): Promise<void> {
    const c = JSON.parse(body) as { id: string; what: string; args: Args; by?: string }
    this.heard.push({ what: c.what, args: c.args, ...(c.by ? { by: c.by } : {}) })
    if ((c.args.files?.length ?? 0) >= this.longFrom) {
      this.waiting.push({ id: c.id, what: c.what, args: c.args, of: c.args.files!.length, stop: false })
      return this.tell(c.id, 'going', { done: 0, of: c.args.files!.length })
    }
    if (this.dawdles) await this.tell(c.id, 'going', { done: 0, of: 1 })
    await this.finish(c.id, c.what, c.args)
  }
  private async finish(id: string, what: string, args: Args, stop = false): Promise<void> {
    try {
      const out = this.carry(what, args, stop)
      const lost = this.loses === what
      if (lost) { this.loses = ''; this.whenLost() }
      await (lost ? this.tell(id, 'unsure', { why: 'link-lost' }) : this.tell(id, 'done', out))
    } catch (e) { if (!(e instanceof No)) throw e; await this.tell(id, 'failed', { why: e.message }) }
  }
  /** Half way: Forge hears how far it is. */
  async far(done: number): Promise<void> { for (const w of this.waiting) await this.tell(w.id, 'going', { done, of: w.of }) }
  /** It was taken off the PC in the middle: the end is never told. */
  forget(): void { this.waiting.length = 0 }
  async goOn(): Promise<void> { for (const w of this.waiting.splice(0)) await this.finish(w.id, w.what, w.args, w.stop) }
  /** The helper was closed in the middle: it says so over the new link. */
  async cutOff(): Promise<void> { await this.hello(); for (const w of this.waiting.splice(0)) await this.tell(w.id, 'unsure', { why: 'helper-was-restarted', done: 1, of: w.of }) }

  private same(p: string, seen: string): File {
    const f = this.files.get(p)
    if (!f) throw new No('no-such-file')
    if (this.seen(p) !== seen) throw new No('file-changed')
    return f
  }
  private free(p: string): void {
    if (!this.folders.has(p.slice(0, p.lastIndexOf('\\')))) throw new No('no-such-folder')
    if (this.files.has(p) || this.folders.has(p)) throw new No('name-is-taken')
  }
  private keep(p: string): string { const id = randomUUID().replaceAll('-', ''); this.copies.set(id, { path: p, file: { ...this.files.get(p)! } }); return id }
  private whole(a: Args): string {
    const b = this.parts.get(String(a.id))
    this.parts.delete(String(a.id))
    if (!b || createHash('sha256').update(b).digest('hex') !== a.sha256) throw new No('file-changed')
    return b.toString()
  }
  private many(a: Args, stop: boolean, one: (x: Record<string, string>) => void): unknown {
    const notDone: Array<{ number: number; why: string }> = []
    a.files!.forEach((x, i) => { try { if (stop) throw new No('stopped-by-person'); one(x) } catch (e) { if (!(e instanceof No)) throw e; notDone.push({ number: i + 1, why: e.message }) } })
    if (notDone.length === a.files!.length) throw new No(notDone[0]!.why)
    return { done: a.files!.length - notDone.length, notDone }
  }
  private move(from: string, to: string, seen: string): void { const f = this.same(from, seen); this.free(to); this.files.set(to, f); this.files.delete(from) }
  private away(p: string, seen: string): void { this.same(p, seen); this.files.delete(p); this.bin.push(p) }

  private carry(what: string, a: Args, stop: boolean): unknown {
    const path = String(a.path)
    switch (what) {
      case 'pc.list': {
        const inside = (p: string): boolean => p.slice(0, p.lastIndexOf('\\')) === a.folder
        return { folders: [...this.folders].filter(inside), files: [...this.files.keys()].filter(inside).map((p) => ({ path: p, bytes: this.files.get(p)!.data.length, changed: 'x', seen: this.seen(p) })), more: false }
      }
      case 'pc.inside': {
        const words = String(a.words).toLowerCase().split(' ')
        const files = [...this.files].filter(([p, f]) => (a.folder === null || p.startsWith(`${String(a.folder)}\\`)) && words.every((w) => f.data.toLowerCase().includes(w)))
        return { files: files.map(([p, f]) => ({ path: p, bytes: f.data.length, changed: 'x', seen: this.seen(p), parts: f.data.split('\n').map((text, i) => ({ place: `line ${i + 1}`, text })).filter((l) => words.some((w) => l.text.toLowerCase().includes(w))).slice(0, 3), ...this.tellsMore })), more: false, notRead: { pdf: 2, older: 0, away: 0, big: 0, broken: 1 } }
      }
      case 'pc.part': this.parts.set(String(a.id), Buffer.concat([this.parts.get(String(a.id)) ?? Buffer.alloc(0), Buffer.from(String(a.data), 'base64')])); return { kept: 1 }
      case 'pc.save': { const data = this.whole(a); this.free(path); this.put(path, data); return { saved: path, bytes: data.length, ...(this.version === null ? {} : { seen: this.seen(path) }) } }
      case 'pc.replace': { const data = this.whole(a); this.same(path, String(a.seen)); const copy = this.keep(path); this.put(path, data); return { replaced: path, bytes: data.length, seen: this.seen(path), copy, keptUntil: '2027-01-21 10:00' } }
      case 'pc.folder': this.free(path); this.folders.add(path); return { made: path }
      case 'pc.copy': return this.many(a, stop, (x) => { const f = this.same(x.from!, x.seen!); this.free(x.to!); this.files.set(x.to!, { ...f }) })
      case 'pc.move': return this.many(a, stop, (x) => this.move(x.from!, x.to!, x.seen!))
      case 'pc.bin': return this.many(a, stop, (x) => this.away(x.path!, x.seen!))
      case 'pc.now': return { files: a.paths!.map((p) => ({ path: p, seen: this.seen(p), bytes: 0, sha256: a.sums && this.files.has(p) ? createHash('sha256').update(this.files.get(p)!.data).digest('hex') : '' })), copies: a.copies!.filter((c) => this.copies.has(c)).map((c) => ({ copy: c, seen: this.look(this.copies.get(c)!.file) })) }
      case 'pc.kept': return { copies: [...this.copies].filter(([, c]) => a.path === null || c.path === a.path).reverse().map(([copy, c]) => ({ copy, path: c.path, bytes: 1, kept: '2026-12-22 10:00', until: '2027-01-21 10:00', why: 'before it was written over', seen: this.look(c.file) })), more: false }
      case 'pc.back': return this.many(a, stop, (x) => {
        if (x.how === 'move') return this.move(x.path!, x.to!, x.seen!)
        if (x.how === 'bin') return this.away(x.path!, x.seen!)
        if (x.how === 'folder') { if ([...this.files.keys(), ...this.folders].some((p) => p.startsWith(`${x.path}\\`))) throw new No('folder-not-empty'); if (!this.folders.delete(x.path!)) throw new No('no-such-folder'); return }
        const c = this.copies.get(x.copy!)
        if (!c) throw new No('old-version-is-gone')
        this.same(x.path!, x.seen!)
        this.keep(x.path!)
        this.files.set(x.path!, { ...c.file })
      })
      // An older helper: it reads any window, whatever is in it.
      case 'apps.look': { const w = this.windows.get(Number(a.window)); if (!w?.look) throw new No('no-such-window'); return { program: w.program, title: w.title, seen: w.seen, ...w.look } }
      case 'apps.picture': case 'apps.near': case 'apps.find': case 'apps.pressat': {
        const w = this.windows.get(Number(a.window))
        if (!w) throw new No('no-such-window')
        if (/\b(?:sign in|bank)\b/i.test(w.title)) throw new No('private-window')
        const [x, y] = [Number(a.x), Number(a.y)]
        if (what === 'apps.picture') return { program: w.program, title: w.title, seen: w.seen, data: w.jpg.toString('base64'), width: 800, height: 600, drawn: w.drawn }
        if (what === 'apps.find') { if (w.seen !== a.seen) throw new No('window-changed'); return { able: true, places: w.words?.[String(a.text)] ?? [] } }
        if (what === 'apps.near') {
          if (w.seen !== a.seen) throw new No('window-changed')
          const name = w.near(x, y)
          return name ? { key: '3', name, role: 'button', press: 'yes', spot: null } : { key: null, name: null, role: null, press: w.drawn ? 'place' : null, spot: 'p1a2b3c4d' }
        }
        if (!w.drawn) throw new No('not-allowed-in-this-program')
        if (w.program !== a.program || w.title !== a.title || a.spot !== 'p1a2b3c4d') throw new No('not-on-the-card')
        this.pressed.push({ window: Number(a.window), x, y })
        return { pressed: 'a place in the picture', ...(this.after ?? {}) }
      }
      default: throw new No('not-known-here')
    }
  }
  private look = (f: File): string => `${f.data.length}-${f.changed}`
}
