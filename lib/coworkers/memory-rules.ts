/** What kind of thing a note says and where it may go. Worked out from its words by code, so no page or file can talk it round. */
import { soundKey, wordsOf } from './memory-sound'

export type Area = 'work' | 'contact' | 'personal'

const keys = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/).map((w) => soundKey(w).replace('~', '')))
/** Health, own money, faith and politics: never written down for a project or for the whole firm. */
const DELICATE = keys(`
  illness sick sickness disease medicine medicines allergy allergic allergies diabetes diabetic pregnant pregnancy surgery therapy depression cancer disability blood salary salaries debt debts loan religion religious caste praying politics divorce
  beemar beemari bimar bimari dawai dawa allergi ilaaj tankhwah tankha vetan karz karza udhaar dharm jaati jati rajneeti talaq
  बीमार बीमारी दवाई दवा एलर्जी इलाज तनख्वाह वेतन कर्ज़ कर्जा उधार धर्म जाति राजनीति तलाक`)
/** The person's life outside work. */
const HOME = keys(`
  wife husband son daughter child children kids mother father mummy papa family married marriage wedding anniversary birthday tea coffee lunch dinner breakfast vegetarian diet hobby holiday gym prayer fasting
  biwi patni pati beta beti bachche bacche maa pitaji shaadi shadi janamdin chai chaay khana naashta nashta shakahari vrat upvas chhutti
  पत्नी बीवी पति बेटा बेटी बच्चे माँ मां पिताजी परिवार शादी जन्मदिन चाय कॉफी कॉफ़ी खाना नाश्ता शाकाहारी व्रत उपवास छुट्टी`)
const some = (text: string, of: ReadonlySet<string>): boolean => wordsOf(text).some((w) => of.has(soundKey(w).replace('~', '')))

export const isDelicate = (text: string): boolean => some(text, DELICATE)
export const areaOf = (text: string): Area => (isDelicate(text) || some(text, HOME) ? 'personal' : /[\w.+-]{1,64}@[\w-]{1,63}\.\w|(?:\+?\d[ -]?){10}/.test(text) ? 'contact' : 'work')

/** "I am allergic to that paint", not "the cancer hospital tender": the person's own matter, which the program never carries into another job by itself. */
export const ofThemselves = (text: string): boolean => isDelicate(text) && /(?<![\p{L}\p{M}])(?:i|i['’]m|my|me|mine|main|mai|mera|meri|mere|mujhe|mujhko|मैं|मेरा|मेरी|मेरे|मुझे|मुझको)(?![\p{L}\p{M}])/iu.test(text)

/** The person asks for something every time, not only now. */
export const isRule = (text: string): boolean => /\b(?:always|never|every\s?time|each time|from now on|hamesha|humesha|har baar|kabhi\s+(?:bhi\s+)?(?:nahi|nahin|na|mat))\b|हमेशा|हर बार|कभी\s+(?:भी\s+)?(?:नहीं|न|मत)/iu.test(text)

/** These coworkers write to people outside the firm, or fill in their forms. */
const WRITE_OUT = ['w02', 'w08', 'w09', 'w11']
const OUTSIDE = keys(`
  letter letters email emails mail reply proposal proposals tender tenders bid quotation quote invoice post posts caption captions linkedin instagram facebook brochure whatsapp sms message authority vendor supplier client clients
  chitthi patra jawab sandesh nivida prastav grahak चिट्ठी पत्र जवाब संदेश ईमेल मेल निविदा प्रस्ताव टेंडर ग्राहक क्लाइंट पोस्ट`)
/** Is this a job whose result people outside the firm will read? Said too often is the safe side: then a personal note is left out. */
export const goesOut = (coworkerId: string, task: string): boolean => WRITE_OUT.includes(coworkerId) || some(task, OUTSIDE)

/** Something that looks like a web or mail address. */
const ADDRESS = /https?:|www\.|\S@\S|\b[a-z\d-]+\.(?:com|net|org|in|io|co|dev|app|info|biz|site|xyz)\b/i
/**
 * Whether a note counts as text from outside for this reader. Who leads the project accepted what a colleague wrote, but an
 * address in it may lead somewhere the reader never meant.
 */
export const leadsOut = (n: { fromOutside: boolean; userId: string; scope: string; topic: string; text: string }, reader: string): boolean =>
  n.fromOutside || (n.userId !== reader && n.scope === 'project' && ADDRESS.test(`${n.topic} ${n.text}`))
