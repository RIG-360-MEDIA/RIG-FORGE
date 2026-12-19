/**
 * P5 answer flags (plan 15-P5-ANSWER section 4, "Flags"; 03 section 2.4).
 *
 * Every P5 mechanism is off unless its flag is "1" or "true" (the one flag
 * grammar, config/flags.json flagGrammar; RT-B-09), so merging changes
 * nothing in production. Each is a quality flag in config/flags.json read
 * through runtimeSwitch(), so the kill-switch (ST0.02.06) turns it off on
 * its own and the B0 preset turns all of them off (B2 plan F-4). Each flag is switched on
 * in its own production window (S5.12, RT1-04), in the plan's order:
 * RAG_VERIFY_V2 first (RT2-06).
 *
 *   RAG_ANSWER_MODES  router v2 classes (S5.03), sufficiency check with one
 *                     widen and informed abstention (S5.04), answer-mode
 *                     prompt with authority order and citation check (S5.06)
 *   RAG_CALCULATOR    figures computed in code from cited cells (S5.08)
 *   RAG_VERIFY_V2     figure check by row: flag, never delete (S5.09)
 *   RAG_CLARIFY_V2    multi-turn slot state, one question at a time (S5.05)
 *   (RAG_HINDI_RENDER, S5.10, is not listed until it has a hook: RT-B-20.)
 */

export const P5_FLAGS = ['RAG_VERIFY_V2', 'RAG_ANSWER_MODES', 'RAG_CALCULATOR', 'RAG_CLARIFY_V2'] as const
export type P5Flag = (typeof P5_FLAGS)[number]

import { runtimeSwitch } from '../../config/overrides'

type Env = Record<string, string | undefined>

/** On when the flag (override > env > config/flags.json) is "1" or "true" (any case, trimmed). Anything else is off. */
export function flagOn(name: P5Flag, env: Env = process.env): boolean {
  return runtimeSwitch(name, env)
}

/** Every P5 flag's state, for /api/config-status and the answer trace. */
export function p5Flags(env: Env = process.env): Record<P5Flag, boolean> {
  return Object.fromEntries(P5_FLAGS.map((f) => [f, flagOn(f, env)])) as Record<P5Flag, boolean>
}

export const answerModesOn = (env: Env = process.env) => flagOn('RAG_ANSWER_MODES', env)
export const calculatorOn = (env: Env = process.env) => flagOn('RAG_CALCULATOR', env)
export const verifyV2On = (env: Env = process.env) => flagOn('RAG_VERIFY_V2', env)
export const clarifyV2On = (env: Env = process.env) => flagOn('RAG_CLARIFY_V2', env)
