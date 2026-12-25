/**
 * Asks one model four small things through the model door, for an admin: a short answer, a tool, a long text, a picture. The
 * door says only "it failed", which is right for a job. Here the reason is wanted, so the call is watched on its way out.
 */
import type { CheckRow } from './checks'
import type { CoworkerDb } from './db'
import { noHidden } from './letters'
import { ModelDoor, ModelFault, NO_LIMIT, type DoorAnswer, type ModelAsk, type ModelCaller, type ModelReply, type ModelRow } from './model-door'
import type { ModelChecked, PartId, PartResult } from './model-checks'
import type { SizeReader } from './model-size'
import type { FairQueue } from './queue'
import { cutText } from './record'
import { issueTicket, type TicketKeys, type TicketSubject } from './ticket'
import { isRecord } from './words'

/** The parts the model itself is asked. How much it reads is asked of its machine. */
type Asked = Exclude<PartId, 'size'>
/** One question may take this long, and the whole check this long, waiting in line included. */
const ONE_MS = 4 * 60_000
export const WHOLE_MS = 30 * 60_000
/** Longer than this for a small thing, and a job of twenty steps takes a person's whole break. */
const SLOW_MS: Readonly<Record<Asked, number>> = { plain: 20_000, tools: 30_000, long: 90_000, picture: 60_000 }
/** The long text: half of what the model says it can read, and never more than this many of its words. */
const MOST_LONG = 20_000
const CODE = 'K7-2043'
const RED = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsEty/SMZxwi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywI0tEEAQMmdlAAAAABJRU5ErkJggg=='

const user = (text: string): ModelAsk => ({ messages: [{ role: 'system', text: 'You are being tested. Do exactly what is asked, in as few words as possible.' }, { role: 'user', text }], maxOutput: 300, think: 'off' })
/** The thing to find stands at the very start: a machine that is set up too small quietly drops the start first. */
function longText(contextTokens: number): string {
  const lines = Math.floor(Math.min(contextTokens / 2, MOST_LONG) / 16)
  return [`The gate code is ${CODE}.`, ...Array.from({ length: lines }, (_, i) => `Line ${i + 1}: the store has ${(i * 37) % 900} bags of cement and ${(i * 11) % 70} doors.`), 'What is the gate code? Write only the code.'].join('\n')
}
const ASKS: Readonly<Record<Asked, (m: ModelRow | null) => ModelAsk>> = {
  plain: () => user('Write only this word: ready'),
  tools: () => ({ ...user('Look up the price of cement. Use the tool.'), tools: [{ name: 'get_price', description: 'Looks up the price of a material.', parameters: { type: 'object', properties: { material: { type: 'string', description: 'Name of the material' } }, required: ['material'] } }] }),
  long: (m) => user(longText(m?.contextTokens ?? 8000)),
  picture: () => ({ messages: [{ role: 'user', text: 'Which colour is this picture? Write one word.', image: { type: 'image/png', data: RED } }], maxOutput: 300, think: 'off' }),
}

type Judged = { good: true } | { good: false; words: string }
const JUDGE: Readonly<Record<Asked, (r: ModelReply) => Judged>> = {
  plain: (r) => (/ready/i.test(r.text) ? { good: true } : { good: false, words: r.text.trim() === '' ? 'It answered with nothing.' : 'It answered, but not what was asked.' }),
  tools: (r) => {
    const call = r.toolCalls[0]
    if (!call) return { good: false, words: 'It answered in words and did not use the tool. Coworkers cannot work with it.' }
    let args: unknown = null
    try { args = JSON.parse(call.args) } catch { /* judged below */ }
    return call.name === 'get_price' && isRecord(args) && /cement/i.test(String(args.material ?? '')) ? { good: true } : { good: false, words: 'It tried to use the tool, but in a wrong way. Coworkers would fail often with it.' }
  },
  long: (r) => (r.text.includes(CODE) ? { good: true } : { good: false, words: 'It did not find what stands at the start of a long text. Its machine may be set up to read less than the model list says.' }),
  picture: (r) => (/\bred\b/i.test(r.text) ? { good: true } : { good: false, words: 'It did not see what is in the picture.' }),
}

/** What went wrong on the way, for an admin who can repair it. */
export function faultInWords(e: unknown): string {
  const said = e instanceof Error ? e.message : ''
  const status = Number(/answered (\d{3})/.exec(said)?.[1] ?? 0)
  if (/key for this model is missing/.test(said)) return 'The key for this model is not on the server yet.'
  if (status === 401 || status === 403) return 'The key was refused.'
  if (status === 404) return 'The service does not know this model, or the address is wrong.'
  if (status === 402 || status === 429) return 'The service is busy, or its credit is used up.'
  if (e instanceof ModelFault && e.kind === 'too-long') return 'It says that this is more than it can read, though the model list says it can.'
  if (status >= 500) return 'The service has a fault of its own.'
  if (/^timeout/.test(said) || (e instanceof Error && ['TimeoutError', 'AbortError'].includes(e.name))) return 'It did not answer in time.'
  if (/^(connection-failed|not-found)/.test(said)) return 'Nothing answers at its address.'
  if (/^(inside-address|bad-address|not-secure)/.test(said)) return 'Its address may not be used by Forge.'
  return 'It answered in a form Forge does not understand.'
}
const DOOR_WORDS: Readonly<Record<string, string>> = {
  'money-limit': 'The spending limit is reached, so this was not asked.', 'switched-off': 'This model is switched off for your firm.', 'model-not-available': 'This model is not in the list any more, or its settings cannot be read.',
  'too-long': 'It cannot read this much.', 'job-not-active': 'Its machine was busy with other work for too long. Try again later.', 'still-running': 'An earlier check is not finished yet.',
}

export function modelTest(o: { db: CoworkerDb; keys: TicketKeys; call: ModelCaller; queueFor: (m: ModelRow) => FairQueue | null; sizeOf?: SizeReader; now?: () => number; oneMs?: number }) {
  const now = o.now ?? Date.now
  return async (c: CheckRow, who: TicketSubject): Promise<ModelChecked> => {
    let seen: { ms: number; fault: unknown } | null = null
    const watched: ModelCaller = async (m, ask, signal) => {
      // Only this very model is wanted. Its spare would hide the fault; this refusal costs nothing.
      if (m.id !== c.target) throw new ModelFault('too-long', 'another model')
      const began = now()
      seen = { ms: 0, fault: null }
      let over = false
      const done = (fault: unknown): void => { if (!over) { over = true; seen = { ms: Math.max(0, now() - began), fault } } }
      // A call that hangs is seen as one that took all the time there was.
      signal.addEventListener('abort', () => done(signal.reason), { once: true })
      try { const r = await o.call(m, ask, signal, { once: true }); done(null); return r } catch (e) { done(e); throw e }
    }
    const door = new ModelDoor({ db: o.db, keys: o.keys, call: watched, queueFor: o.queueFor, now, timeoutMs: o.oneMs ?? ONE_MS })
    const outer = AbortSignal.timeout(WHOLE_MS)
    const [model] = await o.db.tx((q) => q<ModelRow>(`SELECT * FROM "CoworkerModel" WHERE "id" = $2 AND "organizationId" IN ($1, '*') ORDER BY ("organizationId" = $1) DESC LIMIT 1`, c.organizationId, c.target))
    const skip = (part: PartId, words: string): PartResult => ({ part, state: 'not-tried', words, ms: null, said: null })

    /** Asked right after the long text: then the model is loaded, and its machine knows. */
    const size = async (): Promise<PartResult> => {
      const reads = model && o.sizeOf ? await o.sizeOf(model, AbortSignal.timeout(5000)).catch(() => null) : null
      if (!model || reads === null) return skip('size', 'Its machine does not say how much it reads at once.')
      const n = (x: number): string => x.toLocaleString('en-IN')
      return reads < model.contextTokens
        ? { part: 'size', state: 'bad', words: `Its machine is set up to read ${n(reads)}, but the model list says ${n(model.contextTokens)}. Forge uses the smaller number. Set both to the same.`, ms: null, said: null }
        : { part: 'size', state: 'good', words: reads === model.contextTokens ? 'Right.' : `Right. Its machine could read more (${n(reads)}).`, ms: null, said: null }
    }
    const one = async (part: Asked): Promise<PartResult> => {
      if (part === 'tools' && !model?.marks.includes('tools') && !(model as { addedBy?: string | null } | undefined)?.addedBy) return skip(part, 'The model list does not mark it for tools, so coworkers do not work with it.')
      if (part === 'picture' && !(model?.isPrivate && model.marks.includes('pictures'))) return skip(part, 'The model list does not mark it for pictures. Forge uses another model for those.')
      seen = null
      const a: DoorAnswer = await door.ask(issueTicket(who, 'model-door', o.keys, now()), `check:${part}`, ASKS[part](model ?? null), 'coworker', outer)
      const s = seen as { ms: number; fault: unknown } | null
      if (!a.ok) return s?.fault ? { part, state: 'bad', words: faultInWords(s.fault), ms: s.ms, said: null } : a.why === 'too-long' ? { part, state: 'bad', words: DOOR_WORDS['too-long']!, ms: null, said: null } : skip(part, a.message === NO_LIMIT ? NO_LIMIT : DOOR_WORDS[a.why] ?? 'This could not be asked.')
      const judged = JUDGE[part](a.reply)
      const ms = s?.ms ?? null
      if (!judged.good) return { part, state: 'bad', words: judged.words, ms, said: cutText(noHidden(a.reply.text), 200) || null }
      return ms !== null && ms > SLOW_MS[part] ? { part, state: 'slow', words: `Right, but it took ${Math.round(ms / 1000)} seconds. People would wait long for each step.`, ms, said: null } : { part, state: 'good', words: 'Right.', ms, said: null }
    }

    const parts: PartResult[] = [await one('plain')]
    // With a wrong key or a dead machine the rest would only say the same three times more.
    const dead = parts[0]!.state === 'not-tried' || (parts[0]!.state === 'bad' && parts[0]!.said === null)
    for (const part of ['tools', 'long', 'size', 'picture'] as const) parts.push(dead ? skip(part, 'Not tried, because the first question already failed.') : part === 'size' ? await size() : await one(part))
    const [cost] = await o.db.tx((q) => q<{ sum: bigint | null }>(`SELECT COALESCE(sum(COALESCE("costMicros","reservedMicros")),0)::bigint AS "sum" FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "jobId" = $2`, c.organizationId, who.jobId))
    return { ok: parts.every((p) => p.state !== 'bad') && parts[0]!.state !== 'not-tried', why: null, parts, costMicros: Number(cost?.sum ?? 0) }
  }
}
