import { FORGE_HOSTS } from './config.js'

const $ = (id) => document.getElementById(id)
// An add-on made by one Forge knows its address already.
if (FORGE_HOSTS.length > 0) $('address').value = FORGE_HOSTS[0]
const ask = (m) => chrome.runtime.sendMessage(m)

async function show() {
  const { value } = await ask({ do: 'linked' })
  const { value: w } = await ask({ do: 'watching' })
  $('idle').hidden = !!w
  $('live').hidden = !w
  if (w) $('count').textContent = `Watching ${w.place}${w.tabs > 1 ? ` and ${w.tabs - 1} more ${w.tabs === 2 ? 'tab' : 'tabs'} opened from it` : ''}. ${w.steps} ${w.steps === 1 ? 'step' : 'steps'} so far.${w.voice ? ' Listening to your reasons.' : ''}`
  $('join').hidden = !!value
  $('on').hidden = !value
  if (value) $('where').textContent = `Connected to ${new URL(value.origin).host} as "${value.name}".`
}
$('join').addEventListener('submit', async (e) => {
  e.preventDefault()
  $('said').textContent = 'Connecting…'
  const r = await ask({ do: 'connect', address: $('address').value.trim(), code: $('code').value.trim(), name: $('name').value.trim() })
  $('said').textContent = r.ok ? '' : r.why === 'not connected' ? 'That code does not work. Get a new one from the Coworkers page.' : `Could not connect: ${r.why}.`
  await show()
})
$('off').addEventListener('click', async () => { await ask({ do: 'disconnect' }); $('said').textContent = 'Disconnected.'; await show() })
$('offer').addEventListener('click', async () => {
  $('said').textContent = 'Looking for your jobs…'
  const r = await ask({ do: 'jobs' })
  $('job').replaceChildren(...(r.ok ? r.value : []).map((j) => new Option(j.title, j.id)))
  $('for').hidden = !r.ok || r.value.length === 0
  $('said').textContent = !r.ok ? `Could not ask Forge: ${r.why}.` : r.value.length === 0 ? 'You have no open job. Tell a coworker in Forge what to do on this page, then press this again.' : ''
})
$('for').addEventListener('submit', async (e) => {
  e.preventDefault()
  const r = await ask({ do: 'offer', job: $('job').value })
  $('for').hidden = r.ok
  $('said').textContent = r.ok ? 'This job can use the page now, for half an hour. What you filled in stays. Nothing is sent before you say yes. Keep this tab open.' : 'Not on this page. Open a normal website first.'
})
const WHY = { 'never-here': 'Not on this page. Open a normal website first.', 'nothing-shown': 'Nothing was noted, so nothing was sent.', full: 'You have 20 of these in Forge already. Delete some there first.' }
$('begin').addEventListener('click', async () => {
  const why = $('why').checked
  const may = why ? (await navigator.permissions.query({ name: 'microphone' })).state : ''
  // This small window closes when Chrome asks, so the question is asked on a page of its own.
  if (may === 'prompt') { await chrome.tabs.create({ url: 'voice.html#ask' }); return }
  const r = await ask({ do: 'begin', why: may === 'granted' })
  $('said').textContent = r.ok ? `${may === 'denied' ? 'The microphone is not allowed, so it only watches. ' : ''}Close this and do your work. Open it again to finish.` : WHY[r.why] ?? `Could not start: ${r.why}.`
  await show()
})
$('because').addEventListener('submit', async (e) => {
  e.preventDefault()
  const r = await ask({ do: 'because', text: $('reason').value })
  if (r.ok) $('reason').value = ''
  $('said').textContent = r.ok ? 'Noted. Go on with your work.' : `Could not note it: ${r.why}.`
  await show()
})
for (const [id, keep] of [['finish', true], ['drop', false]]) $(id).addEventListener('click', async () => {
  $('said').textContent = 'One moment…'
  const r = await ask({ do: 'end', keep })
  $('said').textContent = r.ok ? (keep ? 'Sent. Read it in Forge, under Skills, before a coworker sees it.' : 'Thrown away.') : WHY[r.why] ?? `Could not send: ${r.why}. It is still here.`
  await show()
})
void show()
