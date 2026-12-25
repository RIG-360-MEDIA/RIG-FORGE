// Runs inside the page before anything else. It learns which line of our code each element on the screen came from, and says
// what was pressed, filled or dropped. The development app tells it through React, the built one through what mark-places.cjs
// wrote. Plain text, because the browser gets it as it is.
/** Name of the function the page calls. */
export const TELL = 'walkSaw'

/** A built app would not start with this in it. */
const FROM_REACT = `
  const hook = (x) => {
    const d = x && Object.getOwnPropertyDescriptor(x, 'jsxDEV')
    if (!d || !d.writable || typeof x.jsxDEV !== 'function' || x.jsxDEV.walked) return
    const real = x.jsxDEV
    const mine = (type, props, key, still, source, self) => {
      const el = real(type, props, key, still, source, self)
      if (typeof type === 'string' && source && el && el.props) from.set(el.props, source.fileName + ':' + source.lineNumber + ':' + source.columnNumber)
      return el
    }
    mine.walked = true
    x.jsxDEV = mine
  }
  const list = (self.webpackChunk_N_E = self.webpackChunk_N_E || [])
  list.push([[Symbol('walk')], {}, (r) => {
    r.i.push((o) => { const real = o.factory; o.factory = function (m, e, q) { real.call(this, m, e, q); try { hook(m.exports) } catch { /* not a module that can be changed */ } } })
  }])
`
export const watch = (built: boolean): string => `(() => {
  const from = new WeakMap()
${built ? '' : FROM_REACT}  const placeOf = (n) => { const k = Object.keys(n).find((x) => x.startsWith('__reactProps$')); const at = n.getAttribute('data-walk-at') || (k && from.get(n[k])); return at ? { at: String(at).replace(/^.*[\\\\/]/, ''), tag: n.tagName.toLowerCase() } : null }
  const nameOf = (n) => (n.getAttribute('aria-label') || n.innerText || n.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 90)
  const CONTROLS = 'button,a,input,select,textarea,summary'
  window.walkShown = () => [...document.querySelectorAll(CONTROLS)].flatMap((n) => { const p = placeOf(n); return p ? [{ ...p, name: nameOf(n) }] : [] })
  for (const event of ['click', 'input', 'change', 'submit', 'drop', 'paste', 'keydown', 'pointerdown', 'cancel']) {
    window.addEventListener(event, (e) => {
      if (event === 'keydown' && e.key !== 'Enter') return
      const way = e.composedPath().filter((n) => n instanceof Element)
      const places = way.map(placeOf).filter(Boolean)
      if (places.length === 0) return
      const first = way.find((n) => placeOf(n) && n.matches(CONTROLS))
      window.${TELL} && window.${TELL}(JSON.stringify({ event, places, name: first ? nameOf(first) : '' }))
    }, true)
  }
})()`

/** Things a test browser does not have: a screen to share, voices, notes on the desktop. Each keeps what it was asked. */
export const PRETEND = `(() => {
  window.shared = []
  if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas'); c.width = 1600; c.height = 900
    c.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px'; document.body.append(c)
    const g = c.getContext('2d')
    const draw = () => { g.fillStyle = '#c00'; g.fillRect(0, 0, 800, 900); g.fillStyle = '#080'; g.fillRect(800, 0, 800, 900) }
    draw(); setInterval(draw, 50)
    const s = c.captureStream(20); window.shared.push(s); return s
  }
  window.spoken = []
  if ('speechSynthesis' in window) {
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
    speechSynthesis.getVoices = () => [{ name: 'Own voice', lang: 'en-IN', localService: true }]
    speechSynthesis.speak = (u) => { window.spoken.push(u.text) }
    speechSynthesis.cancel = () => { window.spoken.push(null) }
  }
  window.notes = []
  window.away = false
  document.hasFocus = () => !window.away
  window.Notification = class { constructor(title, o) { window.notes.push(title + ' | ' + ((o && o.body) || '')) } close() {} static get permission() { return window.noteAnswer || 'default' } static async requestPermission() { window.noteAnswer = window.noteRefused ? 'denied' : 'granted'; return window.noteAnswer } }
})()`
