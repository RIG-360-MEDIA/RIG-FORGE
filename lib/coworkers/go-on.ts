/**
 * "Go on", "ok", "thanks": the person asks for nothing new, so what was done for their last wish still counts for the
 * answer. "Yes", "go ahead" and "kar do" may be the order itself, and are a new wish.
 */
const W = String.raw
const WORD = [
  W`go on`, 'continue', 'carry on', 'keep going', 'proceed', 'resume', 'next', 'ok(?:ay)?', 'k', 'fine', 'alright', 'all right', 'good', 'great', 'nice', 'super', 'perfect', 'cool', 'got it', 'noted', 'understood', 'i see', 'sure',
  W`thanks?(?: you)?(?: (?:so|very) much| a lot)?`, 'thx', 'ty', 'well done', 'good (?:work|job|morning|afternoon|evening)', 'hello', 'hi', 'please', 'pls', 'sir', 'madam', 'ji', 'and', 'then', 'now', 'very', 'very good', 'that is', 'looks?', 'work',
  W`th?(?:ee?|i)k (?:hai|h|he)`, 'theek', 'thik', 'accha', 'acha', 'achha', 'badhiya', 'shukriya', 'dhanyava+d', 'dhanywad', 'aage badho', 'aage badhiye', 'aage chalo', 'chalo', 'chaliye', 'jaari rakho', 'jari rakho', 'jaari rakhiye',
  'ठीक है', 'ठीक', 'अच्छा', 'बढ़िया', 'बढिया', 'शुक्रिया', 'धन्यवाद', 'आगे बढ़ो', 'आगे बढ़िए', 'आगे बढो', 'आगे बढिए', 'चलो', 'चलिए', 'जारी रखो', 'जारी रखें', 'जारी रखिए', 'ओके', 'थैंक्यू', 'थैंक्स', 'जी',
].map((w) => w.normalize('NFC')).sort((a, b) => b.length - a.length).join('|')
const ONLY = new RegExp(W`^(?:(?:${WORD})(?![\p{L}\p{M}\p{N}])\s*)*$`, 'iu')
const MOST_WORDS = 10

export function onlyGoOn(text: string): boolean {
  const plain = text.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s?]/gu, ' ').replace(/\s+/g, ' ').trim()
  return !plain.includes('?') && plain.split(' ').length <= MOST_WORDS && ONLY.test(plain)
}
