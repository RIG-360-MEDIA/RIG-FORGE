/**
 * Letters nobody can see. Text from outside may carry whole orders in them, which a model reads and a person does not. They
 * are taken out, except the joiners that Hindi, Marathi, Bengali, Malayalam, Persian ... and joined emoji need: without
 * them those words are spelled wrong.
 */

/** Joiners are right only straight after one of these. */
export const JOINER_OK = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Arabic}\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u
const PICTURE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]/u
/** Control letters, zero-width letters, direction marks, fillers, "tag" letters and the long row of variation marks. Newline and tab are not here. */
const UNSEEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu

export function noHidden(text: string, instead: '' | ' ' = ''): string {
  return text.replace(UNSEEN, (c: string, at: number, whole: string) => {
    if (c === '\u2028' || c === '\u2029' || c === '\u0085') return instead === ' ' ? ' ' : '\n'
    // Only one joiner, and only after a letter that takes one: more of them in a row can hold a message.
    if (c === '\u200C' || c === '\u200D') return JOINER_OK.test(before(whole, at)) ? c : instead
    if (c === '\uFE0F' || c === '\uFE0E') return PICTURE.test(before(whole, at)) || whole[at + 1] === '\u20E3' ? c : ''
    return instead
  })
}
const before = (s: string, at: number): string => [...s.slice(Math.max(0, at - 2), at)].at(-1) ?? ''
/** Only to compare words, never to keep a text: some people write a word with a joiner and some without. */
export const noJoiners = (text: string): string => text.replace(/[\u200C\u200D]/g, '')
