/**
 * The add-on's ear. It listens only while the person shows something and only when they ticked "I also say why". A pause ends
 * a phrase; each phrase goes to the add-on with the time it began. The sound itself is kept nowhere.
 */
const LOUD = 0.012
const PAUSE_MS = 900
const LONGEST_MS = 30_000
/** While it is quiet the recording starts afresh this often, so a phrase begins with its first word and little silence. */
const FRESH_MS = 2_000
const SHORTEST_MS = 300

const text64 = async (blob) => { const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result)); f.readAsDataURL(blob) }); return url.slice(url.indexOf(',') + 1) }

async function listen() {
  const sound = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  const place = new AudioContext()
  const ear = place.createAnalyser()
  ear.fftSize = 2048
  place.createMediaStreamSource(sound).connect(ear)
  const wave = new Float32Array(ear.fftSize)
  const sent = new Set()
  let rec = null, started = 0, began = 0, loudAt = 0

  const start = () => {
    const parts = []
    const r = new MediaRecorder(sound, { audioBitsPerSecond: 32_000 })
    r.ondataavailable = (e) => { if (e.data.size > 0) parts.push(e.data) }
    r.phrase = null
    r.onstop = () => {
      if (r.phrase === null) return
      const job = text64(new Blob(parts, { type: r.mimeType })).then((sound64) => chrome.runtime.sendMessage({ said: { began: r.phrase, sound: sound64 } })).catch(() => {})
      sent.add(job)
      void job.finally(() => sent.delete(job))
    }
    r.start()
    rec = r; started = Date.now(); began = 0
  }
  const cut = () => { if (began > 0 && loudAt - began >= SHORTEST_MS) rec.phrase = began; rec.stop(); start() }
  const look = () => {
    ear.getFloatTimeDomainData(wave)
    let sum = 0
    for (const x of wave) sum += x * x
    const now = Date.now()
    if (Math.sqrt(sum / wave.length) > LOUD) { loudAt = now; if (began === 0) began = now }
    if (began === 0 ? now - started > FRESH_MS : now - loudAt > PAUSE_MS || now - started > LONGEST_MS) cut()
  }
  start()
  const clock = setInterval(look, 50)
  chrome.runtime.onMessage.addListener((m, from, reply) => {
    if (from.id !== chrome.runtime.id || m.voice !== 'stop') return
    clearInterval(clock)
    if (began > 0) rec.phrase = began
    rec.onstop = ((last) => () => { last(); void Promise.all(sent).then(() => reply(true)) })(rec.onstop)
    rec.stop()
    for (const t of sound.getTracks()) t.stop()
    return true
  })
}

if (location.hash === '#ask') {
  document.getElementById('ask').hidden = false
  document.getElementById('allow').addEventListener('click', async () => {
    const said = document.getElementById('said')
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true })
      for (const t of s.getTracks()) t.stop()
      said.textContent = 'Thank you. Go back to your page and press "Show how on this tab" again.'
    } catch { said.textContent = 'The microphone was not allowed. You can still show it without speaking.' }
  })
} else void listen().catch(() => chrome.runtime.sendMessage({ noVoice: true }).catch(() => {}))
