/**
 * Whose turn it is in a spoken talk (H-12), from the loudness of the microphone alone. No sound is kept here and nothing
 * leaves the page. It learns how loud the room is, so a fan or traffic is not taken for a voice.
 */
export type Turn = 'began' | 'ended' | 'too-long' | null
export interface TurnLimits {
  /** So much voice, within a little more time, and it is a voice: short enough to stop reading aloud at once. */
  beginMs: number
  /** So much quiet ends a turn. After only a few words people often think for a moment, so then it takes longer. */
  endMs: number; endShortMs: number; shortMs: number
  longestMs: number
}
export const LIMITS: TurnLimits = { beginMs: 160, endMs: 800, endShortMs: 1300, shortMs: 1500, longestMs: 120_000 }
const LEAST = 0.012
const OVER = 3
/** While the coworker speaks, its own voice comes back a little: only something clearly louder is the person. */
const OVER_ITSELF = 2

export class Turns {
  private floor = 0.005
  private recent: Array<{ ms: number; voice: boolean }> = []
  private speaking = false
  private quiet = 0
  private all = 0
  private voiced = 0
  constructor(private readonly o: TurnLimits = LIMITS) {}

  /** `level`: how loud this frame is, 0 to 1. `aloud`: the coworker is being read aloud right now. */
  frame(level: number, ms: number, aloud = false): Turn {
    const voice = level > Math.max(LEAST, this.floor * OVER) * (aloud ? OVER_ITSELF : 1)
    // The room: down at once, up slowly, and never from a voice.
    if (level < this.floor) this.floor = level
    else if (!voice) this.floor += (level - this.floor) * Math.min(1, ms / 1500)
    else if (!this.speaking) this.floor += (level - this.floor) * Math.min(1, ms / 30_000)
    if (!this.speaking) {
      this.recent.push({ ms, voice })
      while (this.recent.reduce((n, r) => n + r.ms, 0) - this.recent[0]!.ms >= this.o.beginMs * 1.6) this.recent.shift()
      if (this.recent.reduce((n, r) => n + (r.voice ? r.ms : 0), 0) < this.o.beginMs) return null
      this.speaking = true
      this.quiet = 0
      this.voiced = this.all = this.o.beginMs
      this.recent = []
      return 'began'
    }
    this.all += ms
    if (voice) { this.voiced += ms; this.quiet = 0 } else this.quiet += ms
    if (this.quiet >= (this.voiced < this.o.shortMs ? this.o.endShortMs : this.o.endMs)) { this.reset(); return 'ended' }
    if (this.all >= this.o.longestMs) { this.reset(); return 'too-long' }
    return null
  }
  /** Someone else ended the turn, such as a press on the button. */
  reset(): void { this.speaking = false; this.quiet = this.all = this.voiced = 0; this.recent = [] }
}
