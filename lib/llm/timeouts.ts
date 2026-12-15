/**
 * LLM time limits read through the one flag loader (B2 plan F-8): the B2
 * bundle raises them in config/flags.json, so the value that runs is the one
 * config_hash records, and a kill-switch override reaches it. Read per call,
 * not at module load.
 */
import { runtimeFlag } from '../config/overrides'

type Env = Record<string, string | undefined>

function positive(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/** Total time for one model request (stream, generate, router v2). */
export function requestTimeoutMs(env: Env = process.env): number {
  return positive(runtimeFlag('ASSISTANT_REQUEST_TIMEOUT_MS', env), 45_000)
}

/** Fetch-level limit for the local model (lib/llm/provider.ts localFetch). */
export function localLlmTimeoutMs(env: Env = process.env): number {
  return positive(runtimeFlag('LOCAL_LLM_TIMEOUT_MS', env), 25_000)
}
