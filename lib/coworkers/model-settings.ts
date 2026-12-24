/**
 * How each model wants to be asked. Every maker gives its own numbers, and a wrong one makes a good model repeat itself
 * or answer badly, so nothing is sent that was not set for that model. Kept as data in the model list, checked here.
 */
import { z } from 'zod'

import { hoursSchema } from './model-hours'

const warmth = z.strictObject({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().gt(0).max(1).optional(),
  topK: z.number().int().min(1).max(1000).optional(),
  minP: z.number().min(0).max(1).optional(),
  presencePenalty: z.number().min(-2).max(2).optional(),
  repetitionPenalty: z.number().min(0.5).max(2).optional(),
})
type Warmth = z.infer<typeof warmth>

export const modelSettings = z.strictObject({
  /** How many tools it may see at once. Small models choose badly from many. */
  tools: z.number().int().min(10).max(100).optional(),
  /** When the model answers without thinking first. */
  plain: warmth.optional(),
  /** Only for models that can think first. */
  thinking: z.strictObject({
    warmth: warmth.optional(),
    /** Where the service wants to be told: `template` for our own servers, `body` for most outside ones, `none` when it cannot be turned off. */
    told: z.enum(['template', 'body', 'none']),
    /** The levels it knows, lowest first. Empty: it has none. */
    levels: z.array(z.string().regex(/^[a-z-]{2,20}$/)).max(6),
    /** Tokens kept free for thinking, on top of the answer. */
    room: z.number().int().min(0).max(100_000),
    /** The same for thinking as hard as it can. Left out: the same as `room`. */
    deepRoom: z.number().int().min(0).max(100_000).optional(),
    /** Give its earlier thinking back to it. Some models work better so in long jobs. */
    keep: z.boolean(),
  }).optional(),
  /** How many questions its machine takes at the same moment. Left out: what the worker was told. */
  atOnce: z.number().int().min(1).max(64).optional(),
  /** Its machine is on only between these times. */
  hours: hoursSchema.optional(),
})
export type ModelSettings = z.infer<typeof modelSettings>

/** How hard to think at one step. `off` is for small side jobs. */
export const THINK = ['off', 'light', 'normal', 'deep'] as const
export type Think = (typeof THINK)[number]

/** From the makers' own pages. Qwen3.8-27B: https://huggingface.co/Qwen/Qwen3.8-27B, read on 23 December 2026. */
export const PRESETS: Readonly<Record<string, ModelSettings>> = {
  'qwen3.8': {
    plain: { temperature: 0.7, topP: 0.8, topK: 20, minP: 0, presencePenalty: 1.5, repetitionPenalty: 1 },
    thinking: { warmth: { temperature: 1, topP: 0.95, topK: 20, minP: 0, presencePenalty: 0, repetitionPenalty: 1 }, told: 'template', levels: ['low', 'medium', 'xhigh'], room: 6000, keep: true },
  },
  // Muse Glimmer 1.5 on our own DGX Spark. It always thinks ("none" is an error there) and its thinking counts as writing.
  'muse-glimmer-1.5': {
    thinking: { told: 'none', levels: ['low', 'medium', 'high'], room: 6000, deepRoom: 14_000, keep: false },
    atOnce: 8, hours: { from: '18:07', to: '08:55' },
  },
  other: {},
}

export const thinks = (s: ModelSettings, think: Think): boolean => s.thinking !== undefined && (think !== 'off' || s.thinking.told === 'none')
/** Tokens the answer may take on top of what was asked for, because the thinking counts as writing. */
export const thinkingRoom = (s: ModelSettings, think: Think): number => (thinks(s, think) ? (think === 'deep' ? s.thinking!.deepRoom : undefined) ?? s.thinking!.room : 0)

/** `light` is the lowest level it knows, `deep` the highest, `normal` the middle. */
function levelOf(levels: readonly string[], think: Think): string | null {
  if (levels.length === 0) return null
  return levels[think === 'light' || think === 'off' ? 0 : think === 'deep' ? levels.length - 1 : Math.floor((levels.length - 1) / 2)]!
}

/** The level for one step, or null when it has none or answers without thinking. */
export const effortOf = (s: ModelSettings, think: Think): string | null => (thinks(s, think) ? levelOf(s.thinking!.levels, think) : null)

const NAMES: ReadonlyArray<[keyof Warmth, string]> = [['temperature', 'temperature'], ['topP', 'top_p'], ['topK', 'top_k'], ['minP', 'min_p'], ['presencePenalty', 'presence_penalty'], ['repetitionPenalty', 'repetition_penalty']]

/** The part of the request that says how to answer. */
export function wireSettings(s: ModelSettings, think: Think): Record<string, unknown> {
  const on = thinks(s, think)
  const w = (on ? s.thinking!.warmth : s.plain) ?? {}
  const out: Record<string, unknown> = Object.fromEntries(NAMES.flatMap(([ours, theirs]) => (w[ours] === undefined ? [] : [[theirs, w[ours]]])))
  if (!s.thinking) return out
  const level = effortOf(s, think)
  if (level) out.reasoning_effort = level
  const switches = { enable_thinking: on, ...(on ? { preserve_thinking: s.thinking.keep } : {}) }
  if (s.thinking.told === 'template') out.chat_template_kwargs = switches
  if (s.thinking.told === 'body') Object.assign(out, switches)
  return out
}
