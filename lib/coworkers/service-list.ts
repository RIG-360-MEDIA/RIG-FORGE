/** Which models a service offers to this key, read from its own list. Every service writes it in its own way, and most say little. */
import { z } from 'zod'

import { noHidden } from './letters'
import { cutText } from './record'
import type { Lists, Service } from './services'

/** What is null, the service does not say: then the admin fills it in. */
export interface Offer {
  id: string
  name: string
  reads: number | null
  writes: number | null
  /** For a million tokens, in dollars, as the service says it. */
  dollars: { in: number; out: number } | null
  pictures: boolean | null
  tools: boolean | null
  /** How hard it can be told to think, lowest first. */
  levels: string[]
}
const MOST = 2000
const ID = /^[\w.:/@+-]{1,200}$/

const size = z.number().int().positive().nullish().catch(null)
const yes = z.object({ supported: z.boolean() }).nullish().catch(null)
const list = <T extends z.ZodType>(key: string, row: T) => z.object({ [key]: z.array(z.unknown()) }).transform((o) => (o[key] as unknown[]).flatMap((r): z.output<T>[] => { const p = row.safeParse(r); return p.success ? [p.data] : [] }))

const EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const perMillion = (v: string | null | undefined): number | null => { const n = Number(v ?? NaN); return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e12) / 1e6 : null }

const NOTHING = { reads: null, writes: null, dollars: null, pictures: null, tools: null, levels: [] as string[] }
const READ: Readonly<Record<Lists, (body: unknown) => Offer[]>> = {
  plain: (b) => list('data', z.object({ id: z.string() })).parse(b).map((m) => ({ ...NOTHING, id: m.id, name: m.id })),
  groq: (b) => list('data', z.object({ id: z.string(), active: z.boolean().nullish(), context_window: size, max_completion_tokens: size })).parse(b)
    .filter((m) => m.active !== false).map((m) => ({ ...NOTHING, id: m.id, name: m.id, reads: m.context_window ?? null, writes: m.max_completion_tokens ?? null })),
  openrouter: (b) => list('data', z.object({
    id: z.string(), name: z.string().nullish(), context_length: size, top_provider: z.object({ max_completion_tokens: size }).nullish().catch(null), architecture: z.object({ input_modalities: z.array(z.string()).nullish() }).nullish().catch(null),
    pricing: z.object({ prompt: z.string().nullish(), completion: z.string().nullish() }).nullish().catch(null), supported_parameters: z.array(z.string()).nullish().catch(null),
  })).parse(b).map((m) => {
    const [i, o] = [perMillion(m.pricing?.prompt), perMillion(m.pricing?.completion)]
    return { id: m.id, name: m.name ?? m.id, reads: m.context_length ?? null, writes: m.top_provider?.max_completion_tokens ?? null, dollars: i !== null && o !== null ? { in: i, out: o } : null, pictures: m.architecture?.input_modalities?.includes('image') ?? null, tools: m.supported_parameters?.includes('tools') ?? null, levels: [] }
  }),
  claude: (b) => list('data', z.object({
    id: z.string(), display_name: z.string().nullish(), max_input_tokens: size, max_tokens: size, lifecycle: z.string().nullish(),
    capabilities: z.object({ image_input: yes, effort: z.object(Object.fromEntries(EFFORT.map((e) => [e, yes]))).nullish().catch(null) }).nullish().catch(null),
  })).parse(b).filter((m) => m.lifecycle !== 'retired').map((m) => ({
    id: m.id, name: m.display_name ?? m.id, reads: m.max_input_tokens ?? null, writes: m.max_tokens ?? null, dollars: null, pictures: m.capabilities?.image_input?.supported ?? null, tools: null,
    levels: EFFORT.filter((e) => (m.capabilities?.effort as Partial<Record<string, { supported: boolean } | null>> | null | undefined)?.[e]?.supported),
  })),
  gemini: (b) => list('models', z.object({ name: z.string(), displayName: z.string().nullish(), inputTokenLimit: size, outputTokenLimit: size, supportedGenerationMethods: z.array(z.string()).nullish() })).parse(b)
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent') ?? true).map((m) => ({ ...NOTHING, id: m.name.replace(/^models\//, ''), name: m.displayName ?? m.name, reads: m.inputTokenLimit ?? null, writes: m.outputTokenLimit ?? null })),
}

/** One page is enough: each service gives up to a thousand. */
export const listAddress = (s: Service, address: string): string => `${address.replace(/\/+$/, '')}/models${s.lists === 'claude' ? '?limit=1000' : s.lists === 'gemini' ? '?pageSize=1000' : ''}`
/** Throws when it is no list at all. Names from outside are cleaned before anybody reads them. */
export function readOffers(s: Service, body: unknown): Offer[] {
  const seen = new Set<string>()
  return READ[s.lists](body).filter((m) => ID.test(m.id) && !seen.has(m.id) && seen.add(m.id)).slice(0, MOST)
    .map((m) => ({ ...m, name: cutText(noHidden(m.name).replace(/\s+/g, ' ').trim(), 80) || m.id })).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1))
}
