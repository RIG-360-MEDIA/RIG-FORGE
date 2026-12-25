/**
 * Voice (F22, T30). Sound goes to the speech program on our own machine and nowhere else, and is never kept. Only text comes
 * back: into the person's message box, or into a spoken talk (live-talk.ts). A spoken "yes" can approve nothing.
 */
import { z } from 'zod'

import { noHidden } from './letters'
import { outboundFetch } from './outbound'
import { Names } from './voice-names'

export const MAX_SOUND = 10 * 1024 * 1024
export interface SpeechPlace { url: string; key: string }
/** The speech program on our own machine, from this installation's settings. Without it there is no microphone. */
export const speechFrom = (env: Readonly<Record<string, string | undefined>>): SpeechPlace | null => { const [url, key] = [env.COWORKERS_SPEECH_URL ?? '', env.COWORKERS_SPEECH_KEY ?? '']; return /^https?:\/\//.test(url) && key !== '' ? { url, key } : null }
export type Heard = { ok: true; text: string } | { ok: false; why: 'no-words' | 'speech-busy' | 'speech-not-working' }

const answer = z.object({ text: z.string().max(20_000) })

const HINTS = 50
const HINT_CHARS = 700
/** As many names as fit into the hint of the speech program. More would push out what it has just heard. */
export function hintOf(names: readonly string[]): string {
  let out = ''
  for (const n of names.slice(0, HINTS)) { const next = out === '' ? n : `${out}, ${n}`; if (next.length > HINT_CHARS) break; out = next }
  return out
}
const hintHeader = (hint: string): Record<string, string> => (hint ? { 'x-names': Buffer.from(hint, 'utf8').toString('base64') } : {})
const tidy = (s: string): string => noHidden(s, ' ').replace(/\s+/g, ' ').trim()
const flat = (s: string): string => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).join(' ')

/** `names`: people, projects and words this person may well say, the likeliest first (voice-store.ts). */
export async function hear(place: SpeechPlace, sound: Buffer, signal?: AbortSignal, names: readonly string[] = []): Promise<Heard> {
  const hint = hintOf(names)
  try {
    const res = await outboundFetch(`${place.url.replace(/\/+$/, '')}/hear`, {
      method: 'POST', body: sound, maxRedirects: 0, timeoutMs: 120_000, maxBytes: 100_000, signal,
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(sound.length), authorization: `Bearer ${place.key}`, ...hintHeader(hint) },
    }, { allowAddress: () => true }) // this one address comes from this installation's settings, never from a person or a model
    if (res.status === 503) return { ok: false, why: 'speech-busy' }
    if (res.status !== 200) return { ok: false, why: 'speech-not-working' }
    const text = tidy(answer.parse(JSON.parse(res.body.toString('utf8'))).text)
    // In silence such a program sometimes says its own hint back.
    if (text === '' || (flat(text).split(' ').length >= 3 && ` ${flat(hint)} `.includes(` ${flat(text)} `))) return { ok: false, why: 'no-words' }
    return { ok: true, text: new Names(names).right(text) }
  } catch {
    return { ok: false, why: 'speech-not-working' }
  }
}

export type HeardPart = { ok: true; lines: Array<{ at: number; text: string }>; /** Where the next part begins, and how long the whole is, in seconds. */ to: number; of: number } | { ok: false; why: 'speech-busy' | 'speech-not-working' | 'not-readable' }
const part = z.object({ lines: z.array(z.object({ at: z.number().min(0), text: z.string().max(5000) })).max(2000), to: z.number(), of: z.number().max(6 * 3600) })
/** About two minutes of a long recording, beginning at `from` seconds. The program ends it between two sentences. */
export async function hearPart(place: SpeechPlace, sound: Buffer, from: number, names: readonly string[] = [], signal?: AbortSignal): Promise<HeardPart> {
  try {
    const res = await outboundFetch(`${place.url.replace(/\/+$/, '')}/hear-part`, {
      method: 'POST', body: sound, maxRedirects: 0, timeoutMs: 600_000, maxBytes: 1_000_000, signal,
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(sound.length), authorization: `Bearer ${place.key}`, 'x-from': String(from), ...hintHeader(hintOf(names)) },
    }, { allowAddress: () => true }) // the address of this installation's settings, as above
    if (res.status === 503) return { ok: false, why: 'speech-busy' }
    if (res.status === 422 || res.status === 413) return { ok: false, why: 'not-readable' }
    const p = res.status === 200 ? part.parse(JSON.parse(res.body.toString('utf8'))) : null
    // A part that goes nowhere would be asked for again and again.
    if (!p || p.to <= from) return { ok: false, why: 'speech-not-working' }
    const right = new Names(names)
    return { ok: true, to: p.to, of: p.of, lines: p.lines.map((l) => ({ at: l.at, text: right.right(tidy(l.text)) })).filter((l) => l.text !== '') }
  } catch {
    return { ok: false, why: 'speech-not-working' }
  }
}
