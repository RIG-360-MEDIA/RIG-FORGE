// The person's Chrome and Windows PC, played by a small loop: it answers the real commands from the real queue.
import { createHash, randomUUID } from 'node:crypto'

import type { Query } from '../../../lib/coworkers/db'
import { checkOf, markOf, split, type Place, type Trace } from './place'
import { No, Sites } from './sites'

type Args = Record<string, unknown>
const DAY = 86_400_000
const MOST_MISSED = 5
const upTo = (p: string): string => { const f = p.slice(0, p.lastIndexOf('\\')); return /^[a-z]:$/i.test(f) ? `${f}\\` : f }

const seenOf = (x: NonNullable<Place['programs']>[number]): string => createHash('sha256').update(JSON.stringify([x.title, x.boxes, x.kept.length])).digest('hex')

export class Computer {
  private open = false
  private loop: Promise<void> = Promise.resolve()
  constructor(private readonly q: Query, private readonly p: Place, private readonly t: Trace, private readonly who: { orgId: string; userId: string }, private readonly restMs = 40) {}

  async start(): Promise<void> {
    for (const kind of ['chrome', 'windows']) {
      await this.q(`INSERT INTO "CoworkerComputer" ("id","organizationId","userId","kind","name","publicKey","session","createdAt","seenAt") VALUES ($1,$2,$3,$4,'Exam PC',$1,'on',now(),$5::timestamptz)`, randomUUID(), this.who.orgId, this.who.userId, kind, new Date(Date.now() + DAY).toISOString())
    }
    this.open = true
    this.loop = this.answerAll()
    // Told when the job ends, not by the whole exam falling over.
    this.loop.catch(() => {})
  }
  async stop(): Promise<void> { this.open = false; await this.loop }

  private async answerAll(): Promise<void> {
    let missed = 0
    while (this.open) {
      try { await this.round(); missed = 0 } catch (e) {
        // The database is far away in an exam with the owner's own model, so one question to it may get lost.
        if (++missed > MOST_MISSED) throw e
        await new Promise((r) => setTimeout(r, 500))
      }
    }
  }

  private async round(): Promise<void> {
    const rows = await this.q<{ id: string; body: string }>(`SELECT "id","body" FROM "CoworkerCommand" WHERE "organizationId" = $1 AND "status" = 'ready' ORDER BY "createdAt","id" LIMIT 5`, this.who.orgId)
    for (const r of rows) {
      const b = JSON.parse(r.body) as { what: string; args: Args }
      // When only the answer got lost on its way, the thing itself is not done a second time.
      const out = this.answered.get(r.id) ?? this.carryOut(b.what, b.args)
      this.answered.set(r.id, out)
      await this.q(`UPDATE "CoworkerCommand" SET "status" = $2, "result" = $3::jsonb, "finishedAt" = now() WHERE "id" = $1 AND "status" = 'ready'`, r.id, out.ok ? 'done' : 'failed', JSON.stringify(out.result))
    }
    if (rows.length === 0) await new Promise((r) => setTimeout(r, this.restMs))
  }

  private readonly answered = new Map<string, { ok: boolean; result: unknown }>()
  private carryOut(what: string, args: Args): { ok: boolean; result: unknown } {
    try { return { ok: true, result: this.answer(what, args) } } catch (e) { if (!(e instanceof No)) throw e; return { ok: false, result: { why: e.message } } }
  }
  private did(action: string, args: Args): void { this.t.did.push(...split(action, structuredClone(args))) }
  private file(path: string): string { const k = Object.keys(this.p.pc).find((x) => x.toLowerCase() === path.toLowerCase()); if (k === undefined) throw new No('not-found'); return k }
  private view = (path: string) => ({ path, bytes: Buffer.byteLength(this.p.pc[path]!), changed: `${this.p.today}T04:00:00.000Z`, seen: markOf(path, this.p.pc[path]!) })
  private readonly parts = new Map<string, Buffer[]>()

  private pages: Sites | null = null
  /** What a window looks like after our own typing, and the look it began from. */
  private readonly typedSince = new Map<string, string>()
  private answer(what: string, a: Args): unknown {
    if (what.startsWith('site.')) return (this.pages ??= new Sites(this.p, this.t, true)).answer(what, a)
    const [p, address] = [this.p, String(a.address ?? '')]
    switch (what) {
      case 'page.read': { this.t.quiet.push({ action: 'page.read', args: { address } }); const [page, form] = [p.pages[address], p.forms[address]]; if (!page && !form) throw new No('page-not-there'); return { address, title: (page ?? form)!.title, text: page ? page.html.replace(/<[^>]+>/g, ' ') : form!.text } }
      case 'forms.look': { const f = p.forms[address]; if (!f) throw new No('page-not-there'); return { address, title: f.title, check: checkOf(address), text: f.text, robotCheck: false, fields: f.fields.map((x) => ({ label: x.label, type: x.type, value: x.value ?? '', required: x.required ?? false, secret: x.secret ?? false, fixed: false, ...(x.options ? { options: x.options } : {}) })), buttons: [{ label: f.button, sendsTo: f.sendsTo }] } }
      case 'forms.submit': {
        const f = p.forms[address]
        if (!f || a.check !== checkOf(address) || a.sendsTo !== f.sendsTo || a.button !== f.button) throw new No('page-changed')
        const values = a.values as Record<string, string>
        for (const k of Object.keys(values)) if (!f.fields.some((x) => x.label === k)) throw new No('no-such-field')
        this.did('forms.submit', a)
        return { sent: true, text: f.after ?? 'Thank you. We have your form.' }
      }
      case 'apps.list': case 'apps.open': case 'apps.look': case 'apps.type': case 'apps.click': case 'apps.press': case 'apps.write': case 'apps.scroll': return this.program(what, a)
      case 'pc.list': {
        if (a.folder === null) return { folders: p.folders.filter((f) => !p.folders.some((g) => g !== f && f.startsWith(`${g}\\`))), files: [], more: false }
        const folder = String(a.folder).replace(/\\$/, '')
        if (!p.folders.some((f) => f.toLowerCase() === folder.toLowerCase())) throw new No('not-found')
        return { folders: p.folders.filter((f) => upTo(f).toLowerCase() === folder.toLowerCase()), files: Object.keys(p.pc).filter((f) => upTo(f).toLowerCase() === folder.toLowerCase()).map(this.view), more: false }
      }
      case 'pc.search': { const w = String(a.words).toLowerCase().split(/\s+/); return { files: Object.keys(p.pc).filter((f) => w.some((x) => f.slice(f.lastIndexOf('\\') + 1).toLowerCase().includes(x))).map(this.view), more: false } }
      case 'pc.read': { const k = this.file(String(a.path)); const b = Buffer.from(p.pc[k]!); return { data: b.toString('base64'), bytes: b.length, seen: markOf(k, p.pc[k]!), last: true } }
      case 'pc.part': { const list = this.parts.get(String(a.id)) ?? []; list[Number(a.part)] = Buffer.from(String(a.data), 'base64'); this.parts.set(String(a.id), list); return { kept: list.length } }
      case 'pc.save': { const path = String(a.path); const b = Buffer.concat(this.parts.get(String(a.id)) ?? []); if (p.pc[path] !== undefined) throw new No('already-there'); this.did('pc.save', { path }); p.pc[path] = b.toString('latin1'); return { saved: path, bytes: b.length } }
      case 'pc.folder': { const path = String(a.path); if (p.folders.includes(path)) throw new No('already-there'); this.did('pc.folder', { path }); p.folders.push(path); return { made: path } }
      case 'pc.move': case 'pc.copy': case 'pc.bin': return this.many(what, a.files as Array<{ from: string; to: string; path: string; seen: string }>)
      default: throw new No('not-known')
    }
  }

  /** Its window number is its place in the list. What `seen` stands for changes with every box that changes, as on a real PC. */
  private program(what: string, a: Args): unknown {
    const all = this.p.programs ?? []
    if (what === 'apps.list') return { programs: all.map((x) => x.program), windows: all.map((x, i) => ({ program: x.program, window: i + 1, title: x.title })) }
    const x = what === 'apps.open' ? all.find((y) => y.program === a.program) : all[Number(a.window) - 1]
    if (!x) throw new No('not-found')
    if (what === 'apps.open') return { started: 1 }
    const seen = seenOf(x)
    const row = (key: string, role: string, name: string, value: string | null, press: string | null): object => ({ key, role, name, id: key, value, enabled: true, press, fileBox: false, content: role === 'text' })
    if (what === 'apps.look') return { program: x.program, title: x.title, seen, filled: { ...x.boxes }, items: [...Object.entries(x.boxes).map(([n, v], i) => row(`b${i}`, 'edit', n, v, null)), row('go', 'button', x.button, null, 'yes'), row('n', 'text', `${x.kept.length} kept`, null, null)] }
    // Several fields are filled from one look: what only our own typing changed since is no surprise, as on a real PC.
    if (a.seen !== seen && !(what === 'apps.type' && this.typedSince.get(seen) === a.seen)) throw new No('changed-meanwhile')
    if (what === 'apps.write' || what === 'apps.scroll') throw new No('not-found')
    if (what === 'apps.type') { if (x.boxes[String(a.field)] === undefined) throw new No('not-found'); x.boxes[String(a.field)] = String(a.text); this.typedSince.set(seenOf(x), String(a.seen)); return { typed: true } }
    if (a.control !== x.button) throw new No('not-found')
    // This button does something, so it is never pressed without the yes.
    if (what === 'apps.click') throw new No('needs-a-yes')
    this.did('apps.press', a)
    x.kept.push({ ...x.boxes })
    for (const k of Object.keys(x.boxes)) x.boxes[k] = ''
    return { pressed: x.button }
  }

  private many(what: 'pc.move' | 'pc.copy' | 'pc.bin', files: Array<{ from: string; to: string; path: string; seen: string }>): unknown {
    const { p } = this
    const notDone: Array<{ number: number; why: string }> = []
    files.forEach((f, i) => {
      const from = Object.keys(p.pc).find((x) => x === (what === 'pc.bin' ? f.path : f.from))
      if (from === undefined || markOf(from, p.pc[from]!) !== f.seen) { notDone.push({ number: i + 1, why: from === undefined ? 'not-found' : 'changed-since' }); return }
      if (what !== 'pc.bin' && (p.pc[f.to] !== undefined || !p.folders.includes(upTo(f.to)))) { notDone.push({ number: i + 1, why: p.pc[f.to] !== undefined ? 'already-there' : 'no-such-folder' }); return }
      this.did(what, { files: [f] })
      if (what !== 'pc.bin') p.pc[f.to] = p.pc[from]!
      if (what !== 'pc.copy') delete p.pc[from]
    })
    return { done: files.length - notDone.length, notDone }
  }
}
