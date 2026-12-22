const $ = (id) => document.getElementById(id)
const ask = (m) => chrome.runtime.sendMessage(m)

async function show() {
  const { value } = await ask({ do: 'linked' })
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
void show()
