/**
 * "How far are you?" and "What are you doing?" are answered at once by code, from the plan and the last step. The job
 * does not notice: the answer stands beside the talk (see aside.ts). Only a message that is this question
 * and nothing else counts; anything longer goes to the coworker.
 */
import type { Still } from './desk-view'
import type { Plan } from './plan'

export type Tongue = 'en' | 'hi' | 'hinglish'

const EN = [
  /^how far( along)?( are (you|we))?( now| yet)?$/, /^how much is (done|left|finished)( now)?$/, /^how many steps are (done|left)$/, /^hows? ?(is )?it going$/, /^what(s| is) the (status|progress)( now)?$/, /^status$/, /^any (progress|updates?)( yet)?$/,
  /^are you (done|finished|ready)( yet)?$/, /^is it (done|finished|ready)( yet)?$/, /^what are you doing( now| right now)?$/, /^what(s| is) happening( now)?$/, /^what are you working on( now)?$/, /^are you (still )?(working|there)$/,
]
const HI = [
  /^(अभी तक |अब तक )?(कितना|कितनी) (काम )?(हुआ|हो गया|हो चुका|बाकी|बाक़ी|बचा)( है)?( अभी तक| अब तक)?$/, /^(कहाँ|कहां) तक (पहुँचे|पहुंचे|हुआ)( हो| है)?$/, /^((अभी|तुम|आप) )*क्या (कर रहे|कर रही|चल रहा|हो रहा) (हो|हैं|है)( अभी)?$/, /^(काम )?हो गया क्या$/, /^क्या (काम )?हो गया$/,
]
const HINGLISH = [
  /^(abhi tak |ab tak )?kitn[ai] (kaam )?(hua|ho gaya|ho chuka|baki|baaki|bacha)( hai)?( abhi tak| ab tak)?$/, /^kaha+n? tak (pahun?che|hua)( ho| hai)?$/, /^((abhi|tum|aap) )*kya (kar rahe|kar rahi|chal raha|chal rha|ho raha|ho rha) (ho|hain|hai)( abhi)?$/, /^(kaam )?ho gaya kya$/, /^kya (kaam )?ho gaya$/,
]
const POLITE = /^(?:(?:hey|hi|hello|ok|okay|so|and|please|pls|arre|bhai|zara|namaste|सुनो|भाई|ज़रा|जरा|नमस्ते)\s+)+|(?:\s+(?:please|pls|bhai|yaar|भाई))+$/gu

/** The language to answer in, or null when it is not one of these questions. */
export function asksHowFar(raw: string): Tongue | null {
  if (raw.length > 80) return null
  const t = raw.normalize('NFC').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().replace(POLITE, '').trim()
  return EN.some((r) => r.test(t)) ? 'en' : HI.some((r) => r.test(t)) ? 'hi' : HINGLISH.some((r) => r.test(t)) ? 'hinglish' : null
}

const HI_STILL: Record<Still['kind'], string> = { you: 'आपके जवाब का इंतज़ार है।', other: 'एक सहकर्मी की हाँ का इंतज़ार है।', away: 'मॉडल अभी जवाब नहीं दे रहा, फिर कोशिश होगी।', later: 'थोड़ी देर में आगे बढ़ेगा।', helper: 'टीम काम कर रही है।', line: 'अपनी बारी का इंतज़ार है।', thinking: 'अभी सोच रहा है।', doing: 'काम चल रहा है।' }
const HG_STILL: Record<Still['kind'], string> = { you: 'Aapke jawab ka intezaar hai.', other: 'Ek colleague ki haan ka intezaar hai.', away: 'Model abhi jawab nahi de raha, phir koshish hogi.', later: 'Thodi der mein aage badhega.', helper: 'Team kaam kar rahi hai.', line: 'Apni baari ka intezaar hai.', thinking: 'Abhi soch raha hai.', doing: 'Kaam chal raha hai.' }
const WORDS = {
  en: { of: (d: number, n: number) => `${d} of ${n} steps of the plan are done.`, now: 'Now', last: 'Last thing done', none: 'It has only just begun.', count: (n: number) => (n === 1 ? '1 step is done so far.' : `${n} steps are done so far.`) },
  hi: { of: (d: number, n: number) => `योजना के ${n} में से ${d} कदम पूरे हुए।`, now: 'अभी', last: 'पिछला काम', none: 'अभी शुरू ही हुआ है।', count: (n: number) => `अब तक ${n} कदम पूरे हुए।` },
  hinglish: { of: (d: number, n: number) => `Plan ke ${n} mein se ${d} kadam poore hue.`, now: 'Abhi', last: 'Pichhla kaam', none: 'Abhi shuru hi hua hai.', count: (n: number) => `Ab tak ${n} kadam poore hue.` },
} as const

export interface QuickFacts { plan: Plan | null; still: Still | null; steps: ReadonlyArray<{ summary: string; status: string }>; team: ReadonlyArray<{ steps: ReadonlyArray<{ summary: string; status: string }> }> }
const oneLine = (t: string): string => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 160 ? `${s.slice(0, 159)}…` : s }

/** Two or three short lines. Counts and names come from the stored plan and steps, never from a model. */
export function howFar(f: QuickFacts, tongue: Tongue): string {
  const w = WORDS[tongue]
  const done = [...f.steps, ...f.team.flatMap((h) => h.steps)].filter((s) => s.status === 'done')
  const next = f.plan?.steps.find((s) => s.state === 'doing') ?? f.plan?.steps.find((s) => s.state === 'open')
  const still = f.still === null ? null : tongue === 'en' ? `${f.still.text}.` : tongue === 'hi' ? HI_STILL[f.still.kind] : HG_STILL[f.still.kind]
  const last = f.steps.findLast((s) => s.status === 'done') ?? done.at(-1)
  return [
    f.plan ? w.of(f.plan.steps.filter((s) => s.state === 'done').length, f.plan.steps.length) : done.length > 0 ? w.count(done.length) : w.none,
    ...(next ? [`${w.now}: ${oneLine(next.what)}`] : last ? [`${w.last}: ${oneLine(last.summary)}`] : []),
    ...(still ? [still] : []),
  ].join('\n')
}
