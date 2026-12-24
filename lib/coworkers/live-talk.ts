/**
 * A spoken talk with a coworker (H-12, H-13): it listens, waits for the end of a sentence, sends the words, reads the
 * answer aloud, and is silent the moment the person speaks. The page gives it the microphone, the voice and the way to the
 * server; everything that has to be decided stands here, so it can be tested without a browser.
 */
import { aloudParts, isEcho, isStop, isYes, type Aloud } from './voice-words'
import { Turns, type TurnLimits } from './voice-turns'

export type TalkState = 'off' | 'listening' | 'hearing' | 'writing' | 'thinking' | 'speaking'
export interface TalkPorts<Sound> {
  /** The recorder keeps the last half second all the time, so the first word is whole. `end` gives the sound since `begin`. */
  record: { begin: () => void; end: () => Promise<Sound>; drop: () => void }
  /** Sound to words, on our own machine. */
  hear: (sound: Sound) => Promise<string>
  /** Sends the words. `heard`: how many letters of the last answer the person has really heard, null when it was all. */
  say: (text: string, heard: number | null) => Promise<void>
  /** Reads one piece aloud. Ends when it was spoken, or at once after `stop`. `at` tells how many letters of it were spoken, where the voice can say that. */
  voice: { speak: (text: string, at: (letters: number) => void) => Promise<void>; pause: () => void; goOn: () => void; stop: () => void }
  /** Does a card wait for a yes? */
  cardWaits: () => boolean
  show: { state: (s: TalkState) => void; /** The card comes to the front. */ card: () => void; problem: (why: string) => void }
  now: () => number
}
const ECHO_MS = 6000

export class LiveTalk<Sound> {
  private state: TalkState = 'off'
  private readonly turns: Turns
  private reading: { parts: Aloud[]; heard: number; whole: number; run: number } | null = null
  /** What was read aloud, and when. */
  private spoken: Array<{ at: number; text: string }> = []
  private runs = 0
  private cut: number | null = null
  private busy = false
  constructor(private readonly p: TalkPorts<Sound>, limits?: TurnLimits) { this.turns = new Turns(limits) }

  get now(): TalkState { return this.state }
  private to(s: TalkState): void { if (this.state !== s) { this.state = s; this.p.show.state(s) } }
  begin(): void { if (this.state === 'off') { this.turns.reset(); this.to('listening') } }
  end(): void { this.runs++; this.reading = null; this.cut = null; this.p.voice.stop(); this.p.record.drop(); this.turns.reset(); this.to('off') }

  /** One small piece of the microphone, about 20 to 60 ms: only how loud it is. */
  frame(level: number, ms: number): void {
    if (this.state === 'off' || this.busy) return
    const t = this.turns.frame(level, ms, this.state === 'speaking')
    if (t === 'began') {
      this.p.record.begin()
      // Silent at once. Whether it was really the person is known when the words are there.
      if (this.reading) this.p.voice.pause()
      this.to('hearing')
    } else if (t !== null) void this.turnEnded()
  }

  private async turnEnded(): Promise<void> {
    this.busy = true
    const was = this.reading
    try {
      this.to('writing')
      const text = (await this.p.hear(await this.p.record.end())).trim()
      if ((this.state as TalkState) === 'off') return
      await this.heard(text, was)
    } catch {
      if ((this.state as TalkState) === 'off') return
      this.p.show.problem('That was not heard. Please say it again, or write it.')
      this.goOn(was)
    } finally { this.busy = false }
  }

  private async heard(text: string, was: LiveTalk<Sound>['reading']): Promise<void> {
    // A cough, a door, or its own voice from the loudspeaker: it reads on where it was.
    if (text === '' || (was && isEcho(text, this.lately()))) return this.goOn(was)
    if (was) this.silence()
    if (isStop(text)) return this.to('listening')
    if (this.p.cardWaits() && isYes(text)) {
      // A spoken yes allows nothing: the voice could be anybody's, or a recording.
      this.p.show.card()
      return void this.readAloud('I have put it on your screen. Please press there.', 0)
    }
    this.to('thinking')
    const heard = this.cut
    this.cut = null
    await this.p.say(text, heard)
  }
  private goOn(was: LiveTalk<Sound>['reading']): void {
    if (was && this.reading === was) { this.p.voice.goOn(); this.to('speaking') } else this.to('listening')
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
    if (this.state === 'off') return
    this.cut = null
    // The person is speaking just now: the answer is on the screen, and they are not talked over.
    if (this.state === 'hearing' || this.state === 'writing') { this.cut = 0; return }
    if (this.reading) this.silence()
    this.cut = null
    void this.readAloud(text, text.length)
  }
  private async readAloud(text: string, whole: number): Promise<void> {
    const run = ++this.runs
    const r = { parts: aloudParts(text), heard: 0, whole, run }
    this.reading = r
    this.to('speaking')
    for (const part of r.parts) {
      const at = this.p.now()
      this.spoken.push({ at, text: part.say })
      try {
        // Where in the written answer: only as far as it was spoken, never the whole sentence before its end.
        await this.p.voice.speak(part.say, (n) => { if (this.runs === run) r.heard = Math.max(r.heard, part.from + Math.floor(((part.to - part.from) * Math.min(n, part.say.length)) / part.say.length)) })
      } catch { this.p.show.problem('Reading aloud does not work here. The answer is on your screen.'); break }
      if (this.runs !== run) return
      r.heard = Math.max(r.heard, part.to)
      this.spoken[this.spoken.length - 1] = { at: this.p.now(), text: part.say }
    }
    if (this.runs !== run) return
    this.reading = null
    if (this.state === 'speaking') { this.turns.reset(); this.to('listening') }
  }
  private lately(): string {
    const since = this.p.now() - ECHO_MS
    this.spoken = this.spoken.filter((s, i, all) => s.at >= since || i === all.length - 1).slice(-20)
    return this.spoken.map((s) => s.text).join(' ')
  }
}
