/**
 * Which written ways of working fit a request. The program chooses, not the model: a small model picks badly from many,
 * and more than three at once make its work worse. "None fits" is a normal answer.
 */
import { meanings, sentences } from './skill-words'

/** More than this at once made results worse in every test we know. */
export const MAX_LOADED = 3
export const MAX_OFFERED = 4
/** Only the beginning of a long request says what is wanted; the rest is material. */
const LOOKED_AT = 1500
/** Words of one phrase may stand this much further apart than in the phrase. A new sentence counts as two more words. */
const LOOSE = 7
const PAUSE = ['', '']

export interface Choice { id: string; name: string; useWhen: string; says: readonly string[] }
export interface Chosen<T extends Choice> { skill: T; score: number }

interface Phrase { words: string[]; whole: boolean }
const phrasesOf = (s: Choice): Phrase[] => [
  ...s.says.map((p) => ({ words: [...new Set(meanings(p))], whole: true })),
  { words: [...new Set(meanings(s.name))], whole: true },
  { words: [...new Set(meanings(s.useWhen))], whole: false },
].filter((p) => p.words.length > 0)

/** The words of the phrase that stand close together in what was said. */
function together(words: readonly string[], sentence: readonly string[]): string[] {
  const reach = words.length + LOOSE
  let best: string[] = []
  for (let from = 0; from < sentence.length; from++) {
    if (!words.includes(sentence[from]!)) continue
    const near = new Set(sentence.slice(from, from + reach))
    const here = words.filter((w) => near.has(w))
    if (here.length > best.length) best = here
  }
  return best
}

/** Best first. Empty when nothing fits. The same request and skills always give the same answer. */
export function chooseSkills<T extends Choice>(request: string, skills: readonly T[], most = MAX_OFFERED): Array<Chosen<T>> {
  const said = sentences(request.slice(0, LOOKED_AT)).map(meanings).filter((s) => s.length > 0).flatMap((s) => [...s, ...PAUSE])
  if (said.length === 0) return []
  const all = skills.map((skill) => ({ skill, phrases: phrasesOf(skill) }))
  const seenIn = new Map<string, number>()
  for (const { phrases } of all) for (const w of new Set(phrases.flatMap((p) => p.words))) seenIn.set(w, (seenIn.get(w) ?? 0) + 1)
  // A word many skills use says little; a word only one uses says a lot.
  const weight = (w: string): number => Math.log(1 + (all.length + 1) / (seenIn.get(w) ?? 1))
  const sum = (ws: readonly string[]): number => ws.reduce((n, w) => n + weight(w), 0)
  const scored = all.map(({ skill, phrases }) => {
    const scores = phrases.map((p) => {
      const found = together(p.words, said)
      const part = sum(found) / sum(p.words)
      // A whole phrase counts in full. The line "use when" only helps when most of it was said.
      if (p.whole && part === 1) return sum(found)
      if (p.whole) return found.length >= 2 && part >= 0.7 ? sum(found) * 0.7 : 0
      return found.length >= 2 && part >= 0.6 ? sum(found) * 0.8 : 0
    }).sort((a, b) => b - a)
    return { skill, score: (scores[0] ?? 0) + 0.2 * (scores[1] ?? 0) }
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (a.skill.id < b.skill.id ? -1 : 1))
  const top = scored[0]?.score ?? 0
  return scored.filter((x) => x.score >= top * 0.5).slice(0, most)
}
