/**
 * Dates in boxes that only open a calendar. The coworker names the date; the box is pressed, the calendar is turned to
 * the right month and the day is pressed, as a person does it. The page stays shut meanwhile, as with any typing.
 */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const MOST_TURNS = 60
const stop = (why) => Object.assign(new Error(why), { notDone: true })

/** "15 March 2027", "15-03-2027", "2027-03-15", "March 15, 2027". Numbers alone are read day first, as in India. */
export function dateOf(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1')
  const right = (y, m, d) => { const at = new Date(Date.UTC(y, m - 1, d)); return at.getUTCMonth() === m - 1 && at.getUTCDate() === d && y >= 1900 && y <= 2200 ? { y, m, d } : null }
  let x = /^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})(?!\d)/.exec(t)
  if (x) return right(+x[1], +x[2], +x[3])
  x = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})(?!\d)/.exec(t)
  if (x) return right(+x[3], +x[2], +x[1]) ?? right(+x[3], +x[1], +x[2])
  x = /^(?:[a-z]+,? )?(\d{1,2})[-/. ]*([a-z]{3,9})[-/., ]*(\d{4})(?!\d)/.exec(t)
  if (x) return right(+x[3], MONTHS.indexOf(x[2].slice(0, 3)) + 1, +x[1])
  x = /^(?:[a-z]+,? )?([a-z]{3,9})\.? (\d{1,2}),? (\d{4})(?!\d)/.exec(t)
  return x ? right(+x[3], MONTHS.indexOf(x[1].slice(0, 3)) + 1, +x[2]) : null
}
/** The same day, however the site writes it. "03/04/2027" may be meant either way round. */
export function sameDate(a, b) {
  const [x, y] = [dateOf(a), dateOf(b)]
  if (!x || !y) return false
  return x.y === y.y && ((x.m === y.m && x.d === y.d) || (/^\d{1,2}\/\d{1,2}\//.test(String(a).trim()) && x.m === y.d && x.d === y.m))
}

/** In the page: finds the open calendar and says the one next step to this day. Its places get numbers of their own. */
export function calendarStep(y, m, d, months, first) {
  const f = globalThis.forge
  const words = (e) => (e.innerText ?? '').trim()
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) }
  const give = (n, e) => { f.items.set(first + n, e); f.names.set(first + n, '') ; return first + n }
  const isDay = (e) => /^\d{1,2}$/.test(words(e)) && Number(words(e)) >= 1 && Number(words(e)) <= 31 && ![...e.children].some((c) => words(c) === words(e))
  const leaves = [...document.querySelectorAll('td,button,a,span,div,li,p,abbr')].filter((e) => isDay(e) && seen(e))
  const ofMonth = (t) => months.findIndex((x) => new RegExp(`(^|[^a-z])${x}[a-z]*`, 'i').test(t))
  const pick = (e) => { const o = [...e.options].map((x) => x.text.trim()); return { e, o, now: e.selectedOptions[0]?.text.trim() ?? '' } }
  for (const one of leaves) {
    for (let box = one.parentElement, up = 0; box && up < 9 && box !== document.documentElement; box = box.parentElement, up++) {
      const days = leaves.filter((e) => box.contains(e))
      if (days.length < 28) continue
      const lists = [...box.querySelectorAll('select')].filter(seen).map(pick)
      const monthList = lists.find((l) => l.o.length <= 12 && l.o.every((o) => ofMonth(o) >= 0)), yearList = lists.find((l) => l.o.length > 0 && l.o.every((o) => /^\d{4}$/.test(o)))
      let head = words(box)
      for (const s of box.querySelectorAll('select')) head = head.replace(words(s), ' ')
      const nowMonth = monthList ? ofMonth(monthList.now) : ofMonth(head)
      const yearBox = [...box.querySelectorAll('input')].find((i) => /^\d{4}$/.test(i.value) && seen(i))
      const nowYear = Number(yearList?.now ?? yearBox?.value ?? /(?:^|\D)((?:19|20|21)\d\d)(?!\d)/.exec(head)?.[1] ?? 0)
      if (nowMonth < 0 || !nowYear) continue
      if (yearList && nowYear !== y && yearList.o.includes(String(y))) return { set: give(0, yearList.e), value: String(y), at: `${nowYear}-${nowMonth}` }
      const off = (y - nowYear) * 12 + (m - 1 - nowMonth)
      if (monthList && off !== 0 && nowYear === y) { const o = monthList.o.find((x) => ofMonth(x) === m - 1); if (o) return { set: give(0, monthList.e), value: o, at: `${nowYear}-${nowMonth}` } }
      if (off === 0) {
        const from = days.findIndex((e) => words(e).replace(/^0/, '') === '1')
        const day = days[from + d - 1]
        if (from < 0 || !day || Number(words(day)) !== d) return { why: 'this-day-is-not-there' }
        const shut = day.closest('[aria-disabled=true],[disabled],.disabled,.ui-state-disabled,.flatpickr-disabled')
        return shut && box.contains(shut) ? { why: 'this-day-cannot-be-chosen' } : { day: give(0, day), at: 'day' }
      }
      const wants = off > 0 ? [/\bnext\b|(^|[-_\s])next([-_\s]|$)|अगला/i, /^[›>→▶]$/, /^(»|>>)$/] : [/\bprev(ious)?\b|(^|[-_\s])prev(ious)?([-_\s]|$)|पिछला/i, /^[‹<←◀]$/, /^(«|<<)$/]
      for (let around = box, i = 0; around && i < 4; around = around.parentElement, i++) {
        const can = [...around.querySelectorAll('button,a,th,td,span,div,i,svg')].filter((e) => !leaves.includes(e) && e !== box && !e.contains(one) && seen(e))
        for (const [k, want] of wants.entries()) {
          const e = can.find((x) => { const says = k === 0 ? `${x.getAttribute('aria-label') ?? ''} ${x.title ?? ''} ${x.className?.baseVal ?? x.className ?? ''} ${words(x)}` : words(x); return want.test(says) && !/year|decade|century/i.test(says) && words(x).length < 25 })
          if (e) return { turn: give(0, e), at: `${nowYear}-${nowMonth}` }
        }
      }
      return { why: 'no-way-to-the-month' }
    }
  }
  return null
}

/** `ways`: how to press, to set a list and to look in the frame of the box. */
export async function pickDate(ways, n, value) {
  const want = dateOf(value)
  if (!want) throw stop('write-the-date-like: 15 March 2027')
  const step = () => ways.look(`(${calendarStep.toString()})(${want.y},${want.m},${want.d},${JSON.stringify(MONTHS)},900000)`)
  let now = await step()
  if (!now) { await ways.press(n); now = await step() }
  let stood = 0
  for (let i = 0, last = ''; i < MOST_TURNS; i++) {
    if (!now) throw stop('no-calendar-came')
    if (now.why) throw stop(now.why)
    if (now.day) { await ways.press(now.day); return }
    stood = now.at === last ? stood + 1 : 0
    if (stood === 3) throw stop('no-way-to-the-month')
    last = now.at
    if (now.set) await ways.set(now.set, now.value)
    else await ways.press(now.turn)
    now = await step()
  }
  throw stop('no-way-to-the-month')
}
