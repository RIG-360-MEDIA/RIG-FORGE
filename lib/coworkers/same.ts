/** When two requests are the same one. A card a person said no to must not come back because a space or a capital changed. */
import { canonicalJson, sha256Hex } from './canonical'
import type { ActionDef } from './tools'
import { isRecord } from './words'

/** The details as the coworker gave them. Null when they cannot be written down at all. */
export function askedHash(tool: string, action: string, args: unknown): string | null {
  try { return sha256Hex(canonicalJson({ v: 1, tool, action, args: args ?? null })) } catch { return null }
}

const plain = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[“”„]/g, '"').replace(/[‘’`]/g, "'").replace(/[‐-―]/g, '-').replace(/\s+/g, ' ').replace(/ ?([.,;:!?()]) ?/g, '$1').trim()
const loosely = (v: unknown): unknown => (typeof v === 'string' ? plain(v) : Array.isArray(v) ? v.map(loosely) : isRecord(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, loosely(x)])) : v)

/** `files[].seen` names a detail in every line of a list. */
const without = (args: Record<string, unknown>, passing: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(args).filter(([k]) => !passing.includes(k)).map(([k, v]) => {
    const inside = passing.filter((p) => p.startsWith(`${k}[].`)).map((p) => p.slice(k.length + 3))
    return [k, inside.length > 0 && Array.isArray(v) ? v.map((x) => (isRecord(x) ? without(x, inside) : x)) : v]
  }))
/** `passing`: details that only say where something stood at that moment, such as the number of a window. */
export function sameHash(tool: string, action: string, args: unknown, passing: readonly string[] = []): string {
  const kept = isRecord(args) ? without(args, passing) : args
  return sha256Hex(canonicalJson({ v: 1, tool, action, args: loosely(kept) }))
}

/** One mark for a filled form: its page, its button and its values, whichever tool sends it. Null for anything else. */
export function formMark(def: ActionDef<unknown>, args: unknown): string | null {
  const f = def.form?.(args) ?? null
  if (!f || !URL.canParse(f.address)) return null
  const u = new URL(f.address)
  u.hash = ''
  const values = Object.entries(f.values).map(([k, v]) => [plain(k).replace(/[\s:*]+$/, ''), plain(v)]).filter(([, v]) => v !== '').sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0))
  return values.length > 0 ? sha256Hex(`form.${canonicalJson({ page: u.href, button: plain(f.button), values })}`) : null
}

/** The people a send goes to, hashed. A web address is a place, not a person: ten forms on one portal are ten different things. */
export function whomHashes(def: ActionDef<unknown>, args: unknown): string[] {
  if (def.risk !== 'S') return []
  const people = def.toWhom?.(args) ?? (def.outgoing?.(args) ?? []).filter((o) => o.kind === 'address' && /^[^\s@/]+@[^\s@/]+$/.test(o.value.trim())).map((o) => o.value)
  return [...new Set(people.map((p) => sha256Hex(`whom.${plain(p)}`)))].sort()
}
