import { LiveTalk, type TalkPorts } from '@/lib/coworkers/live-talk'

import { ApiError, sendVoice } from './api'
import { voiceFor } from './ReadAloud'

const FRAME_MS = 40
/** Without a voice the recorder begins anew now and then, so that no long silence is sent. */
const FRESH_MS = 8000

export type Ends = () => void
type Rest = Pick<TalkPorts<Blob>, 'say' | 'answer' | 'cardWaits' | 'question' | 'show'>

/** One recorder that always runs: a turn holds the moment before the first word too. */
function recorder(stream: MediaStream): TalkPorts<Blob>['record'] & { fresh: () => void; close: () => void } {
  let r: MediaRecorder
  let parts: Blob[] = []
  let since = 0
  let turn = false
  const start = () => { parts = []; const mine = parts; r = new MediaRecorder(stream); r.ondataavailable = (e) => { if (e.data.size > 0) mine.push(e.data) }; r.start(); since = performance.now() }
  const stop = (): Promise<Blob> => new Promise((ok) => { const [old, mine] = [r, parts]; if (old.state === 'inactive') return ok(new Blob(mine)); old.onstop = () => ok(new Blob(mine)); old.stop() })
  start()
  return {
    begin: () => { turn = true },
    end: async () => { turn = false; const sound = stop(); start(); return sound },
    drop: () => { turn = false },
    soFar: () => new Promise((ok, no) => {
      const mine = parts
      if (r.state !== 'recording') return no(new Error('not-recording'))
      // Behind the one that keeps the part, so it is among them by then.
      r.addEventListener('dataavailable', () => ok(new Blob(mine)), { once: true })
      r.requestData()
    }),
    fresh: () => { if (!turn && performance.now() - since > FRESH_MS) { void stop(); start() } },
    close: () => { void stop() },
  }
}

/** Only a voice inside this computer; where there is none for the language, the answer is only shown. */
const voice: TalkPorts<Blob>['voice'] = {
  speak: (text, at) => new Promise((ok, no) => {
    const v = 'speechSynthesis' in window ? voiceFor(text) : null
    // Not spoken is not heard: the talk says so, and the coworker is told that nothing was heard.
    if (!v) return no(new Error('no-voice'))
    const u = new SpeechSynthesisUtterance(text)
    u.voice = v
    u.lang = v.lang
    u.onboundary = (e) => at(e.charIndex)
    u.onend = () => ok()
    // A stop comes as an error too, and is none.
    u.onerror = (e) => (e.error === 'canceled' || e.error === 'interrupted' ? ok() : no(new Error(e.error)))
    speechSynthesis.speak(u)
  }),
  pause: () => window.speechSynthesis?.pause(), goOn: () => window.speechSynthesis?.resume(),
  // A paused voice that is only cancelled stays paused for the next sentence.
  stop: () => { window.speechSynthesis?.cancel(); window.speechSynthesis?.resume() },
}

const hear = async (sound: Blob): Promise<string> => {
  try { return await sendVoice(sound) } catch (e) { if (e instanceof ApiError && e.why === 'no-words') return ''; throw e }
}

/**
 * Tells how loud it is, many times a second, also while another tab is in front: the browser's sound part measures it. An
 * old browser without that part gets a timer of the page, which only keeps up while the page is seen.
 */
export async function listen(sound: AudioContext, from: AudioNode, tell: (level: number, ms: number) => void): Promise<Ends> {
  try {
    await sound.audioWorklet.addModule('/coworkers-ear.js')
    const ear = new AudioWorkletNode(sound, 'coworkers-ear', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
    ear.port.onmessage = (e: MessageEvent<{ level: number; ms: number }>) => tell(e.data.level, e.data.ms)
    from.connect(ear)
    return () => { ear.port.onmessage = null; from.disconnect(ear) }
  } catch { /* below */ }
  const ear = sound.createAnalyser()
  ear.fftSize = 1024
  from.connect(ear)
  const wave = new Float32Array(ear.fftSize)
  let last = performance.now()
  const timer = setInterval(() => {
    ear.getFloatTimeDomainData(wave)
    const now = performance.now()
    tell(Math.sqrt(wave.reduce((s, x) => s + x * x, 0) / wave.length), now - last)
    last = now
  }, FRAME_MS)
  return () => clearInterval(timer)
}

/** Opens the microphone and begins to listen. Fails when the microphone is not allowed. */
export async function beginTalk(rest: Rest): Promise<{ talk: LiveTalk<Blob>; end: Ends }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } })
  const sound = new AudioContext()
  const record = recorder(stream)
  const talk = new LiveTalk<Blob>({ ...rest, record, hear, voice, now: () => performance.now() })
  const quiet = await listen(sound, sound.createMediaStreamSource(stream), (level, ms) => { talk.frame(level, ms); record.fresh() })
  talk.begin()
  return { talk, end: () => { quiet(); talk.end(); record.close(); stream.getTracks().forEach((t) => t.stop()); void sound.close() } }
}
