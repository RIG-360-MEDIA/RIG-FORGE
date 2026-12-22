/**
 * Voice (F22, T30). Sound goes to the speech program on our own machine and nowhere else, and is never kept. Only text comes
 * back, into the person's message box: they read it and send it themselves, so a spoken "yes" can approve nothing.
 */
import { z } from 'zod'

import { outboundFetch } from './outbound'

export const MAX_SOUND = 10 * 1024 * 1024
export interface SpeechPlace { url: string; key: string }
export type Heard = { ok: true; text: string } | { ok: false; why: 'no-words' | 'speech-busy' | 'speech-not-working' }

const answer = z.object({ text: z.string().max(20_000) })

export async function hear(place: SpeechPlace, sound: Buffer, signal?: AbortSignal): Promise<Heard> {
  try {
    const res = await outboundFetch(`${place.url.replace(/\/+$/, '')}/hear`, {
      method: 'POST', body: sound, maxRedirects: 0, timeoutMs: 120_000, maxBytes: 100_000, signal,
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(sound.length), authorization: `Bearer ${place.key}` },
    }, { allowAddress: () => true }) // this one address comes from this installation's settings, never from a person or a model
    if (res.status === 503) return { ok: false, why: 'speech-busy' }
    if (res.status !== 200) return { ok: false, why: 'speech-not-working' }
    const text = answer.parse(JSON.parse(res.body.toString('utf8'))).text.replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\u200d' || c === '\u200c' ? c : ' ')).replace(/ +/g, ' ').trim()
    return text === '' ? { ok: false, why: 'no-words' } : { ok: true, text }
  } catch {
    return { ok: false, why: 'speech-not-working' }
  }
}
