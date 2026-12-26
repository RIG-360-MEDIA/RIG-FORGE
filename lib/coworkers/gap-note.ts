/** The part of the check of "not found" that the engine needs: is something called missing, and what the coworker is told. See not-found.ts. */
import { asData } from './words'

/** `said`: the coworker's own words. The rest is what a page says about it, and `covers`: for whom, as the reader understands it. */
export interface GapFound { said: string; page: string; place: string; ask: string; covers: string; quote: string }

/** Is there a word of it at all? Then the model need not be asked. */
const SAYS_SO = /\bnot (?:be |been |yet |publicly |clearly |officially |explicitly |separately |directly |independently )*(?:found|stated|given|confirmed|verified|specified|published|available|named|listed|known|clear|mentioned|traceable|disclosed|determined|established)\b|\b(?:could|can|was|were|did) ?n[o']t (?:be )?(?:find|found|confirm|verif|see|locate|determine|establish|open)|\bcan't (?:be )?(?:find|found|confirm|verif|see|open)|\bunable to (?:open|read|find|confirm|verify|locate)|\bno (?:[\w-]+ ){0,6}(?:found|stated|given|published|named|specified|available)\b|\bunverified\b|\bunconfirmed\b|नहीं मिल|उपलब्ध नहीं|nahi mil/iu
export const saysNotFound = (w: { answer: string; open?: string | null; files: ReadonlyArray<{ name?: string; text: string }> }): boolean => [w.answer, w.open ?? '', ...w.files.map((f) => f.text)].some((t) => SAYS_SO.test(t))

/** For the coworker that wrote it. The page may still not fit: it decides, but no longer without having seen it. */
export const gapNote = (found: readonly GapFound[]): string => `You wrote that some things were not found. Forge asked all pages that were read in this job once more, and they say this:
${asData(found.map((f, i) => `${i + 1}. You wrote: “${f.said}”\n   [${f.page}]${f.place ? ` ${f.place}` : ''} says: “${f.quote}”\n   It holds for: ${f.covers || 'not said'}. The open question was: ${f.ask}`).join('\n'))}
Look at each point yourself: Forge found the passages by a quick look, and some will not fit. A rule for all cases, or for "all others", holds for a special case too, also when the page does not name it. Where the page answers it, write that in place of "not found", in the answer and in the file, with the mark of the page and for whom the rule holds. Where it does not fit, leave your words and say in half a sentence what the page does say.`
