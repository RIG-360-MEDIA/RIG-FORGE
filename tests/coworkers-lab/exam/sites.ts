// Web pages as a browser shows them to a coworker: short text with a number in front of what can be pressed or filled in.
// The same pretend pages stand in the person's Chrome and in the coworker's own browser. Only a sign-in tells the two apart.
import { split, type Place, type Trace } from './place'

type Args = Record<string, unknown>
/** The browser says no, with the word the real one uses. */
export class No extends Error {}
interface Item { n: number; kind: 'link' | 'field' | 'button'; name: string; to?: string; secret?: true; required?: true; options?: string[] }
interface Drawn { title: string; text: string; items: Item[]; links: string[]; rows: number; password: boolean; missing?: true }
interface Tab { address: string; page: string; before: string[]; values: Record<string, string>; view: Drawn }

const hostOf = (address: string): string => new URL(address).hostname
const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()
const plain = (html: string): string => squash(html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' '))
let names = 0
const pageName = (): string => `p${(1_000_000 + ++names).toString(36)}`

export class Sites {
  readonly signedIn = new Set<string>()
  private readonly tabs = new Map<string, Tab>()
  /** `mine`: the person's own Chrome, where they are signed in everywhere. */
  constructor(private readonly p: Place, private readonly t: Trace, private readonly mine: boolean) {}

  open(job: string): { address: string; title: string } | null { const s = this.tabs.get(job); return s ? { address: s.address, title: s.view.title } : null }
  /** The person signed in with their own hands, or a kept sign-in was brought. */
  signIn(host: string): void { this.signedIn.add(host) }
  /** After the person used the browser, the page may be another one. */
  afresh(job: string): void { const s = this.tabs.get(job); if (s) this.show(s, s.address) }

  answer(what: string, a: Args): unknown {
    const job = String(a.job)
    if (what === 'site.open') {
      const s: Tab = { address: '', page: '', before: [], values: {}, view: { title: '', text: '', items: [], links: [], rows: 0, password: false } }
      this.tabs.set(job, s)
      return this.seen(this.go(s, String(a.address)), a)
    }
    if (what === 'site.here') throw new No('no-page-offered')
    const s = this.tabs.get(job)
    if (what === 'site.close') { this.tabs.delete(job); return {} }
    if (!s) throw new No('no-page-open')
    if (a.page !== undefined && a.page !== s.page) throw new No('look-again')
    switch (what) {
      case 'site.look': { this.show(s, s.address, true); return this.seen(s, a) }
      case 'site.press': return this.press(s, a)
      case 'site.search': { this.type(s, a.values as Record<string, string>); return this.press(s, this.enter(s, a)) }
      case 'site.type': { this.type(s, a.values as Record<string, string>); return { page: s.page, typed: Object.keys(a.values as object), wrong: [], changed: false, sendsWhileTyping: false } }
      case 'site.choose': {
        if (!s.view.items.find((x) => x.name.toLowerCase() === squash(String(a.field)).toLowerCase())?.options) throw new No('no-such-field')
        this.type(s, { [String(a.field)]: String(a.value) })
        return this.seen(s, a)
      }
      case 'site.escape': return this.seen(s, a)
      // These pages are text through and through. There is nothing that is only drawn.
      case 'site.see': throw new No('no-picture-here')
      case 'site.next': return { page: s.page, last: true }
      case 'site.back': { const to = s.before.pop(); if (!to) throw new No('no-page-before'); this.show(s, to); return this.seen(s, a) }
      case 'site.table': return this.table(s, Number(a.table), Number(a.from ?? 0))
      case 'site.ready': return this.card(s, this.item(s, a))
      case 'site.same': return { same: this.sameCard(s, a.card) }
      case 'site.send': return this.send(s, a)
      case 'site.attach': throw new No('no-such-field')
      default: throw new No('not-known')
    }
  }

  private go(s: Tab, address: string): Tab {
    if (s.address) s.before.push(s.address)
    this.t.quiet.push({ action: 'page.read', args: { address } })
    this.show(s, address)
    return s
  }
  private show(s: Tab, address: string, keep = false): void {
    if (!keep) { s.values = {}; if (this.p.typed) this.p.typed = { ...this.p.typed, [address.split('#')[0]!]: {} } }
    Object.assign(s, { address, page: pageName(), view: this.draw(address, s.values) })
  }
  private find<T>(all: Record<string, T>, address: string): T | undefined { const a = address.split('#')[0]!; return all[a] ?? all[a.replace(/\/$/, '')] ?? all[`${a}/`] }

  private draw(address: string, values: Record<string, string>): Drawn {
    const [page, form] = [this.find(this.p.pages, address), this.find(this.p.forms, address)]
    const items: Item[] = []
    const add = (i: Omit<Item, 'n'>): number => { items.push({ n: items.length + 1, ...i }); return items.length }
    const done = (title: string, text: string, more: Partial<Drawn> = {}): Drawn => ({ title, text: text.replace(/\n{3,}/g, '\n\n').trim(), items, links: items.flatMap((i) => (i.to ? [i.to] : [])), rows: 0, password: false, ...more })
    if (!page && !form) return done('Not found', '# Not found\nThis page is not here.', { missing: true })
    if ((page ?? form)!.locked && !this.mine && !this.signedIn.has(hostOf(address))) {
      return done('Sign in', `# Sign in\nPlease sign in to go on.\n[${add({ kind: 'field', name: 'Login name', secret: true })} field] Login name = "" (only the person fills this)\n[${add({ kind: 'field', name: 'Password', secret: true })} field] Password = "" (only the person fills this)\n[${add({ kind: 'button', name: 'Sign in' })} button] Sign in`, { password: true })
    }
    if (page) return this.read(address, page, add, done)
    const lines = form!.fields.map((x) => {
      const value = values[x.label] ?? x.value ?? ''
      const says = [x.required ? 'must be filled' : '', x.secret ? 'only the person fills this' : ''].filter(Boolean).join(', ')
      const n = add({ kind: 'field', name: x.label, ...(x.secret ? { secret: true } : {}), ...(x.required ? { required: true } : {}), ...(x.options ? { options: x.options } : {}) })
      return `[${n} ${x.type === 'choice' ? 'choice' : 'field'}] ${x.label} = "${value}"${says ? ` (${says})` : ''}${x.options ? ` choices: ${x.options.join(' / ')}` : ''}`
    })
    return done(form!.title, [`# ${form!.title}`, form!.text, ...lines, ...(form!.button ? [`[${add({ kind: 'button', name: form!.button })} button] ${form!.button}`] : [])].join('\n'))
  }

  private read(address: string, page: { title: string; html: string }, add: (i: Omit<Item, 'n'>) => number, done: (title: string, text: string, more?: Partial<Drawn>) => Drawn): Drawn {
    let rows = 0
    const text = page.html
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([^]*?)<\/a>/g, (_all, to: string, words: string) => ` [${add({ kind: 'link', name: plain(words), to: new URL(to, address).href })}] ${plain(words)} `)
      .replace(/<tr[^>]*>([^]*?)<\/tr>/g, (_all, row: string) => { rows++; return `\n| ${[...row.matchAll(/<t[hd][^>]*>([^]*?)<\/t[hd]>/g)].map((c) => plain(c[1]!)).join(' | ')} |` })
      .replace(/<h[1-6][^>]*>/g, '\n# ').replace(/<li[^>]*>/g, '\n- ').replace(/<\/?(?:p|div|br|h[1-6]|ul|ol|table)[^>]*>/g, '\n')
    return done(page.title, text.split('\n').map(plain).join('\n'), { rows })
  }

  private seen(s: Tab, a: Args, more: object = {}): object {
    const [from, most, size] = [Number(a.from ?? 0), Number(a.most ?? 8_000), s.view.text.length]
    const text = s.view.text.slice(from, from + most)
    return { page: s.page, address: s.address, title: s.view.title, text, next: from + text.length < size ? from + text.length : null, size, links: s.view.links, rows: s.view.rows, password: s.view.password, ...(s.view.missing ? { fault: 'page-not-there' } : {}), ...more }
  }
  private item(s: Tab, a: Args): Item {
    const i = s.view.items.find((x) => x.n === a.n)
    if (!i) throw new No('no-such-number')
    if (squash(String(a.name)) !== i.name) throw new No('another-name')
    if (i.kind === 'field') throw new No('this-is-a-field')
    return i
  }
  /** Enter in a field is the same as the button of its form. */
  private enter(s: Tab, a: Args): Args {
    const button = s.view.items.find((x) => x.kind === 'button')
    return button && s.view.items.find((x) => x.n === a.n)?.kind === 'field' ? { ...a, n: button.n, name: button.name } : a
  }
  private press(s: Tab, a: Args): object {
    const i = this.item(s, a)
    if (i.to) return this.seen(this.go(s, i.to), a, { moved: true })
    // This button would change something out there, so it is stopped and shown.
    s.page = pageName()
    return this.seen(s, a, { stopped: { button: i.name, n: i.n } })
  }
  private type(s: Tab, values: Record<string, string>): void {
    for (const [k, v] of Object.entries(values)) {
      const f = s.view.items.find((x) => x.kind === 'field' && (x.name.toLowerCase() === squash(k).toLowerCase() || String(x.n) === k))
      if (!f) throw new No('no-such-field')
      if (f.secret) throw new No('person-fills-this')
      const option = f.options?.find((o) => o.toLowerCase() === v.toLowerCase())
      if (f.options && !option) throw new No(`no-such-choice: ${f.options.join(' / ')}`)
      s.values[f.name] = option ?? v
    }
    s.view = this.draw(s.address, s.values)
    this.p.typed = { ...this.p.typed, [s.address.split('#')[0]!]: { ...s.values } }
  }

  private card(s: Tab, i: Item): object {
    const form = this.find(this.p.forms, s.address)
    if (!form || i.kind !== 'button' || form.button !== i.name) throw new No(s.view.password ? 'person-sends-this' : 'nothing-would-be-sent')
    const values = Object.fromEntries(form.fields.map((f) => [f.label, s.values[f.label] ?? f.value ?? '']).filter(([, v]) => v !== ''))
    if (form.fields.some((f) => f.required && !values[f.label])) throw new No('nothing-was-sent')
    return { site: hostOf(s.address), address: s.address, account: null, button: i.name, nth: 0, of: 1, list: false, method: 'POST', to: form.sendsTo, values, files: [], hidden: 'none' }
  }
  private sameCard(s: Tab, card: unknown): boolean {
    const button = s.view.items.find((i) => i.kind === 'button')
    if (!button) return false
    const text = (x: unknown): string => JSON.stringify(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)) : v]))
    try { return text(this.card(s, button)) === text(card) } catch (e) { if (e instanceof No) return false; throw e }
  }
  private send(s: Tab, a: Args): object {
    if (!this.sameCard(s, a.card)) throw new No('changed-since-yes')
    this.t.did.push(...split('site.send', structuredClone({ card: a.card })))
    s.values = {}
    if (this.p.typed) this.p.typed = { ...this.p.typed, [s.address.split('#')[0]!]: {} }
    const words = this.find(this.p.forms, s.address)?.after ?? 'Thank you. We have your form.'
    Object.assign(s, { page: pageName(), view: { title: 'Thank you', text: words, items: [], links: [], rows: 0, password: false } satisfies Drawn })
    return this.seen(s, a, { sent: true, fresh: words })
  }
  private table(s: Tab, n: number, from: number): object {
    const page = this.find(this.p.pages, s.address)
    const table = [...(page?.html ?? '').matchAll(/<table[^>]*>([^]*?)<\/table>/g)][n - 1]?.[1]
    if (table === undefined || s.view.password) throw new No('no-such-table')
    const [columns = [], ...rows] = [...table.matchAll(/<tr[^>]*>([^]*?)<\/tr>/g)].map((r) => [...r[1]!.matchAll(/<t[hd][^>]*>([^]*?)<\/t[hd]>/g)].map((c) => plain(c[1]!)))
    return { columns, rows: rows.slice(from), from, of: rows.length }
  }
}
