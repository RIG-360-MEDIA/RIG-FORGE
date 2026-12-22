/**
 * Small models get the form of a tool call wrong more often than its meaning: thinking left in the answer, a call
 * written as text, a list sent as a string, null for "not given". These are put right here, in form only and never in
 * meaning. All of it is plain arithmetic on the reply, so the same reply always gives the same call.
 */
import type { ModelReply } from './model-door'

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
  // An answer that is nothing but one call in JSON.
  if (calls.length === 0 && take(unfenced(rest))) rest = ''
  // Made-up results after a typed call are the model's own words, not what a tool said.
  return { text: cutOut(rest, /<tool_response>/gi, /<\/tool_response>/gi, true, () => undefined).trim(), calls }
}

function asCall(body: string): { name: string; args: string } | null {
  const xml = /^\s*<?function=([\w.-]+)>([\s\S]*)$/i.exec(body)
  if (xml) {
    const args = Object.fromEntries([...xml[2]!.matchAll(/<parameter=([\w.-]+)>\s*([\s\S]*?)\s*<\/parameter>/gi)].map((m) => [m[1]!, loose(m[2]!)]))
    return { name: xml[1]!, args: JSON.stringify(args) }
  }
  const v = parsed(unfenced(body))
  if (!isRecord(v)) return null
  const inner = isRecord(v.function) ? v.function : v
  const args = inner.arguments ?? inner.parameters ?? inner.args
  if (typeof inner.name !== 'string' || args === undefined) return null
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
function likelyName(name: string, names: ReadonlySet<string>): string {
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
      if (schema.additionalProperties === false) notes.push(`"${at}${key}" is not a field here and was left out`)
      else out[key] = v
      continue
    }
    if (v === null && !required.has(key) && !kindsOf(inner).includes('null')) continue
    out[key] = shape(v, inner, `${at}${key}.`, notes, depth + 1)
  }
  return out
}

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
