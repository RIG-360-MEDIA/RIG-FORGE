/** The part of the check of "not found" that the engine needs: is something called missing, and what the coworker is told. See not-found.ts. */
import { asData } from './words'

/** `said`: the coworker's own words. The rest is what a page says about it, and `covers`: for whom, as the reader understands it. */
export interface GapFound { said: string; page: string; place: string; ask: string; covers: string; quote: string }

/** A figure or a date that none of the pages gives, with other words an office would use for it. */
export interface GapOpen { ask: string; words: string[] }

/** Is there a word of it at all? Then the model need not be asked. */
const SAYS_SO = /\bnot (?:be |been |yet |publicly |clearly |officially |explicitly |separately |directly |independently )*(?:found|stated|given|confirmed|verified|specified|published|available|named|listed|known|clear|mentioned|traceable|disclosed|determined|established)\b|\b(?:could|can|was|were|did) ?n[o']t (?:be )?(?:find|found|confirm|verif|see|locate|determine|establish|open)|\bcan't (?:be )?(?:find|found|confirm|verif|see|open)|\bunable to (?:open|read|find|confirm|verify|locate)|\bno (?:[\w-]+ ){0,6}(?:found|stated|given|published|named|specified|available)\b|\bunverified\b|\bunconfirmed\b|नहीं मिल|उपलब्ध नहीं|nahi mil/iu
export const saysNotFound = (w: { answer: string; open?: string | null; files: ReadonlyArray<{ name?: string; text: string }> }): boolean => [w.answer, w.open ?? '', ...w.files.map((f) => f.text)].some((t) => SAYS_SO.test(t))

/** For the coworker that wrote it. The page may still not fit: it decides, but no longer without having seen it. */
const onPages = (found: readonly GapFound[]): string => `You wrote that some things were not found. Forge asked all pages that were read in this job once more, and they say this:
${asData(found.map((f, i) => `${i + 1}. You wrote: “${f.said}”\n   [${f.page}]${f.place ? ` ${f.place}` : ''} says: “${f.quote}”\n   It holds for: ${f.covers || 'not said'}. The open question was: ${f.ask}`).join('\n'))}
Look at each point yourself: Forge found the passages by a quick look, and some will not fit. A rule for all cases, or for "all others", holds for a special case too, also when the page does not name it. Where the page answers it, write that in place of "not found", in the answer and in the file, with the mark of the page and for whom the rule holds. Where it does not fit, leave your words and say in half a sentence what the page does say.`

/** Seen in a real job: a law said "within such time as may be prescribed", the searches named only the law, and the notice with the days was the first hit for the words of the notice. */
const onTheWeb = (open: readonly GapOpen[]): string => `You wrote that these were not found, and no page read so far gives them:
${asData(open.map((o, i) => `${i + 1}. ${o.ask}${o.words.length > 0 ? `\n   Other words for it: ${o.words.join(', ')}` : ''}`).join('\n'))}
${HOW_AGAIN}`
const HOW_AGAIN = `Look for them once more before you finish, with other words than before. A law often leaves a time or a fee to be prescribed. The figure then stands in a notice of the government, in its list of services with time limits (Right to Service, citizen charter), in a schedule of fees or in the rules. So search for that notice: the place and the service, with "time limit notified", "Right to Service", "days" or "fee schedule" beside them. One or two searches for each are enough. Read the page that fits, and check its quote like any other. What still does not come stays "not found", and you say where you looked. Then give your whole answer again, with what you found in its place.`

/** `search`: it can look on the web itself. A passage that does not fit leaves the question as open as none. */
export const gapNote = (found: readonly GapFound[], open: readonly GapOpen[] = [], search = open.length > 0): string => [
  found.length > 0 ? onPages(found) : '',
  !search ? '' : open.length > 0 ? onTheWeb(open) : `Are there times or fees among them that none of these passages answers? ${HOW_AGAIN}`,
].filter(Boolean).join('\n\n')
