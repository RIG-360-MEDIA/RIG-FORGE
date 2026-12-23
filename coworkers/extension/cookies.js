/**
 * Cookie boxes. "Reject" is pressed by this code, never "accept". When a box has no plain way to say no, it is only hidden
 * from view: the site is told nothing. Runs inside the page, so it may use nothing from outside itself.
 */

/** Never pressed for the coworker, whoever asks: a yes to being followed is the person's own. */
export const ACCEPTS_COOKIES = /\b(?:accept|allow|agree(?: to)?|enable)\b[^.]{0,40}\bcookies?\b|\bcookies?\b[^.]{0,30}\b(?:accept|allow|agree)\b|(?:कुकी|कुकीज़?)[^.]{0,30}(?:स्वीकार|अनुमति)/iu

export function closeCookieBox(isMain) {
  const ABOUT = /\bcookies?\b|\bgdpr\b|\bconsent\b|tracking technolog|कुकी/iu
  const REJECT = /^(?:no[, ]+)?(?:reject|decline|refuse|deny|disagree|do not (?:accept|allow|consent)|don.t (?:accept|allow)|opt out)(?:[ -]*(?:all|optional|additional|non-?essential|unnecessary|other|cookies|tracking|and close|&|and))*$|^(?:use |allow |accept |keep )?(?:only )?(?:strictly )?(?:necessary|essential|required)(?: cookies)?(?: only)?$|^(?:continue|proceed) without (?:accepting|agreeing|consent)$|^no,? thanks?(?: you)?$|^(?:सभी )?(?:अस्वीकार|अस्वीकृत)(?: करें)?$|^(?:केवल|सिर्फ़?) (?:आवश्यक|ज़रूरी)(?: कुकीज़?)?$/iu
  const words = (e) => (e.innerText ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()
  const label = (e) => (e.getAttribute('aria-label') || e.value || words(e)).replace(/\s+/g, ' ').trim()
  const roots = [document]
  for (let i = 0; i < roots.length && roots.length < 50; i++) for (const e of roots[i].querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot)
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }
  // Over the page, not part of it: a page that only writes about cookies stays as it is.
  const over = (e) => { const s = getComputedStyle(e); return s.position === 'fixed' || s.position === 'sticky' || (s.position === 'absolute' && Number(s.zIndex) > 0) || e.matches('dialog[open],[role=dialog],[aria-modal=true]') }
  const boxes = []
  for (const root of roots) {
    for (const e of root.querySelectorAll('div,section,aside,dialog,form,footer,header,[role=dialog]')) {
      if (boxes.some((b) => b.contains(e)) || !over(e) || !seen(e)) continue
      const t = words(e)
      // Something to fill in, or the page itself: not a cookie box.
      if (t.length < 10 || t.length > 6000 || !ABOUT.test(t) || e.querySelector('main,article,input[type=text],input[type=password],input[type=email],input:not([type]),textarea,select')) continue
      if (e.querySelector('button,a,[role=button],input[type=button],input[type=submit]')) boxes.push(e)
    }
  }
  if (!isMain && boxes.length === 0 && document.body && words(document.body).length < 4000 && ABOUT.test(words(document.body)) && document.body.querySelector('button') && !document.querySelector('input[type=text],input[type=password],textarea')) boxes.push(document.body)
  const out = []
  for (const box of boxes) {
    const buttons = [...box.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]')].filter(seen)
    // One that would leave the page or send a form is not pressed: hiding does as well.
    const quiet = (b) => { const a = b.closest('a[href]'); const sends = (b.type === 'submit' || (b.tagName === 'BUTTON' && b.type !== 'button')) && b.form; return !sends && (!a || /^#|^javascript:/i.test(a.getAttribute('href'))) }
    const no = buttons.find((b) => REJECT.test(label(b)) && quiet(b))
    if (no) no.click()
    out.push({ box, pressed: no ? label(no).slice(0, 60) : null })
  }
  if (out.length === 0) return null
  // Pressing takes a moment; what is still there after it is hidden.
  return new Promise((done) => setTimeout(() => {
    let hidden = 0
    for (const { box } of out) if (box.isConnected && seen(box)) { box.style.setProperty('display', 'none', 'important'); hidden++ }
    // The grey sheet behind it, and a page that was kept from moving.
    for (const e of document.querySelectorAll('div')) { const s = getComputedStyle(e); if (s.position === 'fixed' && words(e) === '' && !e.querySelector('img,iframe,button,a,input') && e.offsetWidth >= innerWidth && e.offsetHeight >= innerHeight) e.style.setProperty('display', 'none', 'important') }
    for (const e of [document.documentElement, document.body]) if (e && getComputedStyle(e).overflow === 'hidden') e.style.setProperty('overflow', 'auto', 'important')
    done({ pressed: out.map((o) => o.pressed).filter(Boolean), hidden })
  }, out.some((o) => o.pressed) ? 400 : 0))
}

/** The window of another company that holds such a box, seen from the page around it. */
export function hideCookieFrames() {
  let n = 0
  for (const f of document.querySelectorAll('iframe')) {
    if (!/cookie|consent|gdpr|\bcmp\b|sp_message|privacy-?(?:mgmt|center|manager)/i.test(`${f.id} ${f.name} ${f.title} ${f.className} ${f.src}`)) continue
    const r = f.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    f.style.setProperty('display', 'none', 'important')
    n++
  }
  return n
}
