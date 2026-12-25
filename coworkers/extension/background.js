// Starts the browser guard and the link to Forge. Commands arrive signed (link.js); nothing on a page can call it.
import './guard.js'
import { DOERS } from './doers.js'
import { connect, disconnect, jobs, linked, run } from './link.js'
import { offer } from './open-tab.js'
import { because, begin, end, watching } from './watch.js'

const go = () => void run(DOERS)

// Only this add-on's own window may talk to it.
chrome.runtime.onMessage.addListener((m, from, reply) => {
  if (from.id !== chrome.runtime.id || from.url !== chrome.runtime.getURL('connect.html')) return
  const act = { connect: () => connect(m.address, m.code, m.name).then(go), disconnect, linked, jobs, offer: () => offer(m.job), begin: () => begin(m.why === true), end: () => end(m.keep), because: () => because(m.text), watching }[m.do]
  if (!act) return
  act().then((value) => reply({ ok: true, value }), (e) => reply({ ok: false, why: String(e.message) }))
  return true
})
chrome.runtime.onStartup.addListener(go)
chrome.runtime.onInstalled.addListener(go)
// Chrome puts this page to sleep now and then; the alarm wakes it so the link comes back.
void chrome.alarms.create('forge-link', { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === 'forge-link') go() })
go()
