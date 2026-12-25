/**
 * How much a model's machine reads at once, as the machine itself says. Some machines of our own say nothing when a text is
 * longer than they are set up for: they drop the start or the middle, and with it the request or our rules. The number in
 * the model list is typed by a person, so it is held against the machine's own, and the smaller one counts.
 */
import type { ModelReply, ModelRow } from './model-door'
import { isRecord } from './words'

/** Null: it does not say. Never throws for a machine that is away or knows no such question. */
export type SizeReader = (model: ModelRow, signal: AbortSignal) => Promise<number | null>

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)
const rowsOf = (v: unknown, key: string): Array<Record<string, unknown>> => (isRecord(v) && Array.isArray(v[key]) ? v[key] : Array.isArray(v) ? v : []).filter(isRecord)
const isIt = (row: Record<string, unknown>, name: string): boolean => [row.id, row.name, row.model].some((x) => typeof x === 'string' && (x === name || x === `${name}:latest`))

/** Ollama: what is loaded now, with the length it was loaded with. This is the one that counts, not what the model could do. */
export const fromLoaded = (body: unknown, name: string): number | null => rowsOf(body, 'models').filter((r) => isIt(r, name)).map((r) => count(r.context_length)).find((n) => n !== null) ?? null
/** The common list of models. Each family of servers has its own word for it, and most say nothing. */
export const fromList = (body: unknown, name: string): number | null =>
  rowsOf(body, 'data').filter((r) => isIt(r, name)).map((r) => count(r.max_model_len) ?? count(r.context_length) ?? count(r.context_window) ?? count(r.max_context_length)).find((n) => n !== null) ?? null
/** llama.cpp, which serves one model. */
export const fromProps = (body: unknown): number | null => (isRecord(body) && isRecord(body.default_generation_settings) ? count(body.default_generation_settings.n_ctx) : null)

/** Outside services are only asked for their list. The other two questions are for machines of our own. */
export async function readSize(m: Pick<ModelRow, 'address' | 'remoteModel' | 'isPrivate'>, get: (url: string) => Promise<unknown>): Promise<number | null> {
  const base = m.address.replace(/\/+$/, '')
  const root = new URL(base).origin
  if (!m.isPrivate) return fromList(await get(`${base}/models`), m.remoteModel)
  return fromLoaded(await get(`${root}/api/ps`), m.remoteModel) ?? fromList(await get(`${base}/models`), m.remoteModel) ?? fromProps(await get(`${root}/props`))
}

/** What the talk of a job may take: the thinking of the model needs a part of what it reads. `reads`: what its machine says. */
export function workRoom(m: Pick<ModelRow, 'contextTokens' | 'settings'>, reads: number | null = null): number {
  const most = Math.min(m.contextTokens, reads ?? m.contextTokens)
  return Math.floor(Math.max(most - (m.settings.thinking?.room ?? 0), most / 2))
}

const FRESH_MS = 10 * 60_000
/** A machine that says nothing (yet): Ollama only knows once the model is loaded. */
const ASK_AGAIN_MS = 60_000
const PATIENCE_MS = 4000

/** Remembers what the machines said. One for a whole worker program. */
export class ModelSizes {
  private readonly said = new Map<string, { reads: number | null; at: number }>()
  private readonly asking = new Map<string, Promise<number | null>>()

  constructor(private readonly cfg: { read: SizeReader; now?: () => number; /** The list says more than the machine reads: somebody should set them to the same number. */ onLess?: (modelId: string, reads: number, listed: number) => void }) {}

  private now = (): number => (this.cfg.now ?? Date.now)()
  private key = (m: ModelRow): string => `${m.address} ${m.remoteModel}`

  asked = (m: ModelRow): boolean => this.said.has(this.key(m))
  known = (m: ModelRow): number | null => this.said.get(this.key(m))?.reads ?? null
  /** The smaller of the two numbers. */
  room = (m: ModelRow): number => Math.min(m.contextTokens, this.known(m) ?? m.contextTokens)

  /** Only for machines of our own: an outside service refuses what is too long, in words. */
  async learn(m: ModelRow): Promise<number | null> {
    if (!m.isPrivate) return null
    const key = this.key(m)
    const had = this.said.get(key)
    if (had && this.now() - had.at < (had.reads === null ? ASK_AGAIN_MS : FRESH_MS)) return had.reads
    const open = this.asking.get(key)
    if (open) return open
    const asked = this.cfg.read(m, AbortSignal.timeout(PATIENCE_MS)).catch(() => null).then((reads) => {
      // It said so before and says nothing now, for example because it is just being loaded: the last word stays.
      const now = reads ?? had?.reads ?? null
      this.said.set(key, { reads: now, at: this.now() })
      if (now !== null && now < m.contextTokens && now !== had?.reads) this.cfg.onLess?.(m.id, now, m.contextTokens)
      return now
    }).finally(() => this.asking.delete(key))
    this.asking.set(key, asked)
    return asked
  }
}

/**
 * Was this answer given on a text with a part missing? Certain when even our lowest count does not fit. Else when it might
 * not have fitted and the machine itself counted far less than was sent.
 */
export function cutShort(sentBytes: number, reply: Pick<ModelReply, 'tokensIn'>, reads: number, leastAnswer: number): boolean {
  if (Math.ceil(sentBytes / 5) + leastAnswer > reads) return true
  return Math.ceil(sentBytes / 3) > reads && reply.tokensIn < sentBytes / 9
}
