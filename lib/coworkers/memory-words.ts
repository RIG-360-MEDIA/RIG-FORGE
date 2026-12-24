/**
 * Words of the trade that mean the same in English and Hindi. A short list by hand, so "छत" finds a note about the roof
 * without any model. Only words that have one clear meaning in an architecture or building office belong here.
 */
import { oneOf, sameSound, soundKey, wordsOf } from './memory-sound'

const SAME: readonly string[] = [
  'roof chhat terrace छत', 'floor farsh flooring फर्श', 'storey manzil मंज़िल मंजिल', 'door darwaza दरवाज़ा दरवाजा', 'window khidki खिड़की', 'wall deewar दीवार', 'kitchen rasoi किचन रसोई', 'stairs staircase stair seedhi सीढ़ी',
  'room kamra कमरा', 'colour color rang रंग', 'paint painting putai पेंट पुताई', 'brick eent ईंट', 'sand ret रेत', 'iron steel tmt loha sariya saria लोहा सरिया स्टील', 'wood timber lakdi लकड़ी', 'stone patthar पत्थर', 'water paani पानी', 'electricity electrical bijli बिजली',
  'pillar column khamba खंभा', 'foundation neenv नींव', 'garden bageecha बगीचा', 'courtyard aangan आँगन आंगन', 'road street sadak सड़क', 'land zameen plot ज़मीन जमीन प्लॉट', 'drawing drawings naksha ड्राइंग नक्शा', 'letter chitthi patra चिट्ठी पत्र',
  'meeting baithak मीटिंग बैठक', 'client customer grahak क्लाइंट ग्राहक', 'contractor thekedar कॉन्ट्रैक्टर ठेकेदार', 'engineer engineers इंजीनियर', 'architect architects vastukar आर्किटेक्ट वास्तुकार', 'payment bhugtan पेमेंट भुगतान', 'fee fees shulk फीस शुल्क', 'date tareekh तारीख',
  'phone mobile number फ़ोन फोन मोबाइल', 'address pata पता', 'name naam नाम', 'owner malik मालिक', 'signature sign sign-off hastakshar हस्ताक्षर', 'document documents dastavez दस्तावेज़ दस्तावेज', 'morning subah सुबह', 'evening shaam शाम', 'monday somvar सोमवार', 'tuesday mangalvar मंगलवार',
  'wednesday budhvar बुधवार', 'thursday guruvar गुरुवार', 'friday shukravar शुक्रवार', 'saturday shanivar शनिवार', 'sunday ravivar रविवार', 'week hafta हफ्ता', 'month mahina महीना', 'year saal साल', 'height unchai ऊँचाई ऊंचाई', 'width chaudai चौड़ाई', 'length lambai लंबाई',
  'white safed सफेद', 'black kaala काला', 'red laal लाल', 'blue neela नीला', 'green hara हरा', 'yellow peela पीला', 'cheap sasta सस्ता', 'costly expensive mehnga महंगा', 'marble sangmarmar मार्बल संगमरमर', 'tile tiles टाइल', 'lift elevator लिफ्ट', 'parking पार्किंग', 'basement tehkhana बेसमेंट तहखाना',
  'language bhasha भाषा', 'hindi हिंदी हिन्दी', 'english angrezi अंग्रेज़ी अंग्रेजी', 'font fonts फ़ॉन्ट', 'size naap साइज़ नाप', 'paper kaagaz काग़ज़ कागज', 'file files फ़ाइल फाइल', 'folder फ़ोल्डर', 'report reports रिपोर्ट', 'tender nivida टेंडर निविदा', 'proposal prastav प्रस्ताव', 'bill bills invoice बिल', 'bank बैंक',
  'fee fees shulk फीस फ़ीस शुल्क', 'offer offers prastav ऑफर ऑफ़र प्रस्ताव',
  'school vidyalaya स्कूल विद्यालय', 'hospital aspatal अस्पताल', 'temple mandir मंदिर', 'shop dukaan दुकान', 'house ghar makaan घर मकान', 'office daftar ऑफिस दफ्तर कार्यालय', 'factory karkhana फैक्ट्री कारखाना', 'shared common saanjha साझा', 'delivery deliver supply sapplai सप्लाई', 'birthday janamdin जन्मदिन',
  'site साइट', 'plan plans प्लान', 'rate rates bhaav रेट भाव', 'quotation quotations कोटेशन', 'noc एनओसी', 'visit visits daura विजिट दौरा', 'layout layouts लेआउट', 'revision revisions रिवीज़न रिवीजन', 'sample samples namoona सैंपल नमूना', 'sector सेक्टर', 'fire फायर',
  'cement सीमेंट', 'concrete कंक्रीट', 'glass kaanch ग्लास काँच कांच', 'flat flats apartment apartments फ्लैट', 'approval approvals manjoori swikriti मंज़ूरी मंजूरी स्वीकृति', 'deposit emd jamanat जमानत', 'photo photos फोटो', 'generator जनरेटर', 'furniture फर्नीचर',
  'toilet toilets shauchalay टॉयलेट शौचालय', 'bathroom bathrooms बाथरूम', 'balcony बालकनी', 'boundary chaardeewari बाउंड्री चारदीवारी', 'labour labourers mazdoor मज़दूर मजदूर लेबर', 'discount डिस्काउंट छूट', 'guarantee warranty गारंटी वारंटी', 'elevation elevations एलिवेशन',
  'project projects pariyojana प्रोजेक्ट परियोजना', 'waterproofing वॉटरप्रूफिंग', 'plaster प्लास्टर', 'inspection inspections nirikshan निरीक्षण',
]
const LIST = SAME.map((row) => { const words = wordsOf(row); return { id: words[0]!, words: new Set(words), keys: words.map(soundKey) } })
/** Sound like a word of the list, and mean something else: फीस. */
const OTHERS = new Set(['fish'])
const known = new Map<string, string | null>()

/** The common name of what this word means, or null. A near spelling counts: "khidkee" is a window too. */
export function meaningOf(word: string): string | null {
  const had = known.get(word)
  if (had !== undefined) return had
  const key = soundKey(word)
  const found = OTHERS.has(word) ? undefined : LIST.find((r) => r.words.has(word) || r.words.has(oneOf(word))) ?? LIST.find((r) => r.keys.some((k) => sameSound(k, key) >= 0.8))
  if (known.size > 20_000) known.clear()
  known.set(word, found?.id ?? null)
  return found?.id ?? null
}
