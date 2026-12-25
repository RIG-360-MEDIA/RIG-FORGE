/**
 * Questions to Chrome about a tab or a frame in it. `at` is a tab number, or { tabId, sessionId } for a frame of another
 * site, which runs in a process of its own.
 */
/** How long such a frame may take over one question, and how long it is then left alone. */
const FRAME_MS = 5_000
const SILENT_MS = 20_000
/** sessionId -> how to end the questions that are still open. */
const open = new Map()
/** sessionId -> until when it is not asked again. */
const silent = new Map()

export function send(at, method, params = {}) {
  const answer = chrome.debugger.sendCommand(typeof at === 'number' ? { tabId: at } : at, method, params)
  if (!at.sessionId) return answer
  // A frame that goes away takes our question with it: Chrome then never answers.
  return new Promise((yes, no) => {
    const waiting = open.get(at.sessionId) ?? new Set()
    open.set(at.sessionId, waiting.add(no))
    void answer.then(yes, no).finally(() => { waiting.delete(no); if (waiting.size === 0 && open.get(at.sessionId) === waiting) open.delete(at.sessionId) })
  })
}

export function frameGone(sessionId) {
  for (const no of open.get(sessionId) ?? []) no(new Error('the frame went away'))
  open.delete(sessionId)
  silent.delete(sessionId)
}

/** For looking: one frame that hangs, such as an advert, must not hold up the whole page. */
export async function ask(at, method, params) {
  const id = at.sessionId
  if (!id) return send(at, method, params)
  if (isSilent(id)) throw new Error('frame-silent')
  let timer
  const late = new Promise((_, no) => { timer = setTimeout(() => { silent.set(id, Date.now() + SILENT_MS); no(new Error('frame-silent')) }, FRAME_MS) })
  try { return await Promise.race([send(at, method, params), late]) } finally { clearTimeout(timer) }
}

export const isSilent = (sessionId) => Date.now() < (silent.get(sessionId) ?? 0)
