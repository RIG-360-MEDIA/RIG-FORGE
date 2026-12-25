/**
 * Asks Google's Gemini models in their own form. From https://aistudio.google.com/api-reference/generate-content, read on
 * 24 December 2026: the model is called "model", results go back under the name of the tool and in the order of the calls,
 * and each first call of a round carries a signature that must come back with it.
 */
import { z } from 'zod'

import { effortOf } from './model-settings'
import { argsAsObject, seal, systemOf, unseal, writer, type Ask, type Wire } from './wire'

type Part = Record<string, unknown>
interface Content { role: 'user' | 'model'; parts: Part[] }
/** Google's own word for a call that another model made, or whose signature is gone. */
const NO_SIGN = 'skip_thought_signature_validator'
/** `at`: the number of the call, or the text. */
interface Sign { at: number | 'text'; sign: string }

function contents(ask: Ask, by: string): Content[] {
  const names = new Map(ask.messages.flatMap((m) => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => [c.id, c.name] as const) : [])))
  const out: Content[] = []
  let results = false
  for (const m of ask.messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      const part = { functionResponse: { id: m.callId, name: names.get(m.callId) ?? 'tool', response: { result: m.text } } }
      if (results) out.at(-1)!.parts.push(part)
      else out.push({ role: 'user', parts: [part] })
      results = true
      continue
    }
    results = false
    if (m.role === 'user') { out.push({ role: 'user', parts: [{ text: m.text || '(nothing)' }, ...(m.image ? [{ inlineData: { mimeType: m.image.type, data: m.image.data } }] : [])] }); continue }
    const signs = (unseal(m.thought, by)?.parts ?? []) as Sign[]
    const signOf = (at: Sign['at']): { thoughtSignature?: string } => { const s = signs.find((x) => x.at === at); return s ? { thoughtSignature: s.sign } : at === 0 ? { thoughtSignature: NO_SIGN } : {} }
    const calls = (m.toolCalls ?? []).map((c, i) => ({ functionCall: { id: c.id, name: c.name, args: argsAsObject(c.args) }, ...signOf(i) }))
    out.push({ role: 'model', parts: [...(m.text.trim() === '' && calls.length > 0 ? [] : [{ text: m.text || '(nothing)', ...signOf('text') }]), ...calls] })
  }
  return out
}

const count = z.number().int().min(0).nullish()
const reply = z.object({
  candidates: z.array(z.object({ finishReason: z.string().nullish(), content: z.object({ parts: z.array(z.looseObject({})).nullish() }).nullish() })).nullish(),
  promptFeedback: z.object({ blockReason: z.string().nullish() }).nullish(),
  usageMetadata: z.object({ promptTokenCount: count, candidatesTokenCount: count, thoughtsTokenCount: count, toolUsePromptTokenCount: count }),
})
const fn = z.object({ id: z.string().nullish(), name: z.string(), args: z.record(z.string(), z.unknown()).nullish() })

export const geminiWire: Wire = {
  path: (m) => `/models/${encodeURIComponent(m.remoteModel)}:generateContent`,
  body: (m, ask) => {
    const system = systemOf(ask)
    const level = effortOf(m.settings, ask.think)
    return {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents: contents(ask, writer(m)),
      ...(ask.tools.length > 0 ? { tools: [{ functionDeclarations: ask.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] } : {}),
      generationConfig: { maxOutputTokens: ask.maxOutput, ...(level ? { thinkingConfig: { thinkingLevel: level.toUpperCase() } } : {}) },
    }
  },
  read: (m, body) => {
    const r = reply.parse(body)
    const [c] = r.candidates ?? []
    const u = r.usageMetadata
    const used = { tokensIn: (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0), tokensOut: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) }
    const [stopped, cut] = [c?.finishReason === 'STOP', c?.finishReason === 'MAX_TOKENS']
    // Refused, or a call it could not write properly: nothing of it may be used.
    if (!stopped && !cut) return { text: '', toolCalls: [], finish: 'other', ...used }
    const parts = (c?.content?.parts ?? []).filter((p) => p.thought !== true)
    const said = parts.filter((p) => typeof p.text === 'string')
    const calls = stopped ? parts.filter((p) => p.functionCall !== undefined) : []
    const signs: Sign[] = [...calls.map((p, i) => ({ at: i, sign: p.thoughtSignature })), ...said.slice(-1).map((p) => ({ at: 'text' as const, sign: p.thoughtSignature }))].filter((s): s is Sign => typeof s.sign === 'string')
    return {
      text: said.map((p) => p.text).join(''), toolCalls: calls.map((p, i) => { const f = fn.parse(p.functionCall); return { id: f.id || `call${i}`, name: f.name, args: JSON.stringify(f.args ?? {}) } }),
      finish: calls.length > 0 ? 'tool-calls' : cut ? 'length' : 'stop', ...used, ...seal({ by: writer(m), parts: signs }),
    }
  },
}
