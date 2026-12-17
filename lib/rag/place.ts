/**
 * The place a bylaws question is about (gap B3).
 *
 * The chat used to search every state's bylaws whatever the question said,
 * so "FAR for a 200 sq m plot in Dehradun" could be answered from
 * Jharkhand's tables. Here the state is read from the question: a state or
 * UT name, a city, or a development authority, in English, Hindi
 * (Devanagari) and romanised Hindi ("देहरादून", "dehradoon", "ddun",
 * "लखनऊ", "lakhnau"). The caller searches that state's documents only.
 *
 * Reuses the folder tables of lib/rag/regions.ts (STATES, PLACES and the
 * guarded two-letter ABBREVIATIONS), and adds what a question needs on top:
 * Hindi and romanised spellings, and the major cities and authorities of
 * every state. Two-letter abbreviations count only in capitals ("in UP",
 * never "set up") and only where regions.ts's guards let them through
 * ("MP 2041" is a master plan, "5 HP" a pump).
 *
 * Words that are also everyday Hindi or English words are left out on
 * purpose: Gaya ("gaya" = went), Puri, Kota ("quota"), Bilaspur (two states),
 * Dwarka (Delhi and Gujarat), Aurangabad (two states).
 */
import { ABBREVIATIONS, PLACES, STATES } from './regions'
import { CONTEXT_ABBREVIATIONS, EXTRA_CITIES } from './place-extra'

export type PlaceKind = 'state' | 'city' | 'authority' | 'abbreviation'

export interface PlaceMatch {
  state: string
  /** The words of the question that named it. */
  text: string
  kind: PlaceKind
  /** The city or authority, when one was named (canonical spelling). */
  city?: string
}

export interface PlacesInQuestion {
  /** Distinct states named, in the order first named. */
  states: string[]
  matches: PlaceMatch[]
}

/** Not a letter, mark or digit in any script: \b does not work for Devanagari. */
const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Spaces, dots and hyphens inside a name are interchangeable ("dehra dun", "dehra-dun", "d.dun"). */
const namePattern = (s: string) => escapeRe(s.normalize('NFC').toLowerCase()).replace(/(?:\\\.|\\-|\s)+/g, String.raw`[\s.\-]*`)
const anyOf = (names: string[]) =>
  new RegExp(`${B}(?:${[...names].sort((a, b) => b.length - a.length).map(namePattern).join('|')})${E}`, 'giu')

/** Hindi and romanised spellings of state and UT names, beyond regions.ts's English ones. */
const STATE_NAMES: Array<[string, string[]]> = [
  ['Andhra Pradesh', ['आंध्र प्रदेश', 'आन्ध्र प्रदेश', 'आंध्रप्रदेश', 'andhra pardesh']],
  ['Arunachal Pradesh', ['अरुणाचल प्रदेश', 'अरुणाचल']],
  ['Assam', ['असम', 'आसाम', 'asam']],
  ['Bihar', ['बिहार']],
  ['Chhattisgarh', ['छत्तीसगढ़', 'छत्तीसगढ', 'chattisgarh', 'chhatisgarh']],
  ['Delhi', ['दिल्ली', 'नई दिल्ली', 'dilli', 'new delhi', 'nai dilli', 'ncr delhi', 'delhi ncr']],
  ['Goa', ['गोवा', 'gova']],
  ['Gujarat', ['गुजरात', 'gujrat']],
  ['Haryana', ['हरियाणा', 'हरयाणा', 'hariyana']],
  ['Himachal Pradesh', ['हिमाचल प्रदेश', 'हिमाचल']],
  ['Jammu and Kashmir', ['जम्मू कश्मीर', 'जम्मू-कश्मीर', 'जम्मू और कश्मीर', 'कश्मीर', 'jammu & kashmir']],
  ['Jharkhand', ['झारखंड', 'झारखण्ड', 'jharkand']],
  ['Karnataka', ['कर्नाटक', 'karnatak']],
  ['Kerala', ['केरल', 'केरला', 'keral']],
  ['Madhya Pradesh', ['मध्य प्रदेश', 'मध्यप्रदेश', 'madhyapradesh', 'madhya pardesh']],
  ['Maharashtra', ['महाराष्ट्र', 'maharastra', 'maharashtr']],
  ['Manipur', ['मणिपुर']],
  ['Meghalaya', ['मेघालय']],
  ['Mizoram', ['मिज़ोरम', 'मिजोरम']],
  ['Nagaland', ['नागालैंड', 'नगालैंड']],
  ['Odisha', ['ओडिशा', 'उड़ीसा', 'ओड़िशा', 'odissa']],
  ['Punjab', ['पंजाब']],
  ['Rajasthan', ['राजस्थान', 'rajastan']],
  ['Sikkim', ['सिक्किम']],
  ['Tamil Nadu', ['तमिलनाडु', 'तमिल नाडु', 'tamilnadu']],
  ['Telangana', ['तेलंगाना', 'तेलंगाणा', 'telengana']],
  ['Tripura', ['त्रिपुरा']],
  ['Uttar Pradesh', ['उत्तर प्रदेश', 'उत्तरप्रदेश', 'उ.प्र.', 'उ0प्र0', 'uttarpradesh', 'uttar pardesh', 'utter pradesh', 'utter pardesh']],
  ['Uttarakhand', ['उत्तराखंड', 'उत्तराखण्ड', 'उत्तरांचल', 'uttrakhand', 'uttarkhand', 'utterakhand', 'uttarakhnd', 'uttaranchal']],
  ['West Bengal', ['पश्चिम बंगाल', 'पश्चिमी बंगाल', 'बंगाल', 'paschim bangal', 'west bangal']],
  ['Chandigarh', ['चंडीगढ़', 'चण्डीगढ़', 'चंडीगढ', 'chandigad']],
  ['Puducherry', ['पुडुचेरी', 'पांडिचेरी', 'pondy']],
  ['Ladakh', ['लद्दाख', 'ladak']],
  ['Dadra and Nagar Haveli and Daman and Diu', ['दादरा नगर हवेली', 'दमन', 'दीव', 'silvassa', 'सिलवासा']],
  ['Lakshadweep', ['लक्षद्वीप', 'kavaratti']],
  ['Andaman and Nicobar Islands', ['अंडमान', 'निकोबार', 'port blair', 'पोर्ट ब्लेयर']],
]

/** [canonical city or authority, state, kind, every spelling]. */
const BASE_CITIES: Array<[string, string, 'city' | 'authority', string[]]> = [
  // Uttarakhand
  ['Dehradun', 'Uttarakhand', 'city', ['dehradun', 'dehra dun', 'dehradoon', 'deharadun', 'dehardun', 'dehradn', 'ddun', 'd dun', 'd.dun', 'doon', 'देहरादून', 'देहरादुन', 'देहारादून', 'दून']],
  ['Mussoorie', 'Uttarakhand', 'city', ['mussoorie', 'mussorie', 'masoorie', 'mussourie', 'मसूरी']],
  ['Haridwar', 'Uttarakhand', 'city', ['haridwar', 'hardwar', 'हरिद्वार']],
  ['Rishikesh', 'Uttarakhand', 'city', ['rishikesh', 'ऋषिकेश']],
  ['Roorkee', 'Uttarakhand', 'city', ['roorkee', 'rurki', 'रुड़की', 'रूड़की']],
  ['Haldwani', 'Uttarakhand', 'city', ['haldwani', 'हल्द्वानी']],
  ['Nainital', 'Uttarakhand', 'city', ['nainital', 'naini tal', 'नैनीताल']],
  ['Almora', 'Uttarakhand', 'city', ['almora', 'अल्मोड़ा']],
  ['Kashipur', 'Uttarakhand', 'city', ['kashipur', 'काशीपुर']],
  ['Rudrapur', 'Uttarakhand', 'city', ['rudrapur', 'रुद्रपुर']],
  ['Pithoragarh', 'Uttarakhand', 'city', ['pithoragarh', 'पिथौरागढ़']],
  ['Kotdwar', 'Uttarakhand', 'city', ['kotdwar', 'kotdwara', 'कोटद्वार']],
  ['MDDA', 'Uttarakhand', 'authority', ['mdda', 'एमडीडीए', 'एम.डी.डी.ए.']],
  ['HRDA', 'Uttarakhand', 'authority', ['hrda']],
  // Uttar Pradesh
  ['Lucknow', 'Uttar Pradesh', 'city', ['lucknow', 'lakhnau', 'lakhnow', 'lko', 'लखनऊ', 'लखनउ']],
  ['Noida', 'Uttar Pradesh', 'city', ['noida', 'greater noida', 'नोएडा', 'नोयडा']],
  ['Ghaziabad', 'Uttar Pradesh', 'city', ['ghaziabad', 'gaziabad', 'गाज़ियाबाद', 'गाजियाबाद']],
  ['Kanpur', 'Uttar Pradesh', 'city', ['kanpur', 'cawnpore', 'कानपुर']],
  ['Varanasi', 'Uttar Pradesh', 'city', ['varanasi', 'banaras', 'benares', 'वाराणसी', 'बनारस']],
  ['Prayagraj', 'Uttar Pradesh', 'city', ['prayagraj', 'allahabad', 'प्रयागराज', 'इलाहाबाद']],
  ['Agra', 'Uttar Pradesh', 'city', ['agra', 'आगरा']],
  ['Meerut', 'Uttar Pradesh', 'city', ['meerut', 'मेरठ']],
  ['Gorakhpur', 'Uttar Pradesh', 'city', ['gorakhpur', 'गोरखपुर']],
  ['Bareilly', 'Uttar Pradesh', 'city', ['bareilly', 'बरेली']],
  ['Aligarh', 'Uttar Pradesh', 'city', ['aligarh', 'अलीगढ़']],
  ['Ayodhya', 'Uttar Pradesh', 'city', ['ayodhya', 'अयोध्या']],
  ['LDA', 'Uttar Pradesh', 'authority', ['lda', 'एलडीए']],
  ['YEIDA', 'Uttar Pradesh', 'authority', ['yeida', 'gnida']],
  // Delhi
  ['DDA', 'Delhi', 'authority', ['dda', 'डीडीए']],
  // Maharashtra
  ['Mumbai', 'Maharashtra', 'city', ['mumbai', 'bombay', 'navi mumbai', 'मुंबई', 'मुम्बई']],
  ['Pune', 'Maharashtra', 'city', ['pune', 'poona', 'pimpri chinchwad', 'पुणे']],
  ['Nagpur', 'Maharashtra', 'city', ['nagpur', 'नागपुर']],
  ['Nashik', 'Maharashtra', 'city', ['nashik', 'nasik', 'नासिक']],
  ['Kudal', 'Maharashtra', 'city', ['kudal', 'कुडाळ', 'कुडाल']],
  ['Sindhudurg', 'Maharashtra', 'city', ['sindhudurg', 'सिंधुदुर्ग']],
  ['CIDCO', 'Maharashtra', 'authority', ['cidco', 'pmrda', 'pcmc', 'mhada']],
  // Karnataka
  ['Bengaluru', 'Karnataka', 'city', ['bengaluru', 'bangalore', 'banglore', 'बेंगलुरु', 'बेंगलूरु', 'बैंगलोर']],
  ['Mysuru', 'Karnataka', 'city', ['mysuru', 'mysore', 'मैसूर']],
  ['Mangaluru', 'Karnataka', 'city', ['mangaluru', 'mangalore']],
  ['BDA Bengaluru', 'Karnataka', 'authority', ['bmrda']],
  // Tamil Nadu
  ['Chennai', 'Tamil Nadu', 'city', ['chennai', 'madras', 'चेन्नई']],
  ['Coimbatore', 'Tamil Nadu', 'city', ['coimbatore', 'कोयंबटूर']],
  ['Madurai', 'Tamil Nadu', 'city', ['madurai', 'मदुरै']],
  // Telangana
  ['Hyderabad', 'Telangana', 'city', ['hyderabad', 'secunderabad', 'हैदराबाद']],
  ['Warangal', 'Telangana', 'city', ['warangal']],
  // Andhra Pradesh
  ['Visakhapatnam', 'Andhra Pradesh', 'city', ['visakhapatnam', 'vizag', 'विशाखापत्तनम']],
  ['Vijayawada', 'Andhra Pradesh', 'city', ['vijayawada', 'विजयवाड़ा']],
  ['Amaravati', 'Andhra Pradesh', 'city', ['amaravati']],
  ['Tirupati', 'Andhra Pradesh', 'city', ['tirupati', 'तिरुपति']],
  // West Bengal
  ['Kolkata', 'West Bengal', 'city', ['kolkata', 'calcutta', 'howrah', 'कोलकाता', 'कलकत्ता']],
  ['Siliguri', 'West Bengal', 'city', ['siliguri', 'सिलीगुड़ी']],
  // Gujarat
  ['Ahmedabad', 'Gujarat', 'city', ['ahmedabad', 'amdavad', 'अहमदाबाद']],
  ['Vadodara', 'Gujarat', 'city', ['vadodara', 'baroda', 'वडोदरा']],
  ['Rajkot', 'Gujarat', 'city', ['rajkot', 'राजकोट']],
  ['Gandhinagar', 'Gujarat', 'city', ['gandhinagar', 'गांधीनगर']],
  // Rajasthan
  ['Jaipur', 'Rajasthan', 'city', ['jaipur', 'जयपुर']],
  ['Jodhpur', 'Rajasthan', 'city', ['jodhpur', 'जोधपुर']],
  ['Udaipur', 'Rajasthan', 'city', ['udaipur', 'उदयपुर']],
  ['Ajmer', 'Rajasthan', 'city', ['ajmer', 'अजमेर']],
  // Madhya Pradesh
  ['Bhopal', 'Madhya Pradesh', 'city', ['bhopal', 'भोपाल']],
  ['Indore', 'Madhya Pradesh', 'city', ['indore', 'इंदौर', 'इन्दौर']],
  ['Gwalior', 'Madhya Pradesh', 'city', ['gwalior', 'ग्वालियर']],
  ['Jabalpur', 'Madhya Pradesh', 'city', ['jabalpur', 'जबलपुर']],
  // Bihar, Jharkhand, Odisha, Chhattisgarh
  ['Patna', 'Bihar', 'city', ['patna', 'पटना']],
  ['Ranchi', 'Jharkhand', 'city', ['ranchi', 'रांची', 'राँची']],
  ['Jamshedpur', 'Jharkhand', 'city', ['jamshedpur', 'जमशेदपुर']],
  ['Dhanbad', 'Jharkhand', 'city', ['dhanbad', 'धनबाद']],
  ['Bhubaneswar', 'Odisha', 'city', ['bhubaneswar', 'bhubaneshwar', 'भुवनेश्वर']],
  ['Cuttack', 'Odisha', 'city', ['cuttack', 'कटक']],
  ['Raipur', 'Chhattisgarh', 'city', ['raipur', 'naya raipur', 'nava raipur', 'रायपुर']],
  ['Bhilai', 'Chhattisgarh', 'city', ['bhilai', 'भिलाई']],
  // Haryana, Punjab, Chandigarh, Himachal
  ['Gurugram', 'Haryana', 'city', ['gurugram', 'gurgaon', 'गुरुग्राम', 'गुड़गांव', 'गुड़गाँव']],
  ['Faridabad', 'Haryana', 'city', ['faridabad', 'फरीदाबाद']],
  ['Panchkula', 'Haryana', 'city', ['panchkula', 'पंचकूला']],
  ['Ludhiana', 'Punjab', 'city', ['ludhiana', 'लुधियाना']],
  ['Amritsar', 'Punjab', 'city', ['amritsar', 'अमृतसर']],
  ['Jalandhar', 'Punjab', 'city', ['jalandhar', 'jullundur', 'जालंधर']],
  ['Mohali', 'Punjab', 'city', ['mohali', 'मोहाली']],
  ['Shimla', 'Himachal Pradesh', 'city', ['shimla', 'simla', 'शिमला']],
  ['Manali', 'Himachal Pradesh', 'city', ['manali', 'मनाली']],
  ['Dharamshala', 'Himachal Pradesh', 'city', ['dharamshala', 'dharamsala', 'धर्मशाला']],
  ['Solan', 'Himachal Pradesh', 'city', ['solan', 'सोलन']],
  // Jammu and Kashmir, Ladakh
  ['Srinagar', 'Jammu and Kashmir', 'city', ['srinagar', 'श्रीनगर']],
  ['Leh', 'Ladakh', 'city', ['leh', 'लेह']],
  // Kerala, Goa, North East
  ['Thiruvananthapuram', 'Kerala', 'city', ['thiruvananthapuram', 'trivandrum', 'तिरुवनंतपुरम']],
  ['Kochi', 'Kerala', 'city', ['kochi', 'cochin', 'ernakulam', 'कोच्चि']],
  ['Kozhikode', 'Kerala', 'city', ['kozhikode', 'calicut']],
  ['Panaji', 'Goa', 'city', ['panaji', 'panjim', 'margao', 'पणजी']],
  ['Guwahati', 'Assam', 'city', ['guwahati', 'gauhati', 'गुवाहाटी']],
  ['Shillong', 'Meghalaya', 'city', ['shillong', 'शिलांग']],
  ['Imphal', 'Manipur', 'city', ['imphal', 'इंफाल']],
  ['Aizawl', 'Mizoram', 'city', ['aizawl', 'आइज़ोल']],
  ['Kohima', 'Nagaland', 'city', ['kohima', 'कोहिमा']],
  ['Agartala', 'Tripura', 'city', ['agartala', 'अगरतला']],
  ['Gangtok', 'Sikkim', 'city', ['gangtok', 'गंगटोक']],
  ['Itanagar', 'Arunachal Pradesh', 'city', ['itanagar', 'ईटानगर']],
  ['Puducherry', 'Puducherry', 'city', ['pondicherry', 'पांडिचेरी']],
]

/** Named only with a capital: "Thane" (city) vs "thane" (police stations), "Surat" vs "surat" (face). */
const CASED_CITIES: Array<[string, string, RegExp]> = [
  ['Thane', 'Maharashtra', /(?<![\p{L}\p{M}])Thane(?![\p{L}\p{M}])/gu],
  ['Surat', 'Gujarat', /(?<![\p{L}\p{M}])Surat(?![\p{L}\p{M}])/gu],
]

/** The hand-made list first (its spellings win), then districts, authorities and localities (place-extra.ts). */
const CITIES = [...BASE_CITIES, ...EXTRA_CITIES]
const CITY_RES = CITIES.map(([name, state, kind, forms]) => ({ name, state, kind, re: anyOf(forms) }))
const STATE_NAME_RES = STATE_NAMES.map(([state, forms]) => ({ state, re: anyOf(forms) }))
const globalCopy = (re: RegExp) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)
const REGION_STATE_RES = STATES.map(([state, re]) => ({ state, re: globalCopy(re) }))
const REGION_PLACE_RES = PLACES.map(([state, re]) => ({ state, re: globalCopy(re) }))
const ABBR_RES = ABBREVIATIONS.map(([state, re]) => ({ state, re: globalCopy(re) }))
/** A place name followed by one of these is a road, not a place. */
const ROAD_AFTER = /^\s*(?:road|rd\b|bypass|by-pass|highway|marg\b|chowk\b|crossing|रोड|मार्ग)/iu
/** "J&K", "J & K", "JK" is too loose; "J and K" too. */
const JK = /(?<![\p{L}])J\s*(?:&|and)\s*K(?![\p{L}])/gu

/** Lowercased, with "_" and "-" as spaces, one character for one so match
 * positions line up with the question as typed. */
function plain(text: string): string {
  return text.toLowerCase().replace(/[_-]/g, ' ')
}

/**
 * Every place the question names, in the order they appear. Cities and
 * authorities first (so "Dehradun" is reported as the city, not just
 * Uttarakhand), then state names, then capitalised abbreviations.
 */
export function placesIn(question: string): PlacesInQuestion {
  const text = question.normalize('NFC')
  const low = plain(text)
  const found: Array<PlaceMatch & { at: number; end: number }> = []
  const taken = (at: number, end: number) => found.some((f) => at < f.end && end > f.at)
  const add = (m: RegExpMatchArray, state: string, kind: PlaceKind, city?: string) => {
    const at = m.index ?? 0
    const end = at + m[0].length
    if (taken(at, end)) return
    // "Raipur road", "Saharanpur bypass" in a Dehradun question: a road named after a town, not the town.
    if (kind !== 'state' && ROAD_AFTER.test(text.slice(end))) return
    found.push({ state, kind, at, end, text: text.slice(at, end).trim(), ...(city ? { city } : {}) })
  }
  for (const c of CITY_RES) for (const m of low.matchAll(c.re)) add(m, c.state, c.kind, c.name)
  for (const [name, state, re] of CASED_CITIES) for (const m of text.matchAll(re)) add(m, state, 'city', name)
  for (const p of REGION_PLACE_RES) for (const m of low.matchAll(p.re)) add(m, p.state, 'city')
  for (const s of STATE_NAME_RES) for (const m of low.matchAll(s.re)) add(m, s.state, 'state')
  for (const s of REGION_STATE_RES) for (const m of low.matchAll(s.re)) add(m, s.state, 'state')
  for (const m of text.matchAll(JK)) add(m, 'Jammu and Kashmir', 'abbreviation')
  // Two-letter abbreviations: regions.ts's guards on the lowercased text,
  // and written in capitals in the question ("in UP", never "set up").
  for (const a of ABBR_RES) {
    for (const m of low.matchAll(a.re)) {
      const at = m.index ?? 0
      const raw = text.slice(at, at + m[0].length)
      if (raw !== raw.toUpperCase()) continue
      add(m, a.state, 'abbreviation')
    }
  }
  // "AP high-rise", "TN building rules": capitals only, next to a word about rules or a place.
  for (const [state, re, capsOnly] of CONTEXT_ABBREVIATIONS) for (const m of text.matchAll(re)) { if (capsOnly && m[0] !== m[0].toUpperCase()) continue; add(m, state, 'abbreviation') }
  found.sort((x, y) => x.at - y.at)
  const matches = found.map(({ at: _a, end: _e, ...rest }) => rest)
  return { states: [...new Set(matches.map((m) => m.state))], matches }
}

export interface ResolvedPlace {
  state: string
  /** The city or authority named, when one was. */
  city?: string
  /** The words the question used. */
  text: string
}

/** The one state the question is about, or null when it names none or several. */
export function placeOf(question: string): ResolvedPlace | null {
  const p = placesIn(question)
  if (p.states.length !== 1) return null
  const city = p.matches.find((m) => m.city)
  return { state: p.states[0]!, ...(city?.city ? { city: city.city } : {}), text: (city ?? p.matches[0]!).text }
}
