import { z } from 'zod'

import { addVoiceWord, dropVoiceWord, voiceWords } from '@/lib/coworkers/voice-store'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Names and words the speech program should know. `whole`: for the whole firm, admins only. */
export const GET = route(async (c) => ({ words: await voiceWords(c.db, c.who) }))

export const POST = route(async (c, body) => {
  if ('drop' in body) return (await dropVoiceWord(c.db, c.who, body.drop)) ? { ok: true } : refused('not-allowed', 404)
  const r = await addVoiceWord(c.db, c.who, body.word, body.whole)
  return r.ok ? { id: r.id } : refused(r.why)
}, z.union([z.strictObject({ word: z.string().min(2).max(60), whole: z.boolean() }), z.strictObject({ drop: z.string().max(60) })]))
