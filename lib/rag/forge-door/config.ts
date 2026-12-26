/**
 * The switch of the new chat engine ("the door", services/forge-memory/forge_memory/door).
 *
 *   FORGE_DOOR        "on" = on for the organisations below; anything else = off
 *   FORGE_DOOR_FIRMS  {"<organizationId>": {"firm": "<key>", "key": "<secret>"}}
 *   FORGE_DOOR_URL    optional; default is the office connector + "/door"
 *   FORGE_DOOR_LIBRARY  the name of the library that may answer; unset = any library that holds something
 *
 * An organisation without an entry never uses the door. A map that is broken
 * anywhere switches the door off for everybody: guessing which entry is right
 * could send one firm's question with another firm's key.
 */
import { z } from 'zod'

type Env = Record<string, string | undefined>

/** What one organisation needs to reach the door. Holds a secret: never log it. */
export interface DoorAccess {
  readonly firm: string
  readonly key: string
  readonly base: string
  /** Set: answers from any other library are not taken. */
  readonly library?: string
}

const ENTRY = z.object({
  firm: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  key: z.string().min(16).regex(/^\S+$/),
})
const FIRMS = z.record(z.string().min(1), ENTRY)
type Entry = z.infer<typeof ENTRY>

/** The last map that was read, so it is parsed, and complained about, once. */
let known: { raw: string; firms: ReadonlyMap<string, Entry> } | null = null

function parseFirms(raw: string): Map<string, Entry> | null {
  let json: unknown
  try { json = JSON.parse(raw) } catch { return null }
  const parsed = FIRMS.safeParse(json)
  if (!parsed.success) return null
  const entries = Object.entries(parsed.data)
  // Two organisations behind one firm or one key would read each other's files.
  const apart = new Set(entries.map(([, e]) => e.firm)).size === entries.length && new Set(entries.map(([, e]) => e.key)).size === entries.length
  return entries.length > 0 && apart ? new Map(entries) : null
}

function firmsOf(raw: string): ReadonlyMap<string, Entry> {
  if (known?.raw === raw) return known.firms
  const firms = parseFirms(raw)
  if (!firms) {
    console.error('[forge-door] FORGE_DOOR is on, but FORGE_DOOR_FIRMS is missing or not usable (JSON, a firm and a key of 16 signs or more for each organisation, none used twice). The new chat engine stays off.')
  }
  known = { raw, firms: firms ?? new Map() }
  return known.firms
}

function baseUrl(env: Env): string | null {
  const own = env.FORGE_DOOR_URL?.trim()
  if (own) return own.replace(/\/+$/, '')
  const connector = env.TRIJYA_NAS_BASE_URL?.trim()
  return connector ? `${connector.replace(/\/+$/, '')}/door` : null
}

/** The door for this organisation, or null: switched off, no entry, or no address. */
export function doorFor(organizationId: string, env: Env = process.env): DoorAccess | null {
  if (env.FORGE_DOOR?.trim() !== 'on') return null
  const entry = firmsOf(env.FORGE_DOOR_FIRMS?.trim() ?? '').get(organizationId)
  const base = baseUrl(env)
  const library = env.FORGE_DOOR_LIBRARY?.trim()
  return entry && base ? { firm: entry.firm, key: entry.key, base, ...(library ? { library } : {}) } : null
}

/** For requests that come the other way (the engine asking for app facts): which organisation and key belong to this firm. */
export function byFirm(firm: string, env: Env = process.env): { organizationId: string; key: string } | null {
  if (env.FORGE_DOOR?.trim() !== 'on') return null
  for (const [organizationId, entry] of firmsOf(env.FORGE_DOOR_FIRMS?.trim() ?? '')) {
    if (entry.firm === firm) return { organizationId, key: entry.key }
  }
  return null
}

/** Is there anything that can answer in the chat? An outside model with a key, or the door. ASSISTANT_ENABLED stays the switch for all of it. */
export function chatIsOn(organizationId: string, outsideModel: boolean, env: Env = process.env): boolean {
  return outsideModel || (env.ASSISTANT_ENABLED === 'true' && doorFor(organizationId, env) !== null)
}
