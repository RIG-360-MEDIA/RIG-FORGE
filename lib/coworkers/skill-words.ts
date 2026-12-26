/**
 * Words for choosing a skill. People write one thing in many ways: "compare the quotes", "teeno quotation compare karo",
 * "कोटेशन की तुलना करो". Here each word becomes the thing it means, so a skill written in English is found from Hindi too.
 */

/** Words that mean the same in this trade. Short ones must fit exactly; longer ones may have another ending. */
const MEANINGS: Record<string, string> = {
  form: 'form application aavedan arzi फॉर्म फार्म आवेदन अर्जी',
  fill: 'fill filled filling bhar bharna bharo bharke bharwana भर भरो भरना भरकर',
  permit: 'permit permission sanction sanctioned approval noc anumati manjuri manzoori परमिट परमिशन अनुमति मंजूरी एनओसी',
  portal: 'portal website online web वेबसाइट पोर्टल ऑनलाइन',
  paper: 'paper papers document documents docs kagaz kagaj dastavez कागज कागजात दस्तावेज डॉक्यूमेंट',
  missing: 'missing incomplete lacking baki baaki adhura kami बाकी अधूरा कम कमी गायब',
  submit: 'submit submission submitting jama जमा सबमिशन',
  checklist: 'checklist चेकलिस्ट',
  drawing: 'drawing drawings dwg sheet sheets naksha nakshe ड्रॉइंग ड्राइंग ड्रॉईंग ड्राईंग नक्शा नक्शे',
  plan: 'plan plans प्लान',
  issue: 'issue issued issuing release jari जारी',
  register: 'register रजिस्टर',
  transmittal: 'transmittal ट्रांसमिटल',
  revision: 'revision revisions rev revised रिवीजन रिविजन संशोधित',
  contractor: 'contractor contractors thekedar thekedaar ठेकेदार कॉन्ट्रैक्टर',
  rule: 'rule rules bylaw bylaws byelaw byelaws norms regulation regulations niyam नियम नियमों बायलॉ',
  setback: 'setback setbacks सेटबैक',
  coverage: 'coverage कवरेज',
  far: 'far fsi एफएआर एफएसआई',
  parking: 'parking पार्किंग',
  height: 'height unchai oonchai ऊंचाई ऊँचाई',
  floor: 'floor floors storey storeys manzil फ्लोर मंजिल',
  plot: 'plot plots प्लॉट भूखंड',
  allowed: 'allowed permitted allow permissible sakte sakta सकते सकता',
  howmuch: 'kitna kitne kitni कितना कितने कितनी',
  proposal: 'proposal proposals offer prastav प्रपोजल प्रस्ताव',
  fee: 'fee fees फीस शुल्क shulk',
  past: 'past previous last earlier old older purana purane purani pichla pichle pichli पिछला पिछले पिछली पुराना पुराने पुरानी',
  meeting: 'meeting meetings baithak mom minutes बैठक मीटिंग',
  notes: 'notes note नोट्स नोट',
  task: 'task tasks todo todos action kaam kam karya work काम कामों कार्य टास्क',
  decided: 'decided decide decisions decision tay faisla तय फैसला',
  assign: 'assign assigned baant bant सौंप बांट',
  week: 'week weekly hafta hafte saptahik हफ्ता हफ्ते साप्ताहिक सप्ताह',
  report: 'report reports रिपोर्ट',
  project: 'project projects pariyojna प्रोजेक्ट परियोजना',
  status: 'status progress pahucha pahuncha पहुंचा stand stands standing sthiti pragati update स्थिति प्रगति अपडेट स्टेटस',
  late: 'late overdue delayed pending deri der bakaya लेट देर देरी बकाया पेंडिंग',
  remind: 'remind reminder reminders chase nudge yaad followup याद रिमाइंडर',
  message: 'message messages sandesh msg संदेश मैसेज',
  consultant: 'consultant consultants salahkar structural structure mep सलाहकार कंसल्टेंट स्ट्रक्चर स्ट्रक्चरल',
  mail: 'mail mails mailed email emails emailed emailing inbox मेल ईमेल',
  folder: 'folder folders subfolder subfolders directory directories desktop downloads फोल्डर',
  file: 'file files filed फाइल फाइलें फाइलों',
  sort: 'sort sorted organise organize arrange tidy clean cleanup mess messy saaf saf bikhri bikhre scattered loose gandi ganda vyavasthit साफ बिखरी बिखरे बिखरा व्यवस्थित',
  store: 'save saved saving store collect collecting download downloaded rakh rakho daalo daal रख रखो डाल डालो सेव',
  supplier: 'supplier suppliers vendor vendors dealer dealers seller sellers sells manufacturer manufacturers vikreta सप्लायर विक्रेता विक्रेताओं डीलर वेंडर',
  find: 'find search dhundo dhundho dhoondo dhundh khojo khoj ढूंढ ढूंढो ढूंढना खोज खोजो',
  options: 'options option vikalp विकल्प ऑप्शन',
  price: 'price prices rate rates cost kimat keemat daam bhav कीमत रेट दाम भाव',
  quote: 'quote quotes quotation quotations bid bids tender tenders estimate nivida कोटेशन कोटेशनों टेंडर निविदा',
  ask: 'ask asking request enquiry inquiry enquire mangao mangwao mangwana mangana manga puchho puchna poocho मंगवाओ मंगाओ मंगवाना मांगो पूछ पूछो पूछने पूछना',
  compare: 'compare compared comparison comparing tulna cheaper cheapest lowest sasta saste sasti तुलना सस्ता सस्ती सस्ते',
  site: 'site साइट',
  visit: 'visit visited inspection inspected nirikshan gaya gaye विजिट निरीक्षण गया गए गये',
  photo: 'photo photos picture pictures image images tasveer फोटो तस्वीर तस्वीरें',
  client: 'client clients owner customer grahak malik क्लाइंट ग्राहक मालिक',
  letter: 'letter patra chitthi chithi पत्र चिट्ठी लेटर',
  payment: 'payment payments paid invoice invoices bill paisa paise bhugtan dues पेमेंट भुगतान पैसा पैसे इनवॉइस बिल',
  not: 'not no never nahi nahin nhi नहीं नही',
  come: 'aaya aayi aaye aya ayi received come आया आई आए आयी मिला',
  slides: 'presentation presentations ppt pptx slide slides deck powerpoint प्रेजेंटेशन प्रेजेन्टेशन स्लाइड स्लाइड्स पीपीटी',
  notice: 'notice notices circular circulars notification notifications gazette suchna adhisuchna सूचना अधिसूचना नोटिस सर्कुलर',
  authority: 'authority municipal municipality corporation government govt council sarkari nigam pradhikaran प्राधिकरण सरकारी निगम नगरपालिका',
  watch: 'watch monitor eye nazar roz batana bata नजर बताना रोज',
  change: 'change changes changed badla badle बदल बदले बदला बदलाव',
  new: 'new latest naya naye nayi नया नये नए नई',
  letterhead: 'letterhead लेटरहेड',
  style: 'style format formatted office फॉर्मेट ऑफिस स्टाइल',
  post: 'post posts पोस्ट',
  social: 'social instagram insta linkedin facebook सोशल इंस्टाग्राम इंस्टा लिंक्डइन फेसबुक',
  finished: 'finished completed complete done built khatam pura pure poora हुए पूरा पूरे पूरी बने बनी समाप्त',
}

/** Two or three words that only mean something together. */
const TOGETHER: ReadonlyArray<readonly [RegExp, string]> = [
  [/side[ -]by[ -]side|sabse kam|sabse sasta|सबसे कम|सबसे सस्ता|अगल बगल/giu, ' compare '],
  [/social[ -]media|सोशल मीडिया/giu, ' social '],
  [/follow(?:ed|ing)?[ -]up/gi, ' remind '],
  [/keep(?:ing)? an eye|let me know when|tell me (?:when|if)/gi, ' watch '],
  [/how (?:much|many|high|tall|big)/gi, ' kitna '],
]

/** Said in every request, so they choose nothing. */
const EMPTY = new Set(('a an the this that these those it its is are was were be been do does did has have had i we you me my our your us them they their he she of for to from in into on at with and or if as by so than then there here what which who when where how please kindly can could should would will need want make made give put write draft prepare create get send let '
  + 'ka ke ki ko se me mein main par pe hai hain ho tha the thi aur ya to bhi hi ye yeh vo woh wo jo is us isko usko iski uski iske uske karo kar karna karke karne do de dena dedo kardo bana banao banana banado likho likh likhna bhejo bhej bhejna mujhe mera mere meri hamare hamara hamari sab koi kya wala wale walo chahiye ek '
  + 'का के की को से में पर है हैं हो था थे थी और या तो भी ही यह ये वह वो जो इस उस इसको उसको इसे उसे करो कर करना करके करने दो दे देना बना बनाओ बनाना लिखो लिख लिखना भेजो भेज भेजना मुझे मेरा मेरे मेरी हमारे हमारा हमारी सब सबके सभी कोई क्या वाला वाले चाहिए एक ने जैसा').split(' '))

/** One spelling for the many ways the same sound is typed. */
export function plainWord(w: string): string {
  const s = w.normalize('NFKC').toLowerCase()
  if (/\p{Script=Devanagari}/u.test(s)) return s.normalize('NFD').replace(/\u093C/g, '').replace(/\u0901/g, '\u0902').normalize('NFC').replace(/ई/g, 'इ').replace(/ऊ/g, 'उ').replace(/\u0940/g, '\u093F').replace(/\u0942/g, '\u0941').replace(/\u0949/g, '\u093E')
  return s.normalize('NFD').replace(/\p{M}/gu, '').replace(/aa+/g, 'a').replace(/ee+|ii+/g, 'i').replace(/oo+|uu+/g, 'u').replace(/w/g, 'v').replace(/z/g, 'j').replace(/([a-z])\1/g, '$1')
}

const meaningOf = new Map<string, string>()
for (const [m, all] of Object.entries(MEANINGS)) for (const w of all.split(' ')) if (!meaningOf.has(plainWord(w))) meaningOf.set(plainWord(w), m)
const empty = new Set([...EMPTY].map(plainWord))

/** Endings that do not change what a word is about: tiles, tiled, tiling; likho, likha, likhi. */
function stem(w: string): string {
  if (/\p{Script=Devanagari}/u.test(w)) return w.length > 3 ? w.replace(/[\u093E-\u094D\u0902]+$/u, '') : w
  const s = w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w
  return s.length > 4 ? s.replace(/[aeiou]$/, '') : s
}

/** The meaning of each word that says something, in order. A word nobody listed stands for itself. */
export function meanings(text: string): string[] {
  const whole = TOGETHER.reduce((t, [words, one]) => t.replace(words, one), text.normalize('NFC'))
  return (whole.match(/[\p{L}\p{M}]+/gu) ?? []).map(plainWord).filter((w) => !empty.has(w) && [...w].length > 1).map((w) => meaningOf.get(w) ?? `=${stem(w)}`)
}

/** Sentences are looked at one by one: words far apart do not make a phrase. */
export const sentences = (text: string): string[] => text.split(/[.!?।\n;]+(?=\s|$)/u).map((s) => s.trim()).filter((s) => s !== '')

/** Other words, in all three ways of writing, for the things a question names. */
export const sameMeaning = (text: string): string[] => [...new Set(meanings(text).flatMap((m) => MEANINGS[m]?.split(' ') ?? []))]
