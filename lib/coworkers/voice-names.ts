/**
 * Names of people, clients and projects in what the speech program heard (PJ3). It writes names it does not know the way
 * they sound: "Cothary" for Kothari. A word is put right only when it is no real word and sounds like exactly one name this
 * person works with. A real word is never changed, and words in Hindi letters are left as they are.
 */
import { isCommonWord } from './common-words'

/** Words of the trade that are longer than one piece in the speech program's own list. */
const TRADE = new Set(('setback setbacks plinth parapet lintel lintels stilt stilts mullion mullions louvre louvres cornice jamb screed plaster plywood laminate rebar formwork shuttering masonry ashlar gypsum granite travertine terrazzo vitrified epoxy grout waterproofing damp basement mezzanine atrium cantilever purlin rafter truss soffit fascia gable verandah veranda chajja jali balustrade handrail newel riser tread landing toughened glazing facade elevation axonometric isometric annexure corrigendum tenderer bidder quotation quotations invoice invoices bylaw bylaws occupancy sanction subcontractor contractor contractors architect architects surveyor topographic contour geotechnical borewell septic sewage drainage manhole culvert kerb paver bitumen asphalt lakh lakhs crore crores rupee rupees square metre metres millimetre millimetres centimetre feet floorplan carpet built-up duplex penthouse bungalow apartment cupboard wardrobe pantry kitchenette washroom toilets restroom puja pooja dining foyer lobby corridor staircase stairwell elevator escalator basement ramp driveway carport garage landscape hardscape softscape planter pergola gazebo fountain reservoir overhead sump').split(' '))
/** Everyday Hindi in English letters: these are real words too. */
const HINDI = new Set(('aap aapka aapke aapki aapko aaram aage aaya aayega aayenge aaj aane aata aate aati abhi accha achha acha achhe agar agla agle agli andar apna apne apni asha aur baad baat baaki baki baje banana banane banao banaya bana banta bada bade badi bahar bahut bahot barabar baithak batao batana bataiye bhai bhejna bhejo bheja bhejdo bhejiye bhejta bhi bilkul bolna bolo bola boli chahiye chahie chalo chalta chalega chala chhat chhota chhoti cheez dekho dekhna dekha dekhiye deewar dena denge dete diwar dikhao dikha dopahar dono doosra dusra dusre dusri ekdum galat gaya gaye gayi ghar ghanta ghante gaadi haan hafta hafte hamara hamare hamari hogaya hogi hona hoga hota hote hoti humko humein idhar iska iske iski isko isliye itna itne jaana jaldi jagah jaisa jaise jaata jate jayega jayenge jitna jitne kaam kaafi kabhi kahan kaha kaise kaisa kaisi karke karna karne karenge karega karo karta karte karti karwao karwana kaun kaunsa khatam khali kharab khidki kitna kitne kitni kiya kiye koi krna kripya kuch kyunki kyon kyun lagao lagana lagega lagta lekin lena lete likho likhna likha liye liya lijiye maal mahina mahine makaan makan mangao mangwao matlab mera mere meri mein mila milega milna milte mujhe mujhko naam naksha nahi nahin naya naye nayi neeche niche nikalo paani paas paisa paise pahle pehle pehla pehli phir phle poora pura pure puri purana purani raat rakho rakhna rakha rasta rehna rahega raha rahe rahi roz ruko rupaye rupaya saath sabhi sabko sahi sakta sakte sakti samajh samay samne seedha shaam shayad shuru subah subha suno tabhi taki taraf tayar taiyar theek thik thoda thode thodi tumhara tumhare tumko udhar unka unke unki unko upar uska uske uski usko wahan waha wala wale wali wapas woh yahan yaha yahi zaroor zaroori zyada zara ladka ladki dost bhaiya didi namaste dhanyavaad shukriya').split(' '))
const real = (w: string): boolean => {
  if (w.length < 4 || isCommonWord(w) || TRADE.has(w) || HINDI.has(w)) return true
  // "parapets", "louvred", "plastering", "drawings": another form of a word that is known.
  for (const end of ['s', 'es', 'd', 'ed', 'ing', 'er', 'ers', 'ly', 'ness', 'ment']) {
    const stem = w.endsWith(end) ? w.slice(0, -end.length) : ''
    if (stem.length >= 4 && (isCommonWord(stem) || TRADE.has(stem) || isCommonWord(`${stem}e`))) return true
  }
  return false
}

const FOLDS: ReadonlyArray<[RegExp, string]> = [
  [/ph/g, 'f'], [/ch+h?/g, 'C'], [/sh+|sch/g, 's'], [/[ck]h|q|ck/g, 'k'], [/gh/g, 'g'], [/[td]h/g, 't'], [/bh/g, 'b'], [/jh|z/g, 'j'], [/x/g, 'ks'], [/w/g, 'v'],
  [/c(?=[eiy])/g, 's'], [/c/g, 'k'], [/d/g, 't'], [/aa+|ah(?![aeiou])/g, 'a'], [/ee+|ea|ie|ey|iy|y(?![aeiou])/g, 'i'], [/oo+|ou|au|aw/g, 'u'], [/y/g, 'i'],
  // An h between or after vowels is hardly heard: "Mehrotra" and "Merotra".
  [/([aeiou])h/g, '$1'], [/(.)\1+/g, '$1'],
]
interface Sound { bones: string; vowels: string }
/** How a word sounds: its consonants, and its vowels in order. Indian spellings of one sound fall together. */
export function soundOf(word: string): Sound {
  let w = word.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')
  for (const [from, to] of FOLDS) w = w.replace(from, to)
  // The last vowel is often written or left out: Rathor, Rathore.
  const whole = w.length > 4 ? w.replace(/[ae]$/, '') : w
  return { bones: (/^[aeiou]/.test(whole) ? '-' : '') + whole.replace(/[aeiou]/g, ''), vowels: whole.replace(/[^aeiou]/g, '') }
}
const near = (a: string, b: string): boolean => {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return Math.max(a.length, b.length) - i - j <= 1
}
/** A short name has little sound, so all of it must fit; in a longer one a single vowel may differ. */
const alike = (a: Sound, b: Sound): boolean => a.bones === b.bones && a.bones.length >= 2 && (a.vowels === b.vowels || (a.bones.replace('-', '').length >= 3 && near(a.vowels, b.vowels)))

const WORD = /[\p{L}\p{M}]+/gu
const LATIN = /^[a-z\u00c0-\u024f]+$/i

export class Names {
  private readonly parts: Array<{ as: string; sound: Sound; /** A name every speech program writes right by itself. It is never put in, but it may be the one that was meant. */ known: boolean }> = []
  constructor(names: readonly string[]) {
    const seen = new Set<string>()
    for (const w of names.flatMap((n) => n.match(WORD) ?? [])) {
      const low = w.toLowerCase()
      if (!LATIN.test(w) || seen.has(low) || w.length < 3) continue
      seen.add(low)
      this.parts.push({ as: w[0]!.toUpperCase() + w.slice(1), sound: soundOf(w), known: real(low) })
    }
  }
  private like(word: string): string | null {
    const low = word.toLowerCase()
    const same = this.parts.find((p) => p.as.toLowerCase() === low)
    if (same) return same.known ? null : same.as
    const s = soundOf(word)
    const hits = this.parts.filter((p) => alike(p.sound, s))
    // Two names that sound the same: nobody can tell which one was meant.
    return hits.length === 1 && !hits[0]!.known ? hits[0]!.as : null
  }
  /** The text with names put right. Everything else stays letter by letter. */
  right(text: string): string {
    if (this.parts.length === 0) return text
    const words = [...text.matchAll(WORD)].map((m) => ({ w: m[0], from: m.index, to: m.index + m[0].length }))
    let out = ''
    let at = 0
    for (let i = 0; i < words.length; i++) {
      const [a, b] = [words[i]!, words[i + 1]]
      if (!LATIN.test(a.w)) continue
      const known = (x: string): boolean => real(x.toLowerCase())
      // One name heard as two words, "Koth ari": only when one of them is no word at all.
      if (b && LATIN.test(b.w) && text.slice(a.to, b.from) === ' ' && a.w.length + b.w.length >= 6 && !(known(a.w) && known(b.w)) && !this.like(a.w) && !this.like(b.w)) {
        const both = this.like(a.w + b.w)
        if (both) { out += text.slice(at, a.from) + both; at = b.to; i++; continue }
      }
      if (a.w.length < 4 || known(a.w)) continue
      const name = this.like(a.w)
      if (name) { out += text.slice(at, a.from) + name; at = a.to }
    }
    return out + text.slice(at)
  }
}
