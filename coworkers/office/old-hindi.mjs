/**
 * Hindi that looks right on the page and is nonsense as text. Two ways it gets into Indian papers:
 * - typed in the old Kruti Dev font, where "Hkkjr" is drawn as भारत (turned back by kruti.mjs);
 * - printed from Word with Mangal, where joined letters are kept under the codes of other scripts ("स᭠दभᭅ" for सन्दर्भ, "Ůदेश" for प्रदेश)
 *   and every ि stands where it is drawn, before its letter.
 * Which font of a file is meant is told from its words alone: the names of fonts are cut out of many files.
 */
import { detectEncoding, krutiToUnicode } from './kruti.mjs'

const H = '\u094d'
const [REPH, I, I_REPH] = ['\ue100', '\ue101', '\ue102']
const LETTERS = [...'कखगघङचछजझञटठडढणतथदधनपफबभमयरलळवशषसह']
/** The first group stands in the order of the letters of the font. Read off a public Act, each code checked against its words; what was never seen is left as it is. */
const CODES = new Map([
  ...LETTERS.map((c, i) => [0x1b4d + i, c + H]),
  ...LETTERS.filter((c) => c !== 'ळ').map((c, i) => [0x1b93 + i, `${c}${H}र`]),
  ...Object.entries({
    '1b43': 'क्ष', '1b44': 'ज्ञ', '1b45': REPH, '1c5f': 'हु', '1c67': 'रु', '1c68': 'रू', '1c6b': 'त्त', '1c6d': 'ीं', '1c6e': `ी${REPH}`, '1c76': 'ें', '1c77': `े${REPH}`, '1c78': `ें${REPH}`, '1c79': 'ैं',
    '1c82': 'ों', '1c83': `ो${REPH}`, '1c84': `ों${REPH}`, '1c85': 'ौं', '1c90': 'ओं', '1ca5': 'क्क', '1ca6': 'क्त', '1ca8': 'ग्न', '1cac': 'च्च', '1cb5': 'ट्ट', '1cc7': 'द्व', '1cca': 'द्भ', '1ccd': 'द्ध', '1cce': 'द्द', '1ccf': 'द्द्व',
    '1cd2': 'द्य', '1cd6': 'न्न', '1cd9': 'प्त', '1cdc': 'म्न', '1cde': 'व्य', '1cdf': 'श्च', '1ce1': 'श्व', '1ce5': 'ष्ट', '1ce6': 'ष्ट्र', '1ce7': 'ष्ठ', '1ceb': 'स्त्र', '1ced': 'ह्य', '1cef': I, '1cf0': I, '1cf1': 'ी', '1cf6': I_REPH, '1cf8': I_REPH,
    // Another font of the same kind, under European letters.
    '12f': I, '130': I, '14a': REPH, '14c': `${H}र`, '14e': `ी${REPH}`, '150': 'ें', '153': 'ैं', '156': `ो${REPH}`, '15c': 'रु', '15d': 'रू', '15f': 'हृ', '160': 'हु', '162': 'क्र', '164': 'ग्र', '169': 'त्र', '16e': 'प्र',
    '185': 'क्त', '197': 'क्ष', '1a5': 'ख्य', '1b0': 'ग्न', '1b6': 'ग्य', '1cd': 'ज्ज', '1d2': 'ज्ञ', '1db': 'ज्य', '1f7': 'ण्ड', '1fd': 'त्क', '205': 'त्त', '20b': 'त्प', '20f': 'त्म', '211': 'त्य', '216': 'त्स',
    '21a': 'थ्य', '21e': 'द्द', '220': 'द्ध', '228': 'द्य', '22a': 'द्व', '22f': 'ध्य', '230': 'ध्व', '236': 'न्त', '23e': 'न्द्र', '244': 'न्न', '24a': 'न्य', '24b': 'न्व', '24e': 'न्ह', '251': 'प्त', '265': 'ब्ज', '267': 'ब्त', '269': 'ब्ध',
    '27c': 'म्प', '27e': 'म्ब', '281': 'म्भ', '2a9': 'व्य', '2ae': 'श्च', '2b4': 'श्य', '2b7': 'श्व', '2bc': 'ष्ट', '2bf': 'ष्ठ', '2c3': 'ष्प', '2c8': 'ष्य', '2cb': 'स्क', '2d0': 'स्ट', '2d1': 'स्त', '2e2': 'स्व', '30a': 'दृ', '33e': 'स्',
  }).map(([k, v]) => [Number.parseInt(k, 16), v]),
])
const FOREIGN = /[\u0100-\u036f\u1b40-\u1cff]/g
const GROUP = `(?:[क-ह\u0958-\u095f]\u093c?${H})*[क-ह\u0958-\u095f]\u093c?`
const BEFORE = new RegExp(`([${I}${I_REPH}])(${GROUP})`, 'g')
const AFTER = new RegExp(`(${GROUP})([\u093e-\u094c\u0901-\u0903]*)${REPH}`, 'g')

/** From the order in which it is drawn to the order in which it is written. */
export function fromCodes(text) {
  // DŽ is one letter in the file and comes apart when it is read. कृ is never a word by itself.
  return text.replaceAll('ि', I).replaceAll('D\u017d', 'च्च').replace(/(?<=[\u0900-\u097f])\u01c4/g, 'च्च').replace(FOREIGN, (c) => CODES.get(c.codePointAt(0)) ?? c)
    .replace(BEFORE, (_, i, group) => `${group}ि${i === I_REPH ? REPH : ''}`)
    .replace(AFTER, (_, group, signs) => `र${H}${group}${signs}`)
    .replaceAll(I_REPH, 'ि').replaceAll(I, 'ि').replaceAll(REPH, `र${H}`).replace(/(?<=कृ) (?=[क-ह])/g, '')
}

const COMMON = new Set('के का की में से है हैं और को पर या एवं तथा दिनांक संख्या नहीं किया हेतु ने इस यह द्वारा लिए अनुसार शासन विभाग'.split(' '))
const wordsOf = (t) => t.split(/[^\u0900-\u097f]+/).filter(Boolean)
/** Nobody writes a page of Hindi without these small words; what comes out of English or of a formula does not hold them. */
const reads = (hindi) => { const w = wordsOf(hindi); const hit = w.filter((x) => COMMON.has(x)); return hit.length >= Math.max(2, w.length * 0.05) && new Set(hit).size >= 2 }

/** How the words written in one font are kept: 'kruti', 'codes' or null when they are as they should be. `known`: another font of the file is an old one. */
export function kindOf(text, known = false) {
  const hindi = (text.match(/[\u0900-\u097f]/g) ?? []).length
  if (hindi > 0) {
    const foreign = (text.match(FOREIGN) ?? []).filter((c) => CODES.has(c.codePointAt(0))).length
    const first = (text.match(/(?<![\u0900-\u097f])ि(?=[क-ह])/g) ?? []).length
    return foreign >= 3 || first >= 3 && first > 0.15 * (text.match(/ि/g) ?? []).length ? 'codes' : null
  }
  if (!/[a-z]/i.test(text) || detectEncoding(text).kind !== 'kruti') return null
  return known || reads(krutiToUnicode(text, { keepEnglish: false })) ? 'kruti' : null
}
/** `texts`: what stands in each font of the file. Gives the fonts whose words have to be turned, with their kind. */
export function oldFonts(texts) {
  const found = new Map([...texts].map(([font, t]) => [font, kindOf(t)]).filter(([, k]) => k))
  if ([...found.values()].includes('kruti')) for (const [font, t] of texts) if (!found.has(font) && kindOf(t, true)) found.set(font, 'kruti')
  return found
}
export const turned = (text, kind) => (kind === 'kruti' ? krutiToUnicode(text, { keepEnglish: false }) : kind === 'codes' ? fromCodes(text) : text)

export const OLD_NOTE = 'Parts of this file are typed in an old Hindi font. They are shown here in normal Hindi letters; a rare letter may be wrong.'
/** Word, Excel and PowerPoint: here the file names its fonts, and each cell or line is looked at by itself. */
export function oldLines(text) {
  const parts = text.split(/(\n| \| |(?<=^|\n)\| |\t)/)
  const kruti = parts.map((p) => p.trim() !== '' && detectEncoding(p).kind === 'kruti')
  if (!reads(parts.filter((_, i) => kruti[i]).map((p) => krutiToUnicode(p)).join('\n'))) return text
  // In that font a comma is typed as ] and a stroke as @: "1]20]000", "13@12@2022".
  return parts.map((p, i) => (kruti[i] ? krutiToUnicode(p) : /^[\d\s.\]@-]+$/.test(p) ? p.replace(/(?<=\d)\](?=\d)/g, ',').replace(/(?<=\d)@(?=\d)/g, '/') : p)).join('')
}
const NAMES = /["'](?:kruti\s?dev|krdev|devlys)[^"']{0,12}["']/i
const PLACES = /^(?:word\/(?:document|styles|fontTable)|xl\/styles|ppt\/slides\/slide\d+|ppt\/theme\/theme\d+)\.xml$/
/** What was read out of an Office file (a zip), with its old Hindi turned when one of its fonts is an old one. */
export async function withOldHindi(read, zip) {
  if (!/[a-z]/i.test(read.text)) return read
  for (const [name, f] of Object.entries(zip.files)) {
    if (!PLACES.test(name) || !NAMES.test(await f.async('string'))) continue
    const text = oldLines(read.text)
    return text === read.text ? read : { ...read, text, notes: [...(read.notes ?? []), OLD_NOTE] }
  }
  return read
}
