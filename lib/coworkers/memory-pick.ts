/**
 * Which notes fit a question. Code decides, no model: words as typed and words as they sound, rare words counting more
 * than common ones. "None fits" is a normal answer: too many notes make a small model worse, not better.
 */
import { oneOf, sameSound, soundKey, soundOf, wordsOf } from './memory-sound'
import { meaningOf } from './memory-words'

export interface Pickable { id: string; topic: string; text: string; sound: string | null; changedAt: Date; projectId?: string | null; writtenBy?: string | null; /** What somebody would say when this matters. */ phrases?: readonly string[] }
export interface Ranked<T> { note: T; score: number; /** Fits well enough to be handed over without being asked for. */ strong: boolean; /** Fits, but others fit better: worth a name. */ fits: boolean; /** The words of the question it was found by. */ by: string[]; /** One of its own phrases was said. */ phrase: boolean }
export interface RankOptions {
  /** Which ways of finding are used. All of them, except in the exam. */
  sound?: boolean; trade?: boolean
  /** Ids in order of nearness, from a service that knows meanings (M6). Its place is here; nothing gives it yet. */
  meaning?: readonly string[]
}

/** Words that say nothing about what a note is about, in the three ways people write here. */
const EMPTY = new Set(`
  a an the this that these those is are was were be been am do does did has have had will would shall should can could may might must not no yes of in on at to for from with by about as into over under and or but if then than so
  it its he she they we you i me my mine our ours your yours his her their them us who whom whose which what when where why how many much there here any all some each every also just only very more most other same please kindly
  ok okay thanks thank hi hello dear sir madam want need like get got let go know tell say said see show give given take make made use using write written draft prepare send put find look check keep new old now today again
  hai hain he ka ki ke ko se me mein mai main par pe aur ya jo kya kaun kis kiska kiski kiske kab kahan kahaan kaha kaise kaisa kaisi kitna kitni kitne kyu kyun tha thi the ho hoga hogi hota hoti hote hua hui kar karo karna karke kare karein karen kiya kijiye raha rahi rahe
  do de dena dedo dijiye lo lena wala wali wale nahi nahin nai na mat bhi hi to toh ab abhi ye yeh wo woh is us iska iski iske uska uski uske mera meri mere mujhe hum humko hamara hamari hamare hame humein apna apni apne aap aapka tum unka unki unke unko unhe unhone inka chahiye chahie bata batao bataiye likh likho likhna bana banao banana bhej bhejo bhejna sab sabhi kuch koi phir liye saath tak wahi yahi ji haan han theek thik accha acha shukriya dhanyavaad
  है हैं का की के को से में पर और या जो क्या कौन किस किसका किसकी किसके कब कहाँ कहां कैसे कैसा कैसी कितना कितनी कितने क्यों था थी थे हो होगा होगी होता होती होते हुआ हुई कर करो करना करके करें किया कीजिए रहा रही रहे दो दे देना दीजिए लो लेना वाला वाली वाले नहीं ना न मत भी ही तो अब अभी ये यह वो वह इस उस इसका इसकी इसके उसका उसकी उसके मेरा मेरी मेरे मुझे हम हमको हमारा हमारी हमारे हमें अपना अपनी अपने आप आपका तुम उनका उनकी उनके उनको उन्हें उन्होंने इनका चाहिए बता बताओ बताइए लिखो लिखना बनाओ बनाना भेजो भेजना सब सभी कुछ कोई फिर लिए साथ तक वही यही जी हाँ हां ठीक अच्छा शुक्रिया धन्यवाद
`.split(/\s+/).filter((w) => w !== ''))
const contentWords = (text: string): string[] => [...new Set(wordsOf(text).filter((w) => !EMPTY.has(w) && (w.length > 1 || /\d/.test(w))))]
/** What is left of a text when the empty words are gone. Nothing left: "ok, thanks" starts no search. */
export const subjectOf = contentWords

/** Words that say which detail is wanted, not of what: a note about file names does not tell the name of the lawyer. */
const DETAILS: ReadonlySet<string | null> = new Set(['name', 'phone', 'address'].map(meaningOf))
const MOST_ASKED = 60
/** A note must reach this share of the best one, so one good hit does not bring four poor ones along. */
const NEAR_BEST = 0.35
const TOPIC_COUNTS = 1.6

/** The phrase that is fully said in this text, in whatever spelling or of the two languages, or null. */
export const heard = (phrases: readonly string[], text: string): string | null => (phrases.length === 0 ? null : hearer(text)(phrases))
const withOne = (words: readonly string[]): string[] => [...new Set([...words, ...words.map(oneOf)])]
function hearer(text: string): (phrases: readonly string[]) => string | null {
  const said = wordsOf(text.slice(0, 8000))
  const words = withOne(said)
  const [exact, keys, meanings] = [new Set(words), words.map(soundKey), new Set(words.map(meaningOf).filter((m) => m !== null))]
  const says = (w: string): boolean => { const [key, means] = [soundKey(w), meaningOf(w)]; return exact.has(w) || (means !== null && meanings.has(means)) || keys.some((k) => sameSound(key, k) >= 0.7) }
  return (phrases) => phrases.find((p) => { const want = contentWords(p); return want.length > 0 && want.every(says) }) ?? null
}

interface Read { topic: Set<string>; topicKeys: string[]; words: Set<string>; keys: string[]; meanings: Set<string> }

/** Best first. Notes that share nothing with the question are left out. */
export function rank<T extends Pickable>(question: string, notes: readonly T[], o: RankOptions = {}): Array<Ranked<T>> {
  const [bySound, byTrade] = [o.sound !== false, o.trade !== false]
  const asked = contentWords(question).slice(0, MOST_ASKED).map((w) => ({ w, key: soundKey(w), means: byTrade ? meaningOf(w) : null }))
  const read = notes.map((n): Read => {
    const [topic, all] = [wordsOf(n.topic), wordsOf(`${n.topic} ${n.text}`)]
    // The stored keys are for topic and text together, in the same order.
    const keys = !bySound ? [] : n.sound?.split(' ') ?? soundOf(`${n.topic} ${n.text}`).split(' ')
    return { topic: new Set(withOne(topic)), topicKeys: bySound ? topic.map(soundKey) : [], words: new Set(withOne(all)), keys: [...new Set(keys)], meanings: new Set(byTrade ? all.map(meaningOf).filter((m) => m !== null) : []) }
  })
  // Asked for nothing but a detail, or a note that is about nothing else ("Address"): then such a word is all there is.
  const bareDetail = (words: readonly string[]): boolean => words.every((w) => { const m = meaningOf(w); return m !== null && DETAILS.has(m) })
  const onlyDetails = bareDetail(asked.map((a) => a.w))
  const heardBefore = new Map<string, number>()
  const hit = (a: { w: string; key: string; means: string | null }, words: ReadonlySet<string>, keys: readonly string[]): number => {
    if (words.has(a.w) || words.has(oneOf(a.w))) return 1
    let best = 0
    for (const k of keys) {
      // A firm can have thousands of notes, and the same words stand in most of them.
      let s = heardBefore.get(`${a.key} ${k}`)
      if (s === undefined) heardBefore.set(`${a.key} ${k}`, s = sameSound(a.key, k))
      if (s > best) best = s
      if (best === 1) break
    }
    return best * 0.95
  }
  const table = asked.map((a) => read.map((r) => {
    const whole = hit(a, r.words, r.keys)
    const meant = a.means !== null && r.meanings.has(a.means) ? 0.8 : 0
    return { n: Math.max(whole, meant), topic: whole > 0 && hit(a, r.topic, r.topicKeys) > 0 }
  }))
  // A word that stands in nearly every note says little about any of them.
  const weight = table.map((row) => Math.log((notes.length + 8) / (row.filter((c) => c.n > 0).length + 1)))
  const hears = hearer(question)
  const found = notes.map((note, i) => {
    let [score, hits, inTopic, subject] = [0, 0, false, onlyDetails]
    const by: string[] = []
    for (const [j, row] of table.entries()) {
      const c = row[i]!
      if (c.n === 0) continue
      score += weight[j]! * c.n * (c.topic ? TOPIC_COUNTS : 1)
      hits += 1
      inTopic ||= c.topic
      subject ||= asked[j]!.means === null || !DETAILS.has(asked[j]!.means)
      by.push(asked[j]!.w)
    }
    // One of its own phrases was said: that is as sure as it gets without a model (OC2).
    const phrase = note.phrases && note.phrases.length > 0 ? hears(note.phrases) : null
    if (phrase !== null) { score += Math.log(notes.length + 8) * TOPIC_COUNTS * contentWords(phrase).length; hits += 1 }
    return { note, score, hits, inTopic, subject: subject || bareDetail(contentWords(note.topic)), by, phrase: phrase !== null }
  }).filter((x) => x.hits > 0 && x.score > 0).sort((a, b) => b.score - a.score || b.note.changedAt.getTime() - a.note.changedAt.getTime() || (a.note.id < b.note.id ? -1 : 1))
  const best = found[0]?.score ?? 0
  const fits = (x: (typeof found)[number]): boolean => x.phrase || (x.subject && (x.inTopic || x.hits >= 2 || asked.length <= 2))
  const byWords = found.map((x): Ranked<T> => ({ note: x.note, score: x.score, strong: x.score >= best * NEAR_BEST && fits(x), fits: fits(x), by: x.by, phrase: x.phrase }))
  return o.meaning && o.meaning.length > 0 ? joined(byWords, notes, o.meaning) : byWords
}

/** Two lists become one by place in the list, never by adding numbers that mean different things. */
function joined<T extends Pickable>(byWords: ReadonlyArray<Ranked<T>>, notes: readonly T[], meaning: readonly string[]): Array<Ranked<T>> {
  const place = (i: number): number => (i < 0 ? 0 : 1 / (60 + i + 1))
  return notes.map((note): Ranked<T> => {
    const [w, m] = [byWords.findIndex((x) => x.note.id === note.id), meaning.indexOf(note.id)]
    return { note, score: place(w) + place(m), strong: byWords[w]?.strong === true || (m >= 0 && m < 3), fits: byWords[w]?.fits === true || m >= 0, by: byWords[w]?.by ?? [], phrase: byWords[w]?.phrase ?? false }
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (a.note.id < b.note.id ? -1 : 1))
}
