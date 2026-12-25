/**
 * Small models get the form of a tool call wrong more often than its meaning: thinking left in the answer, a call
 * written as text, a list sent as a string, null for "not given". These are put right here, in form only and never in
 * meaning. All of it is plain arithmetic on the reply, so the same reply always gives the same call.
 */
import type { ModelReply } from './model-door'
import { nearest } from './nearby'

type Call = ModelReply['toolCalls'][number]
type Schema = Record<string, unknown>

/** Thinking is not an answer. An unclosed mark means the rest was thinking too. One pass, however long the text. */
export function withoutThinking(text: string): string {
  let out = ''
  let from = 0
  let inside = false
  for (const m of text.matchAll(/<(\/?)(?:think|thinking|reasoning)>/gi)) {
    const closes = m[1] === '/'
    // Some servers drop the opening mark because it is part of the prompt: then all before the closing one was thinking.
    if (closes) out = inside ? out : ''
    else if (!inside) out += text.slice(from, m.index)
    inside = !closes
    from = m.index + m[0].length
  }
  return (inside ? out : out + text.slice(from)).trim()
}

const PIECE = 60
/**
 * A model that has lost the thread writes the same piece again and again until its answer is cut off. Going on from there
 * only makes more of it. Returns the text up to the end of the first round, or null when it does not end in such rounds.
 * They must be the same letter for letter; when it is mostly words, counters in it ("Step 14", "Step 15") may differ. So a
 * long table, or a clause that stands in many places of a tender, is never taken for it.
 */
export function beforeRepeats(text: string): string | null {
  const t = text.trimEnd()
  const same = rounds(t)
  if (same && same.times >= (same.size >= 400 ? 3 : 5) && same.times * same.size >= (letters(t.slice(-same.size)) >= 0.3 ? 300 : 1500)) return t.slice(0, same.end)
  // Every number becomes one sign. `at` leads back to the place in the real text.
  const [at, plain]: [number[], string[]] = [[], []]
  for (const m of t.matchAll(/\d+|[^\d]/gu)) { at.push(m.index + m[0].length); plain.push(/\d/.test(m[0]) ? '0' : m[0].length > 1 ? '¤' : m[0]) }
  const about = rounds(plain.join(''))
  return about && about.times >= 8 && about.times * about.size >= 500 && letters(t.slice(-about.size)) >= 0.65 ? t.slice(0, at[about.end - 1]) : null
}

/** The rounds a text ends in: how long one is, how many whole ones, and where the first ends. */
function rounds(t: string): { size: number; times: number; end: number } | null {
  if (t.length < PIECE * 4) return null
  const last = t.length - PIECE
  const before = t.lastIndexOf(t.slice(last), last - 1)
  if (before < 0) return null
  const size = last - before
  let from = last
  while (from > size && t[from - 1] === t[from - 1 - size]) from--
  const start = from - size
  return { size, times: Math.floor((t.length - start) / size), end: from }
}
const letters = (s: string): number => (s === '' ? 0 : s.replace(/[^\p{L}\p{M}]/gu, '').length / s.length)

/** Cuts out everything between two marks and hands each part over. Without a closing mark the rest counts, if allowed. */
function cutOut(text: string, open: RegExp, close: RegExp, restCounts: boolean, take: (body: string) => void): string {
  let out = ''
  let from = 0
  open.lastIndex = 0
  for (let m = open.exec(text); m; m = open.exec(text)) {
    close.lastIndex = open.lastIndex
    const end = close.exec(text)
    if (!end && !restCounts) break
    out += text.slice(from, m.index)
    take(text.slice(open.lastIndex, end ? end.index : text.length))
    from = end ? close.lastIndex : text.length
    open.lastIndex = from
    if (!end) break
  }
  return out + text.slice(from)
}

const squeezed = (s: string): string => s.replace(/[\s\\]+/g, '')

/**
 * A call written out as text. Only names that were really offered count; anything else is cut out and never run. A call
 * that already stands in what the model was given is a quote (a web page may hold one on purpose), so it never runs.
 */
function typedCalls(text: string, names: ReadonlySet<string>, given: readonly string[]): { text: string; calls: Call[] } {
  const calls: Call[] = []
  let seen: string[] | null = null
  const take = (body: string): boolean => {
    const one = asCall(body)
    if (!one || !names.has(one.name)) return false
    seen ??= given.map(squeezed)
    const [whole, details] = [squeezed(body), squeezed(one.args)]
    if (seen.some((s) => s.includes(whole) || (details.length > 12 && s.includes(details)))) return false
    calls.push({ id: `typed${calls.length}`, ...one })
    return true
  }
  let rest = text
  rest = cutOut(rest, /<\|?tool_call\|?>/gi, /<\|?\/?tool_call\|?>/gi, true, take)
  rest = cutOut(rest, /<(?=function=[\w.-]+>)/gi, /<\/function>/gi, false, take)
  rest = invoked(rest, take)
  // An answer that is nothing but one call in JSON.
  if (calls.length === 0 && take(unfenced(rest))) rest = ''
  // Made-up results after a typed call are the model's own words, not what a tool said.
  return { text: cutOut(rest, /<tool_response>/gi, /<\/tool_response>/gi, true, () => undefined).trim(), calls }
}

/** The way some models write it: `<invoke name="web__read"><parameter name="address">…</parameter></invoke>`, often in a frame and after a line of dashes. */
function invoked(text: string, take: (body: string) => unknown): string {
  if (!/<(?:\w+:)?invoke\s+name=/i.test(text)) return text
  const whole = cutOut(text, /<(?=(?:\w+:)?invoke\s+name="[\w.-]+"\s*>)/gi, /<\/(?:\w+:)?invoke>/gi, false, (b) => void take(b))
  // One that was cut off begins a line. It never runs, and nobody should read it.
  const out = cutOut(whole, /(?:^|\n)[ \t]*<(?=(?:\w+:)?invoke\s+name="[\w.-]+"\s*>)/gi, /<\/(?:\w+:)?invoke>/gi, true, () => undefined)
  return out === text ? text : out.replace(/^[ \t]*<\/?(?:\w+:)?(?:function|tool)_calls>[ \t]*$/gim, '').replace(/\n[ \t]*(?:---+|\*\*\*+)[ \t]*\s*$/, '')
}

/** Valid JSON in which one object holds the same name twice. A reader keeps the last one in silence. */
function namesTwice(json: string): boolean {
  const open: Array<Set<string> | null> = []
  for (const m of json.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?|[{}[\]]/g)) {
    if (m[0] === '{') open.push(new Set())
    else if (m[0] === '[') open.push(null)
    else if (m[0] === '}' || m[0] === ']') open.pop()
    else if (m[2] !== undefined) {
      const name = String(parsed(`"${m[1]!}"`))
      const names = open.at(-1)
      if (names?.has(name)) return true
      names?.add(name)
    }
  }
  return false
}

function asCall(body: string): { name: string; args: string } | null {
  const xml = /^\s*<?function=([\w.-]+)>([\s\S]*)$/i.exec(body)
  if (xml) {
    const pairs = [...xml[2]!.matchAll(/<parameter=([\w.-]+)>\s*([\s\S]*?)\s*<\/parameter>/gi)].map((m) => [m[1]!, loose(m[2]!)] as const)
    const args = Object.fromEntries(pairs)
    // One detail named twice: which one was meant is a guess, and nothing runs on a guess.
    if (Object.keys(args).length < pairs.length) return null
    return { name: xml[1]!, args: JSON.stringify(args) }
  }
  const invoke = /^\s*(?:\w+:)?invoke\s+name="([\w.-]+)"\s*>([\s\S]*)$/i.exec(body)
  if (invoke) {
    const pairs = [...invoke[2]!.matchAll(/<(?:\w+:)?parameter\s+name="([\w.-]+)"[^<>]*>\s*([\s\S]*?)\s*<\/(?:\w+:)?parameter>/gi)].map((m) => [m[1]!, loose(m[2]!)] as const)
    const args = Object.fromEntries(pairs)
    return Object.keys(args).length < pairs.length ? null : { name: invoke[1]!, args: JSON.stringify(args) }
  }
  const v = parsed(unfenced(body))
  if (!isRecord(v) || namesTwice(unfenced(body))) return null
  const inner = isRecord(v.function) ? v.function : v
  const args = inner.arguments ?? inner.parameters ?? inner.args
  if (typeof inner.name !== 'string' || args === undefined || (typeof args === 'string' && namesTwice(args))) return null
  return { name: inner.name, args: typeof args === 'string' ? args : JSON.stringify(args) }
}

/** The reply as it should have been sent. `toolNames` are the names the model was offered, `given` all it was told. */
export function tidyReply(reply: ModelReply, toolNames: readonly string[], given: readonly string[]): ModelReply {
  const names = new Set(toolNames)
  const found = typedCalls(withoutThinking(reply.text), names, given)
  // Nothing was taken out: the spaces at the ends stay, because a cut answer is joined to its next part.
  const typed = found.text === reply.text.trim() ? { ...found, text: reply.text } : found
  const own = reply.toolCalls.map((c) => ({ ...c, name: names.has(c.name) ? c.name : likelyName(c.name, names), args: unfenced(c.args) }))
  const calls = own.length > 0 ? own : typed.calls
  if (reply.finish !== 'length') return { ...reply, text: typed.text, toolCalls: calls, finish: calls.length > 0 ? 'tool-calls' : reply.finish }
  // Cut off for length: a call that still reads as whole is kept, a half one never runs.
  return { ...reply, text: typed.text, toolCalls: calls.filter((c) => parsed(c.args) !== undefined), finish: 'length' }
}

/** `web.read`, `web-read` and `functions.web__read` all mean `web__read`, when exactly one tool fits. */
export function likelyName(name: string, names: ReadonlySet<string>): string {
  const flat = (s: string): string => s.toLowerCase().replace(/^functions?[._:]/, '').replace(/[^a-z0-9]+/g, '')
  const fits = [...names].filter((n) => flat(n) === flat(name))
  return fits.length === 1 ? fits[0]! : name
}

/**
 * Puts the details in the shape the tool asks for. Returns what was changed, so the model can be told. Used for reading
 * and drafting only: what a person is asked to say yes to is never touched.
 */
export function shapeArgs(args: unknown, schema: Schema): { args: unknown; notes: string[] } {
  const notes: string[] = []
  return { args: shape(args, schema, '', notes, 0), notes }
}

function shape(value: unknown, schema: Schema, at: string, notes: string[], depth: number): unknown {
  if (depth > 6) return value
  const kinds = kindsOf(schema)
  if (typeof value === 'string' && !kinds.includes('string')) {
    const text = value.trim()
    if (kinds.includes('array') || kinds.includes('object')) {
      const v = parsed(text)
      if (Array.isArray(v) ? kinds.includes('array') : isRecord(v) && kinds.includes('object')) return shape(v, schema, at, notes, depth + 1)
    }
    if ((kinds.includes('number') || kinds.includes('integer')) && /^-?\d{1,15}(\.\d{1,10})?$/.test(text)) return Number(text)
    if (kinds.includes('boolean') && /^(true|false)$/i.test(text)) return text.toLowerCase() === 'true'
    if (kinds.includes('null') && /^(null|none)?$/i.test(text)) return null
  }
  if (typeof value === 'number' && kinds.length === 1 && kinds[0] === 'string') return String(value)
  if (kinds.includes('array') && !kinds.includes('object') && value !== null && value !== undefined && !Array.isArray(value)) {
    const one = shape(value, items(schema), at, notes, depth + 1)
    if (fits(one, items(schema))) return [one]
  }
  if (Array.isArray(value)) return value.map((v, i) => shape(v, items(schema), `${at}[${i}]`, notes, depth + 1))
  if (!isRecord(value) || !isRecord(schema.properties)) return value
  const known = schema.properties as Record<string, Schema>
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : [])
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value)) {
    const inner = Object.prototype.hasOwnProperty.call(known, key) ? known[key]! : null
    if (!inner) {
      if (schema.additionalProperties === false) notes.push(`"${at}${key}" is not a field here and was left out${nearField(key, Object.keys(known).filter((k) => !Object.prototype.hasOwnProperty.call(value, k)))}`)
      else out[key] = v
      continue
    }
    if (v === null && !required.has(key) && !kindsOf(inner).includes('null')) continue
    out[key] = shape(v, inner, `${at}${key}.`, notes, depth + 1)
  }
  return out
}

/** The field it most likely meant, among those it did not fill. */
const nearField = (key: string, open: readonly string[]): string => { const [n] = nearest(key, open, (k) => [k], 1); return n ? `. Did you mean "${n.it}"?` : '' }

const items = (s: Schema): Schema => (isRecord(s.items) ? (s.items as Schema) : {})

function kindsOf(s: Schema): string[] {
  if (typeof s.type === 'string') return [s.type]
  if (Array.isArray(s.type)) return s.type as string[]
  const any = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : []) as Schema[]
  return any.flatMap(kindsOf)
}

function fits(v: unknown, s: Schema): boolean {
  const kinds = kindsOf(s)
  const kind = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
  return kinds.includes(kind) || (kind === 'number' && kinds.includes('integer'))
}

/** What the tool expects, in one short line for a model: `{ query: text, max?: number, kind: "a" | "b" }`. */
export function shortSchema(s: Schema, depth = 0): string {
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).slice(0, 12).map((v) => JSON.stringify(v)).join(' | ')
  if (s.const !== undefined) return JSON.stringify(s.const)
  const any = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : null) as Schema[] | null
  if (any) return any.slice(0, 6).map((x) => shortSchema(x, depth)).join(' | ')
  if (s.type === 'array') return `[${shortSchema(items(s), depth)}, …]`
  if (s.type === 'object' && isRecord(s.properties)) {
    if (depth > 2) return '{…}'
    const required = new Set(Array.isArray(s.required) ? (s.required as string[]) : [])
    return `{ ${Object.entries(s.properties as Record<string, Schema>).map(([k, v]) => `${k}${required.has(k) ? '' : '?'}: ${shortSchema(v, depth + 1)}`).join(', ')} }`
  }
  return s.type === 'string' ? 'text' : Array.isArray(s.type) ? (s.type as string[]).join(' | ') : typeof s.type === 'string' ? s.type : 'anything'
}

/** Details as JSON, forgiving only what cannot change their meaning: a code fence around them, a comma too many. */
export function parseArgs(text: string): unknown {
  const plain = unfenced(text)
  if (plain === '') return {}
  return parsed(plain) ?? parsed(plain.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (m) => (m === ',' ? '' : m)))
}

function unfenced(text: string): string {
  const m = /^\s*```[\w-]*\s*\n?([\s\S]*?)\n?\s*```\s*$/.exec(text)
  return (m ? m[1]! : text).trim()
}
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}
const loose = (text: string): unknown => (/^[[{]|^(true|false|null)$|^-?\d+(\.\d+)?$/.test(text) ? parsed(text) ?? text : text)
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
