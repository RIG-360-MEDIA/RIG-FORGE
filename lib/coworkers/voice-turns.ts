/**
 * Whose turn it is in a spoken talk (H-12), from the loudness of the microphone alone. No sound is kept here and nothing
 * leaves the page. How it learns the room, also while somebody speaks, and tells a door from a word in the middle of a pause
 * is taken over from opensky (app/speech.js, saadkamal/opensky 6fb9c87); there it reads the sound itself, here only how loud it is.
 */
/** `noise`: what began was only the room getting louder, such as a fan. Nobody spoke. */
export type Turn = 'began' | 'ended' | 'too-long' | 'noise' | null
export interface TurnLimits {
  /** So much voice, within a little more time, and it is a voice: short enough to stop reading aloud at once. */
  beginMs: number
  /** So much quiet ends a turn. After only a few words people often think for a moment, so then it takes longer. */
  endMs: number; endShortMs: number; shortMs: number
  longestMs: number
}
export const LIMITS: TurnLimits = { beginMs: 160, endMs: 800, endShortMs: 1300, shortMs: 1500, longestMs: 120_000 }
const LEAST = 0.012
/** While the coworker speaks, its own voice comes back a little: only something clearly louder is the person. */
const OVER_ITSELF = 2
const ROOM_MS = 3_000
/** Speech always has gaps, so the quietest twentieth of the last seconds is the room itself. */
const QUIETEST = 0.05
const OVER = 3
/** As loud as clear speech. Never more is asked for, or nobody could make a spoken "stop" heard … */
const CLEAR = 0.125
/** … but a room that is that loud itself needs a little more than itself, or no turn would end. */
const OVER_LOUD_ROOM = 1.7
/** In the middle of a pause, less than this is a door or a key and not the next word. */
const WORD_MS = 80
const FIRM_PAUSE_MS = 260
/** So much quiet, and the turn is perhaps over: early enough to begin writing it down. */
const PERHAPS_MS = 400

class Room {
  private last: Array<{ level: number; ms: number }> = []
  private all = 0
  floor = 0
  limit = LEAST
  hears(level: number, ms: number): void {
    this.last.push({ level, ms })
    this.all += ms
    if (this.all < ROOM_MS) return
    while (this.all - this.last[0]!.ms >= ROOM_MS) this.all -= this.last.shift()!.ms
    let below = 0
    for (const x of [...this.last].sort((a, b) => a.level - b.level)) { this.floor = x.level; below += x.ms; if (below >= this.all * QUIETEST) break }
    this.limit = Math.max(LEAST, Math.min(this.floor * OVER, Math.max(CLEAR, this.floor * OVER_LOUD_ROOM)))
  }
}

export class Turns {
  private readonly room = new Room()
  private recent: Array<{ level: number; ms: number; voice: boolean }> = []
  /** Everything of this turn, only how loud: when the room turns out to be louder it is looked at once more. */
  private heard: Array<{ level: number; ms: number }> = []
  private limit = LEAST
  private speaking = false
  private quiet = 0
  private loud = 0
  private all = 0
  private voiced = 0
  constructor(private readonly o: TurnLimits = LIMITS) {}

  /** It may be over. What was said until now can be written down already; it counts only if nothing more comes. */
  get perhapsOver(): boolean { return this.speaking && this.quiet >= PERHAPS_MS }

  /** `level`: how loud this frame is, 0 to 1. `aloud`: the coworker is being read aloud right now. */
  frame(level: number, ms: number, aloud = false): Turn {
    this.room.hears(level, ms)
    const voice = level > this.room.limit * (aloud ? OVER_ITSELF : 1)
    if (!this.speaking) {
      this.recent.push({ level, ms, voice })
      while (this.recent.reduce((n, r) => n + r.ms, 0) - this.recent[0]!.ms >= this.o.beginMs * 1.6) this.recent.shift()
      if (this.recent.reduce((n, r) => n + (r.voice ? r.ms : 0), 0) < this.o.beginMs) return null
      this.speaking = true
      this.quiet = this.loud = 0
      this.voiced = this.all = this.o.beginMs
      this.heard = this.recent.map((r) => ({ level: r.level, ms: r.ms }))
      this.limit = this.room.limit
      this.recent = []
      return 'began'
    }
    this.all += ms
    this.heard.push({ level, ms })
    if (this.room.limit > Math.SQRT2 * this.limit && !this.stoodOut()) { this.reset(); return 'noise' }
    this.loud = voice ? this.loud + ms : 0
    const needs = this.voiced < this.o.shortMs ? this.o.endShortMs : this.o.endMs
    // A short knock in a pause does not make it longer. Near its end nobody can tell yet, so there it does.
    if (voice && (this.quiet < FIRM_PAUSE_MS || this.loud >= WORD_MS || this.quiet >= needs - WORD_MS)) { this.voiced += ms; this.quiet = 0 } else this.quiet += ms
    if (this.quiet >= needs) { this.reset(); return 'ended' }
    if (this.all >= this.o.longestMs) { this.reset(); return 'too-long' }
    return null
  }

  /** The room is louder than when this turn began. Did anything stand out from it at all? Twice the room is enough, so a soft word stays. */
  private stoodOut(): boolean {
    this.limit = this.room.limit
    const clear = this.heard.map((h) => h.level > this.room.floor * 2)
    // As long as a word, or it was only the fan being uneven.
    let run = 0
    if (!this.heard.some((h, i) => (run = clear[i] ? run + h.ms : 0) >= WORD_MS)) return false
    this.voiced = this.heard.reduce((n, h, i) => n + (clear[i] ? h.ms : 0), 0)
    return true
  }

  /** Someone else ended the turn, such as a press on the button. */
  reset(): void { this.speaking = false; this.quiet = this.loud = this.all = this.voiced = 0; this.recent = []; this.heard = [] }
}
