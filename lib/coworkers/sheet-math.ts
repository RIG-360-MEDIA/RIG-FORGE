/**
 * Works out the formulas of a sheet before anybody opens it, so a wrong one is seen here and not by the client, and so the
 * file already holds its answers for phones and mail previews. Only plain working out: it cannot fetch, start or change
 * anything. A formula it does not know is said to be not checked, never guessed.
 */
export type Cell = string | number | boolean | null | { formula: string }
export interface Sheet { name: string; rows: ReadonlyArray<readonly Cell[]> }
/** What Excel would show. `unknown`: this program does not know the function. */
export class Fault { constructor(readonly code: '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#N/A' | '#NUM!' | 'circle' | 'unknown', readonly about = '') {} }
type Plain = string | number | boolean | null
export type Value = Plain | Fault
export interface Area { sheet: string; r1: number; c1: number; r2: number; c2: number }

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'area'; v: Area } | { t: 'name'; v: string } | { t: 'op'; v: string }
const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:E[+-]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|((?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{M}\p{N}_.]*)!)?(\$?[A-Z]{1,3}\$?\d{1,7}(?::\$?[A-Z]{1,3}\$?\d{1,7})?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3})(?![\p{L}\p{N}_(])|([\p{L}_][\p{L}\p{N}_.]*)|(<=|>=|<>|[-+*/^&=<>%(),;]))/iuy
const DEEPEST = 60
/** Cells looked at for one file. Beyond that the rest is "not worked out", so no sheet can hold up the program. */
const MOST_LOOKS = 5_000_000

export const columnName = (c: number): string => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
export const cellName = (r: number, c: number): string => `${columnName(c)}${r + 1}`
const columnOf = (s: string): number => [...s.toUpperCase()].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1

export class Book {
  private readonly byName: ReadonlyMap<string, Sheet>
  private readonly done = new Map<string, Value>()
  private readonly open = new Set<string>()
  private looks = 0

  constructor(readonly sheets: readonly Sheet[]) {
    this.byName = new Map(sheets.map((s) => [s.name.toLowerCase(), s]))
  }

  value(sheet: string, r: number, c: number): Value {
    const s = this.byName.get(sheet.toLowerCase())
    if (!s) return new Fault('#REF!', sheet)
    const v = s.rows[r]?.[c] ?? null
    if (v === null || typeof v !== 'object') return v === '' ? null : v
    const key = `${sheet.toLowerCase()} ${r} ${c}`
    const had = this.done.get(key)
    if (had !== undefined) return had
    if (this.open.has(key)) return new Fault('circle', cellName(r, c))
    // A long chain read from its far end would use up the memory of this program. Not kept: read in order, it can be done.
    if (this.open.size >= DEEPEST) return new Fault('unknown', 'too deep')
    this.open.add(key)
    let out: Value
    try { out = new Formula(v.formula, s.name, this).work() } catch (e) { if (!(e instanceof Fault)) throw e; out = e } finally { this.open.delete(key) }
    if (out === null) out = 0
    if (typeof out === 'number' && !Number.isFinite(out)) out = new Fault('#NUM!')
    if (!(out instanceof Fault && out.about === 'too deep')) this.done.set(key, out)
    return out
  }

  /** The filled part of a sheet: a whole column such as A:A ends there. */
  size(sheet: string): { rows: number; cols: number } {
    const s = this.byName.get(sheet.toLowerCase())
    if (!s) throw new Fault('#REF!', sheet)
    return { rows: s.rows.length, cols: s.rows.reduce((n, r) => Math.max(n, r.length), 0) }
  }

  cells(a: Area): Value[][] {
    const size = this.size(a.sheet)
    this.looks += (Math.min(a.r2, size.rows) - a.r1 + 1) * (Math.min(a.c2, size.cols) - a.c1 + 1)
    if (this.looks > MOST_LOOKS) throw new Fault('unknown', 'too much to work out')
    const out: Value[][] = []
    for (let r = a.r1; r <= Math.min(a.r2, Math.max(size.rows - 1, a.r1)); r++) {
      const row: Value[] = []
      for (let c = a.c1; c <= Math.min(a.c2, Math.max(size.cols - 1, a.c1)); c++) row.push(this.value(a.sheet, r, c))
      out.push(row)
    }
    return out
  }
}

/** The cells a formula looks at. Empty when it cannot be read. */
export function areasIn(formula: string, sheet: string): Area[] {
  try { return tokens(formula, sheet).flatMap((t) => (t.t === 'area' ? [t.v] : [])) } catch { return [] }
}

function tokens(formula: string, sheet: string): Token[] {
  const text = formula.replace(/^\s*=/, '')
  const out: Token[] = []
  TOKEN.lastIndex = 0
  while (text.slice(TOKEN.lastIndex).trim() !== '') {
    const m = TOKEN.exec(text)
    if (!m) throw new Fault('#NAME?', formula.slice(0, 60))
    if (m[1] !== undefined) out.push({ t: 'num', v: Number(m[1]) })
    else if (m[2] !== undefined) out.push({ t: 'str', v: m[2].replace(/""/g, '"') })
    else if (m[4] !== undefined) out.push({ t: 'area', v: area(m[4], m[3] ? m[3].slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'") : sheet) })
    else if (m[5] !== undefined) out.push({ t: 'name', v: m[5].toUpperCase() })
    else out.push({ t: 'op', v: m[6] === ';' ? ',' : m[6]! })
  }
  return out
}
function area(text: string, sheet: string): Area {
  const [a, b] = text.replace(/\$/g, '').split(':') as [string, string?]
  const at = (x: string, last: boolean): { r: number; c: number } => { const p = /^([A-Z]+)(\d*)$/i.exec(x)!; return { c: columnOf(p[1]!), r: p[2] ? Number(p[2]) - 1 : last ? Number.MAX_SAFE_INTEGER : 0 } }
  const [p, q] = [at(a, false), at(b ?? a, true)]
  return { sheet, r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) }
}

type Arg = { area: Area } | { v: Value }
/** These choose: the part that is not chosen may hold a fault that nobody sees. */
const CHOOSING = ['IF', 'IFERROR', 'IFNA']

class Formula {
  private at = 0
  private readonly parts: Token[]
  constructor(text: string, sheet: string, private readonly book: Book) { this.parts = tokens(text, sheet) }

  work(): Value {
    const v = oneOf(this.compare(), this.book)
    if (this.at < this.parts.length) throw new Fault('#NAME?', 'the formula does not end where it should')
    return v
  }

  private op(...what: string[]): string | null {
    const p = this.parts[this.at]
    if (p?.t !== 'op' || !what.includes(p.v)) return null
    this.at++
    return p.v
  }
  private number(a: Arg): number { return toNumber(oneOf(a, this.book)) }
  private text(a: Arg): string { return toText(oneOf(a, this.book)) }

  private compare(): Arg {
    let l = this.join()
    for (let o = this.op('=', '<>', '<', '>', '<=', '>='); o; o = this.op('=', '<>', '<', '>', '<=', '>=')) {
      const d = order(good(oneOf(l, this.book)), good(oneOf(this.join(), this.book)))
      l = { v: o === '=' ? d === 0 : o === '<>' ? d !== 0 : o === '<' ? d < 0 : o === '>' ? d > 0 : o === '<=' ? d <= 0 : d >= 0 }
    }
    return l
  }
  private join(): Arg { let l = this.plus(); while (this.op('&')) l = { v: this.text(l) + this.text(this.plus()) }; return l }
  private plus(): Arg {
    let l = this.times()
    for (let o = this.op('+', '-'); o; o = this.op('+', '-')) { const [x, y] = [this.number(l), this.number(this.times())]; l = { v: o === '+' ? x + y : x - y } }
    return l
  }
  private times(): Arg {
    let l = this.power()
    for (let o = this.op('*', '/'); o; o = this.op('*', '/')) {
      const [x, y] = [this.number(l), this.number(this.power())]
      if (o === '/' && y === 0) throw new Fault('#DIV/0!')
      l = { v: o === '*' ? x * y : x / y }
    }
    return l
  }
  // The minus sign binds first here, as in Excel: -2^2 is 4.
  private power(): Arg { let l = this.percent(); while (this.op('^')) l = { v: this.number(l) ** this.number(this.percent()) }; return l }
  private percent(): Arg { let l = this.unit(); while (this.op('%')) l = { v: this.number(l) / 100 }; return l }
  private unit(): Arg {
    if (this.op('-')) return { v: -this.number(this.unit()) }
    if (this.op('+')) return this.unit()
    if (this.op('(')) { const v = this.compare(); if (!this.op(')')) throw new Fault('#NAME?', 'a bracket is not closed'); return v }
    const p = this.parts[this.at++]
    if (!p || p.t === 'op') throw new Fault('#NAME?', 'the formula is not complete')
    if (p.t === 'num' || p.t === 'str') return { v: p.v }
    if (p.t === 'area') return { area: p.v }
    if (p.v === 'TRUE' || p.v === 'FALSE') { if (this.op('(') && !this.op(')')) throw new Fault('#NAME?'); return { v: p.v === 'TRUE' } }
    if (!this.op('(')) throw new Fault('#NAME?', p.v)
    return { v: work(p.v, this.args(p.v), this.book) }
  }

  private args(name: string): Args {
    const args: Args = []
    if (this.op(')')) return args
    for (;;) {
      const from = this.at
      try {
        const next = this.parts[from]
        const v: Arg = next?.t === 'op' && [',', ')'].includes(next.v) ? { v: null } : this.compare()
        args.push(() => v)
      } catch (e) {
        if (!(e instanceof Fault) || !CHOOSING.includes(name)) throw e
        this.at = this.end(from)
        args.push(() => { throw e })
      }
      if (this.op(',')) continue
      if (this.op(')')) return args
      throw new Fault('#NAME?', 'a bracket is not closed')
    }
  }
  /** Where the part that begins here ends. */
  private end(from: number): number {
    let depth = 0
    for (let i = from; i < this.parts.length; i++) {
      const p = this.parts[i]!
      if (p.t !== 'op') continue
      if (p.v === '(') depth++
      else if (p.v === ')' && depth-- === 0) return i
      else if (p.v === ',' && depth === 0) return i
    }
    return this.parts.length
  }
}

/** A single cell where one value is needed. */
function oneOf(a: Arg, book: Book): Value {
  if ('v' in a) return a.v
  if (a.area.r1 !== a.area.r2 || a.area.c1 !== a.area.c2) throw new Fault('#VALUE!', 'a whole range where one cell belongs')
  return book.value(a.area.sheet, a.area.r1, a.area.c1)
}

type Args = Array<() => Arg>
/** What one function gets: its parts, asked for in the form it needs. */
class Given {
  constructor(private readonly name: string, private readonly a: Args, private readonly book: Book) {}
  get count(): number { return this.a.length }
  need(n: number): void { if (this.a.length < n) throw new Fault('#VALUE!', `${this.name} needs ${n} parts`) }
  one(i: number): Value { return oneOf(this.a[i]!(), this.book) }
  num(i: number, other = 0): number { return this.a[i] ? toNumber(this.one(i)) : other }
  text(i: number): string { return toText(this.one(i)) }
  table(i: number): Value[][] { const x = this.a[i]!(); return 'area' in x ? this.book.cells(x.area) : [[x.v]] }
  /** Numbers as SUM takes them: in a range, words and empty cells do not count; a fault does. */
  numbers(from = 0): number[] {
    return this.a.slice(from).flatMap((g) => { const x = g(); return 'area' in x ? this.book.cells(x.area).flat().map(good).filter(isNumber) : x.v === null ? [] : [toNumber(x.v)] })
  }
  all(): Value[] { return this.a.flatMap((g) => { const x = g(); return 'area' in x ? this.book.cells(x.area).flat() : [x.v] }) }
  /** Which cells fit all conditions, for SUMIFS and its like. */
  fitting(from: number): boolean[] {
    let keep: boolean[] = []
    for (let i = from; i + 1 < this.a.length; i += 2) { const is = condition(this.one(i + 1)); keep = this.table(i).flat().map((v, k) => (i === from || (keep[k] ?? false)) && is(v)) }
    return keep
  }
}

const isNumber = (v: Value): v is number => typeof v === 'number'
const mean = (n: readonly number[]): number => { if (n.length === 0) throw new Fault('#DIV/0!'); return total(n) / n.length }
const least = (n: readonly number[]): number => (n.length > 0 ? n.reduce((x, y) => Math.min(x, y)) : 0)
const most = (n: readonly number[]): number => (n.length > 0 ? n.reduce((x, y) => Math.max(x, y)) : 0)
/** 1.005 * 100 is 100.49999999999999 for the machine. */
const near = (n: number): number => Number(n.toPrecision(15))
const round = (g: Given, how: (n: number) => number): number => { g.need(1); const p = 10 ** g.num(1); const x = g.num(0); return near((Math.sign(x) * how(near(Math.abs(x) * p))) / p) }

const FUNCTIONS: Readonly<Record<string, (g: Given) => Value>> = {
  SUM: (g) => total(g.numbers()),
  PRODUCT: (g) => g.numbers().reduce((n, x) => n * x, 1),
  AVERAGE: (g) => mean(g.numbers()),
  MIN: (g) => least(g.numbers()),
  MAX: (g) => most(g.numbers()),
  COUNT: (g) => g.numbers().length,
  COUNTA: (g) => g.all().filter((v) => v !== null).length,
  COUNTBLANK: (g) => g.all().filter((v) => v === null).length,
  SUBTOTAL: (g) => {
    g.need(2)
    const how: Record<number, (n: number[]) => number> = { 1: mean, 2: (n) => n.length, 4: most, 5: least, 9: total }
    const f = how[g.num(0) % 100]
    if (!f) throw new Fault('unknown', 'SUBTOTAL')
    return f(g.numbers(1))
  },
  SUMIF: (g) => total(chosen(g)),
  AVERAGEIF: (g) => mean(chosen(g)),
  SUMIFS: (g) => { g.need(3); const keep = g.fitting(1); return total(g.table(0).flat().filter((_, i) => keep[i]).map(good).filter(isNumber)) },
  COUNTIF: (g) => { g.need(2); return g.fitting(0).filter(Boolean).length },
  COUNTIFS: (g) => { g.need(2); return g.fitting(0).filter(Boolean).length },
  SUMPRODUCT: (g) => {
    g.need(1)
    const lists = Array.from({ length: g.count }, (_, i) => g.table(i).flat().map(good))
    if (lists.some((l) => l.length !== lists[0]!.length)) throw new Fault('#VALUE!', 'ranges of different size')
    return total(lists[0]!.map((_, i) => lists.reduce((n, l) => { const v = l[i] ?? null; return n * (isNumber(v) ? v : 0) }, 1)))
  },
  ROUND: (g) => round(g, Math.round),
  ROUNDUP: (g) => round(g, Math.ceil),
  ROUNDDOWN: (g) => round(g, Math.floor),
  TRUNC: (g) => round(g, Math.floor),
  MROUND: (g) => { g.need(2); const m = g.num(1); return m === 0 ? 0 : near(Math.round(near(g.num(0) / m)) * m) },
  CEILING: (g) => { g.need(1); const m = g.num(1, 1); return m === 0 ? 0 : near(Math.ceil(near(g.num(0) / m)) * m) },
  FLOOR: (g) => { g.need(1); const m = g.num(1, 1); if (m === 0) throw new Fault('#DIV/0!'); return near(Math.floor(near(g.num(0) / m)) * m) },
  INT: (g) => { g.need(1); return Math.floor(g.num(0)) },
  MOD: (g) => { g.need(2); const m = g.num(1); if (m === 0) throw new Fault('#DIV/0!'); return near(g.num(0) - m * Math.floor(g.num(0) / m)) },
  ABS: (g) => { g.need(1); return Math.abs(g.num(0)) },
  SQRT: (g) => { g.need(1); if (g.num(0) < 0) throw new Fault('#NUM!'); return Math.sqrt(g.num(0)) },
  POWER: (g) => { g.need(2); return g.num(0) ** g.num(1) },
  PI: () => Math.PI,
  IF: (g) => { g.need(2); return toBool(g.one(0)) ? g.one(1) : g.count > 2 ? g.one(2) : false },
  IFERROR: orElse,
  IFNA: orElse,
  AND: (g) => g.all().filter((v) => v !== null).every(toBool),
  OR: (g) => g.all().filter((v) => v !== null).some(toBool),
  NOT: (g) => { g.need(1); return !toBool(g.one(0)) },
  VLOOKUP: (g) => {
    g.need(3)
    if (g.count < 4 || toBool(g.one(3))) throw new Fault('unknown', 'VLOOKUP without FALSE at the end')
    const [want, rows, col] = [good(g.one(0)), g.table(1), g.num(2)]
    if (col < 1 || col > (rows[0]?.length ?? 0)) throw new Fault('#REF!')
    const row = rows.find((r) => same(r[0] ?? null, want))
    if (!row) throw new Fault('#N/A', String(want))
    return row[col - 1] ?? null
  },
  INDEX: (g) => {
    g.need(2)
    const t = g.table(0)
    const v = t.length === 1 && g.count === 2 ? t[0]![g.num(1) - 1] : t[g.num(1) - 1]?.[g.num(2, 1) - 1]
    if (v === undefined) throw new Fault('#REF!')
    return v
  },
  MATCH: (g) => {
    g.need(2)
    if (g.num(2, 1) !== 0) throw new Fault('unknown', 'MATCH without 0 at the end')
    const want = good(g.one(0))
    const i = g.table(1).flat().findIndex((v) => same(v, want))
    if (i < 0) throw new Fault('#N/A', String(want))
    return i + 1
  },
  CONCATENATE: (g) => g.all().map(toText).join(''),
  CONCAT: (g) => g.all().map(toText).join(''),
  LEN: (g) => { g.need(1); return g.text(0).length },
  TRIM: (g) => { g.need(1); return g.text(0).replace(/ +/g, ' ').trim() },
  UPPER: (g) => { g.need(1); return g.text(0).toUpperCase() },
  LOWER: (g) => { g.need(1); return g.text(0).toLowerCase() },
  LEFT: (g) => { g.need(1); return g.text(0).slice(0, g.num(1, 1)) },
  RIGHT: (g) => { g.need(1); const n = g.num(1, 1); return n === 0 ? '' : g.text(0).slice(-n) },
  MID: (g) => { g.need(3); return g.text(0).slice(g.num(1) - 1, g.num(1) - 1 + g.num(2)) },
}
function work(name: string, args: Args, book: Book): Value {
  const f = Object.prototype.hasOwnProperty.call(FUNCTIONS, name) ? FUNCTIONS[name] : undefined
  if (!f) throw new Fault('unknown', name)
  return f(new Given(name, args, book))
}
/** For SUMIF: the numbers that stand beside the cells that fit. */
function chosen(g: Given): number[] {
  g.need(2)
  const is = condition(g.one(1))
  const [test, add] = [g.table(0).flat(), g.table(g.count > 2 ? 2 : 0).flat()]
  return add.filter((_, i) => is(test[i] ?? null)).map(good).filter(isNumber)
}
/** What this program does not know stays unknown: it is not a fault that Excel would see. */
function orElse(g: Given): Value {
  g.need(2)
  const hopeless = (f: Fault): boolean => f.code === 'unknown' || f.code === 'circle'
  try {
    const v = g.one(0)
    return v instanceof Fault && !hopeless(v) ? g.one(1) : v
  } catch (e) {
    if (e instanceof Fault && !hopeless(e)) return g.one(1)
    throw e
  }
}

const good = (v: Value): Plain => { if (v instanceof Fault) throw v; return v }
function toNumber(raw: Value): number {
  const v = good(raw)
  if (typeof v === 'number') return v
  if (v === null) return 0
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = v.trim() === '' ? NaN : Number(v.replace(/,/g, ''))
  if (Number.isNaN(n)) throw new Fault('#VALUE!', `"${v.slice(0, 40)}" is not a number`)
  return n
}
const toText = (raw: Value): string => { const v = good(raw); return v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v) }
function toBool(raw: Value): boolean {
  const v = good(raw)
  if (typeof v !== 'string') return Boolean(v)
  if (/^true$/i.test(v)) return true
  if (/^false$/i.test(v)) return false
  throw new Fault('#VALUE!')
}
/** Numbers before words before yes and no; big and small letters are the same. */
function order(x: Plain, y: Plain): number {
  const [a, b] = [x ?? (typeof y === 'string' ? '' : 0), y ?? (typeof x === 'string' ? '' : 0)]
  if (typeof a === typeof b) { const [p, q] = [typeof a === 'string' ? a.toLowerCase() : a, typeof b === 'string' ? b.toLowerCase() : b]; return p < q ? -1 : p > q ? 1 : 0 }
  const rank = (v: unknown): number => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2)
  return rank(a) - rank(b)
}
const same = (v: Value, want: Plain): boolean => v !== null && !(v instanceof Fault) && order(v, want) === 0

/** ">=100", "<>", "Cement*" or a plain value, as SUMIF takes them. */
function condition(raw: Value): (v: Value) => boolean {
  const want = good(raw)
  if (typeof want !== 'string') return (v) => same(v, want)
  const m = /^(<=|>=|<>|=|<|>)?([^]*)$/.exec(want)!
  const [op, text] = [m[1] ?? '=', m[2]!]
  const holds = (d: number): boolean => ({ '=': d === 0, '<>': d !== 0, '<': d < 0, '>': d > 0, '<=': d <= 0, '>=': d >= 0 })[op as '=']
  const n = text.trim() === '' ? NaN : Number(text)
  if (!Number.isNaN(n)) return (v) => (typeof v === 'number' ? holds(v - n) : op === '<>')
  if (op !== '=' && op !== '<>') return (v) => typeof v === 'string' && holds(order(v, text))
  const like = new RegExp(`^${text.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'iu')
  return (v) => !(v instanceof Fault) && (text === '' ? v === null : typeof v === 'string' && like.test(v)) === (op === '=')
}

/** Adds up and keeps the small losses of 0.1 + 0.2 apart, so they do not show. */
export function total(n: readonly number[]): number {
  let [sum, lost] = [0, 0]
  for (const x of n) { const s = sum + x; lost += Math.abs(sum) >= Math.abs(x) ? sum - s + x : x - s + sum; sum = s }
  return near(sum + lost)
}
