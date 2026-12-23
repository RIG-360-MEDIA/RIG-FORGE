/**
 * Letters nobody sees can carry an order past the person who says yes to a note. They are taken out when a note is
 * written and again when it is handed over. Two of them belong to normal Hindi spelling (they join or part letters):
 * those stay, but only right behind such a letter, so they cannot spell a message of their own.
 */
const AS_SPACE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g
const UNSEEN = /[\p{Cf}\p{Co}\p{Cs}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u2065\u2800\u3164\uFE00-\uFE0F\uFFA0\uFFF0-\uFFF8\u{E0000}-\u{E0FFF}]/gu
const JOINS = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Arabic}]/u
/** Pictures such as the family are several joined ones. */
const PICTURE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u

function belongs(text: string, at: number, c: string): boolean {
  const before = [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? ''
  if (c === '\u200C' || c === '\u200D') return JOINS.test(before) || (c === '\u200D' && PICTURE.test(before) && PICTURE.test(text.slice(at + 1, at + 3)))
  return c === '\uFE0F' && (/\p{Extended_Pictographic}/u.test(before) || /[0-9#*]/.test(before))
}

export const tidy = (s: string): string => {
  const t = s.normalize('NFC').replace(AS_SPACE, ' ')
  return t.replace(UNSEEN, (c, at: number) => (belongs(t, at, c) ? c : '')).trim()
}
