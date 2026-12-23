/** Is the answer written in the letters of the person? Some models slip into Chinese in the middle, or answer Hindi in English. */
const HINDI = /[\u0900-\u097F]/g
const LATIN = /[A-Za-z]/g
const CHINESE = /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g
const count = (s: string, of: RegExp): number => s.match(of)?.length ?? 0
/** What is quoted, code, file names and addresses may be in any letters. */
const ownWords = (s: string): string => s.replace(/```[^]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|https?:\/\/\S+|\S+@\S+|\S+\.\w{2,4}\b/g, ' ')
const OTHER_LANGUAGE = /\b(?:in|into|to) (?:english|hindi|marathi|chinese|japanese|korean|gujarati|tamil|telugu|bengali|kannada)\b|translat|अनुवाद|अंग्रेज़?ी|इंग्लिश|हिंदी|हिन्दी|मराठी|\b(?:english|hindi|angrezi) (?:me|mein|men)\b/i

/** `asked`: what the person wrote, newest last. `given`: everything it read. Null when the letters are right. */
export function wrongScript(answer: string, asked: readonly string[], given: readonly string[]): string | null {
  const own = ownWords(answer)
  if (count(own, CHINESE) > 0 && !given.some((g) => count(g, CHINESE) > 0)) return 'Part of your answer is in Chinese letters. Nobody here wrote those. Write the whole answer again in the language of the person.'
  const last = asked.at(-1) ?? ''
  if (asked.some((a) => OTHER_LANGUAGE.test(a))) return null
  const [h, l] = [count(ownWords(last), HINDI), count(ownWords(last), LATIN)]
  const [ah, al] = [count(own, HINDI), count(own, LATIN)]
  if (ah + al < 40) return null
  if (h > 10 && h > l * 2 && al > ah * 4) return 'The person writes in Hindi letters, but your answer is not. Write the whole answer again in their language and letters. Names may stay as they are.'
  if (l > 10 && h === 0 && ah > al) return 'The person writes in Latin letters, but your answer is in Hindi letters. Write the whole answer again in the language and letters of the person.'
  return null
}
