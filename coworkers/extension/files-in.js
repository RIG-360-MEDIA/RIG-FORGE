/** Files a site gives: taken here from the answer, handed to the coworker's job, never written to a disk by Chrome. */
import { send } from './ask.js'
import { fileName } from './requests.js'

const MOST_FILE = 20 * 1024 * 1024

/** A page load whose answer is a file, not a page. Its bytes are taken here; nothing is written to a disk. */
export async function onAnswer(at, p, t) {
  const head = (name) => p.responseHeaders?.find((h) => h.name.toLowerCase() === name)?.value ?? ''
  const kind = head('content-type').split(';')[0].trim().toLowerCase()
  const shows = kind === '' || kind === 'text/html' || kind === 'text/plain' || kind.startsWith('image/') || /^(application|text)\/([\w.+-]*\+)?(xml|json|javascript)$/.test(kind)
  const good = p.responseStatusCode >= 200 && p.responseStatusCode < 300
  if (!t || !good || (shows && !/^\s*attachment/i.test(head('content-disposition')))) { await send(at, 'Fetch.continueRequest', { requestId: p.requestId }); return }
  const name = fileName(head('content-disposition'), p.request.url)
  if (Number(head('content-length') || 0) > MOST_FILE) t.files.push({ name, why: 'too-big' })
  else {
    const { stream } = await send(at, 'Fetch.takeResponseBodyAsStream', { requestId: p.requestId })
    const parts = []
    let size = 0
    for (;;) {
      const got = await send(at, 'IO.read', { handle: stream, size: 512 * 1024 })
      const bytes = got.base64Encoded ? Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(got.data)
      size += bytes.length
      if (size > MOST_FILE) break
      parts.push(bytes)
      if (got.eof) break
    }
    await send(at, 'IO.close', { handle: stream }).catch(() => {})
    t.files.push(size > MOST_FILE ? { name, why: 'too-big' } : { name, size, parts })
  }
  // The page that was there stays there.
  await send(at, 'Fetch.failRequest', { requestId: p.requestId, errorReason: 'Aborted' })
}
