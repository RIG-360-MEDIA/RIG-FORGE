/**
 * A spoken talk with a coworker (H-12, H-13): it listens, waits for the end of a sentence, sends the words, reads the
 * answer aloud, and is silent the moment the person speaks. Questions are read too and can be answered by voice; a yes
 * never. The page gives it the microphone, the voice and the way to the server; everything that has to be decided stands
 * here, so it can be tested without a browser.
 */
import { aloudParts, choiceSaid, isEcho, isNo, isStop, isWait, isYes, type Aloud } from './voice-words'
import { Turns, type TurnLimits } from './voice-turns'

export type TalkState = 'off' | 'listening' | 'hearing' | 'writing' | 'thinking' | 'speaking'
/** A question card: one to four questions, each perhaps with choices. Never a card that waits for a yes. */
export interface OpenQuestion { id: string; asks: ReadonlyArray<{ question: string; choices: readonly string[] }> }
export interface TalkPorts<Sound> {
  /** The recorder keeps the last half second all the time, so the first word is whole. `end` gives the sound since `begin` and records on at once. */
  record: { begin: () => void; end: () => Promise<Sound>; drop: () => void; /** All of the turn until now, while it records on. */ soFar?: () => Promise<Sound> }
  /** Sound to words, on our own machine. */
  hear: (sound: Sound) => Promise<string>
  /** Sends the words. `heard`: how many letters of the last answer the person has really heard, null when it was all. */
  say: (text: string, heard: number | null) => Promise<void>
  /** Answers a question card, and only that one. */
  answer: (id: string, answers: string[]) => Promise<void>
  /** Reads one piece aloud. Ends when it was spoken, or at once after `stop`; fails when it could not be spoken. `at` tells how many letters of it were spoken, where the voice can say that. */
  voice: { speak: (text: string, at: (letters: number) => void) => Promise<void>; pause: () => void; goOn: () => void; stop: () => void }
  /** Does a card wait for a yes? */
  cardWaits: () => boolean
  /** The question card that is open now. */
  question: () => OpenQuestion | null
  show: { state: (s: TalkState) => void; /** The card comes to the front. */ card: () => void; problem: (why: string) => void }
  now: () => number
}
const ECHO_MS = 6000
/** Words that wait for the rest of what is being said are sent at this length, well below what one message may hold. */
const MOST_HELD = 5000
/** A machine that writes slower than this has nothing to spare for words that perhaps go on. */
const SLOW_MS = 1_200
const MOST_EARLY = 2
const NOT_HEARD = 'That was not heard. Please say it again, or write it.'
const NO_VOICE = 'I cannot read this aloud. It is on your screen.'

/** `whole`: length of the written answer, 0 when it is none. `core`: how many of the pieces are the question itself, before its choices. */
interface Reading { parts: Aloud[]; heard: number; whole: number; core: number; done: number }
interface Asked { card: OpenQuestion; given: string[] }
type Next = { kind: 'answer'; text: string } | { kind: 'ask'; card: OpenQuestion } | { kind: 'tell'; text: string }

export class LiveTalk<Sound> {
  private state: TalkState = 'off'
  private readonly turns: Turns
  private reading: Reading | null = null
  /** What was read aloud, and when. */
  private spoken: Array<{ at: number; text: string }> = []
  private runs = 0
  private session = 0
  private cut: number | null = null
  /** The person is speaking just now. */
  private speaks = false
  /** Turns that still have to be written down, in their order. */
  private turnsToWrite: Array<{ sound: Promise<Sound>; was: Reading | null; early: Promise<string> | null }> = []
  /** Written down in the pause already, so the answer begins sooner. Thrown away when the person speaks on. After opensky, app/speech.js. */
  private early: Promise<string> | null = null
  private tries = 0
  private took = 0
  private working = false
  /** Written down already, but the person went on speaking: it goes out together with the rest. */
  private held = ''
  /** To be read aloud as soon as nobody speaks. */
  private next: Next[] = []
  /** The question that was read aloud and waits for a spoken answer. */
  private open: Asked | null = null
  constructor(private readonly p: TalkPorts<Sound>, limits?: TurnLimits) { this.turns = new Turns(limits) }

  get now(): TalkState { return this.state }
  private to(s: TalkState): void { if (this.state !== s) { this.state = s; this.p.show.state(s) } }
  begin(): void { if (this.state === 'off') { this.turns.reset(); this.to('listening') } }
  end(): void {
    this.runs++; this.session++
    this.reading = this.open = this.cut = null
    this.turnsToWrite = []; this.next = []
    this.held = ''
    this.speaks = this.working = false
    this.early = null
    this.p.voice.stop(); this.p.record.drop(); this.turns.reset(); this.to('off')
  }

  /** One small piece of the microphone, about 20 to 60 ms: only how loud it is. It listens on while words are being written down or sent. */
  frame(level: number, ms: number): void {
    if (this.state === 'off') return
    const t = this.turns.frame(level, ms, this.state === 'speaking')
    if (t === 'began') {
      this.speaks = true
      this.early = null
      this.tries = 0
      this.p.record.begin()
      // Silent at once. Whether it was really the person is known when the words are there.
      if (this.reading) this.p.voice.pause()
      this.to('hearing')
    } else if (t === 'noise') {
      // Only the room: nothing was said, so nothing is written down.
      this.speaks = false
      this.early = null
      this.p.record.drop()
      this.goOn()
      if (!this.working) this.readNext()
    } else if (t !== null) {
      this.speaks = false
      const sound = this.p.record.end()
      // It may fail while an earlier turn is still being written. Then it is told in its turn.
      sound.catch(() => {})
      this.turnsToWrite.push({ sound, was: this.reading, early: t === 'ended' ? this.early : null })
      this.early = null
      this.to('writing')
      void this.work()
    } else if (!this.turns.perhapsOver) this.early = null
    else if (this.early === null && this.p.record.soFar && !this.working && this.tries < MOST_EARLY && this.took <= SLOW_MS) {
      this.tries++
      const early = this.p.record.soFar().then((s) => this.written(s))
      // Not yet anybody's fault: then the whole turn is written down as usual.
      early.catch(() => {})
      this.early = early
    }
  }
  private async written(sound: Sound): Promise<string> {
    const since = this.p.now()
    const text = (await this.p.hear(sound)).trim()
    this.took = this.p.now() - since
    return text
  }

  private async work(): Promise<void> {
    if (this.working) return
    this.working = true
    const mine = this.session
    for (let t = this.turnsToWrite.shift(); t; t = this.turnsToWrite.shift()) {
      const text = (await t.early?.catch(() => '')) || (await t.sound.then((s) => this.written(s)).catch(() => null))
      if (mine !== this.session) return
      if (text === null) this.p.show.problem(NOT_HEARD)
      const words = text === null ? '' : this.meant(text, t.was)
      if (words !== '') this.held = this.held === '' ? words : `${this.held} ${words}`
      if (this.held === '') { this.goOn(); continue }
      // The person speaks on: what comes now belongs to it.
      if ((this.speaks || this.turnsToWrite.length > 0) && this.held.length < MOST_HELD) continue
      const all = this.held
      this.held = ''
      await this.send(all)
      if (mine !== this.session) return
    }
    this.working = false
    this.readNext()
  }

  /** The words that go to the coworker. None for a cough, a door, its own voice from the loudspeaker, and a "stop" while it reads. */
  private meant(text: string, was: Reading | null): string {
    if (text === '' || (was && isEcho(text, this.lately()))) return ''
    if (!was) { if (this.reading) this.silence(); return text }
    // "No" to a question that was read to its end is an answer. Before that, and to anything else, it only means "be quiet".
    const answers = this.open !== null && was.core > 0 && was.done >= was.core && isNo(text)
    this.silence()
    return isStop(text) && !answers ? '' : text
  }

  private async send(text: string): Promise<void> {
    // Answered on the screen in the meantime: then the words are an ordinary message.
    if (this.open && this.p.question()?.id !== this.open.card.id) this.open = null
    const q = this.open
    if (q && isWait(text)) return this.rest('listening')
    if (!q && this.p.cardWaits() && isYes(text)) {
      // A spoken yes allows nothing: the voice could be anybody's, or a recording.
      this.p.show.card()
      return void this.readAloud('I have put it on your screen. Please press there.', 0)
    }
    this.rest('thinking')
    try {
      if (q) {
        const given = [...q.given, choiceSaid(text, q.card.asks[q.given.length]!.choices)]
        if (given.length < q.card.asks.length) return this.ask({ card: q.card, given })
        this.open = null
        await this.p.answer(q.card.id, given)
      } else {
        const heard = this.cut ?? (this.next.some((n) => n.kind === 'answer') ? 0 : null)
        this.cut = null
        // An answer that came while they spoke is on the screen, and they are not talked over.
        this.next = this.next.filter((n) => n.kind !== 'answer')
        await this.p.say(text, heard)
      }
    } catch {
      if (this.state === 'off') return
      this.open = q
      this.p.show.problem(`This was not sent: "${text}". Please say it again, or write it.`)
      this.rest('listening')
    }
  }
  /** Not while the person speaks on: then it stays "hears you". */
  private rest(s: 'listening' | 'thinking'): void { if (!this.speaks) this.to(s) }
  private goOn(): void {
    if (this.speaks) return
    if (this.reading) { this.p.voice.goOn(); this.to('speaking') } else this.to(this.turnsToWrite.length > 0 ? 'writing' : 'listening')
  }
  /** Stops for good, and keeps how far the person has heard it. */
  private silence(): void {
    const r = this.reading
    this.runs++
    this.reading = null
    this.p.voice.stop()
    if (r && r.whole > 0 && r.heard < r.whole) this.cut = r.heard
  }

  /** The coworker's answer. A new one takes the place of an old one that is still being read. */
  answer(text: string): void {
    if (this.reading && this.reading.whole > 0 && !this.speaks && !this.working) this.silence()
    this.later({ kind: 'answer', text })
  }
  /** A question of the coworker: read with its choices, and the next words answer it. */
  question(card: OpenQuestion): void { this.later({ kind: 'ask', card }) }
  /** Something of Forge itself, such as that a card waits. */
  tell(text: string): void { this.later({ kind: 'tell', text }) }
  private later(n: Next): void {
    if (this.state === 'off') return
    this.next = [...this.next.filter((x) => n.kind !== 'answer' || x.kind !== 'answer'), n]
    this.readNext()
  }
  private readNext(): void {
    if (this.state === 'off' || this.reading || this.speaks || this.working) return
    const n = this.next.shift()
    if (!n) return
    if (n.kind === 'ask') return this.p.question()?.id === n.card.id ? this.ask({ card: n.card, given: [] }) : this.readNext()
    if (n.kind === 'answer') this.cut = null
    void this.readAloud(n.text, n.kind === 'answer' ? n.text.length : 0)
  }
  private ask(a: Asked): void {
    this.open = a
    const { question, choices } = a.card.asks[a.given.length]!
    const hindi = /\p{Script=Devanagari}/u.test(question)
    const said = /[.!?।]\s*$/.test(question) ? question : `${question}.`
    void this.readAloud(choices.length === 0 ? said : `${said} ${hindi ? 'आप कह सकते हैं' : 'You can say'}: ${choices.join(', ')}.`, 0, aloudParts(said, hindi).length)
  }

  private async readAloud(text: string, whole: number, core = 0): Promise<void> {
    const run = ++this.runs
    const r: Reading = { parts: aloudParts(text), heard: 0, whole, core, done: 0 }
    this.reading = r
    this.to('speaking')
    for (const part of r.parts) {
      this.spoken.push({ at: this.p.now(), text: part.say })
      try {
        // Where in the written answer: only as far as it was spoken, never the whole sentence before its end.
        await this.p.voice.speak(part.say, (n) => { if (this.runs === run) r.heard = Math.max(r.heard, part.from + Math.floor(((part.to - part.from) * Math.min(n, part.say.length)) / part.say.length)) })
      } catch {
        if (this.runs !== run) return
        // What was not spoken was not heard, and the coworker must know that.
        if (whole > 0) this.cut = r.heard
        this.p.show.problem(NO_VOICE)
        break
      }
      if (this.runs !== run) return
      r.heard = Math.max(r.heard, part.to)
      r.done++
      this.spoken[this.spoken.length - 1] = { at: this.p.now(), text: part.say }
    }
    this.reading = null
    if (this.state === 'speaking') { this.turns.reset(); this.to('listening') }
    this.readNext()
  }
  private lately(): string {
    const since = this.p.now() - ECHO_MS
    this.spoken = this.spoken.filter((s, i, all) => s.at >= since || i === all.length - 1).slice(-20)
    return this.spoken.map((s) => s.text).join(' ')
  }
}
