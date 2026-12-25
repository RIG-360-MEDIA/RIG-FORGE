import type { View } from './SideBar'

/** What a link of the bell opens. `id`: the one to show first. `news`: with its news open. */
export interface Opened { view: View | null; job: string | null; tab?: string; id?: string; news?: boolean; /** One line about how a sign-in went. */ said?: string }

export const NOTHING: Opened = { view: null, job: null }
/** Places a guide may send an admin to. */
const PLACES: Readonly<Record<string, string>> = { models: 'models', rules: 'rules', tools: 'tools', rights: 'rights', devices: 'devices', computers: 'devices', setup: 'setup', stop: 'stop', keep: 'keep', leave: 'leave', alerts: 'alerts', programs: 'programs', help: 'help' }
/** Only words we know lead anywhere. An id is only ever compared or put into an address of our own. */
export function openedBy(search: string): Opened {
  const at = new URLSearchParams(search)
  const id = at.get('id') ?? undefined
  if (at.get('job')) return { view: null, job: at.get('job') }
  if (at.get('needs')) return { view: 'needs', job: null, id: at.get('needs')! }
  if (at.get('repeat') === 'today') return { view: 'repeats', job: null, tab: 'watching' }
  // Something that begins by itself did not begin.
  if (at.get('watch')) return { view: 'repeats', job: null, tab: 'jobs' }
  if (at.get('repeat')) return { view: 'repeats', job: null, id: at.get('repeat')!, news: at.get('news') === '1' }
  if (at.get('reminders')) return { view: 'repeats', job: null, tab: 'reminders' }
  if (at.get('week')) return { view: 'repeats', job: null, tab: 'week' }
  if (at.get('held')) return { view: 'repeats', job: null, tab: 'emails' }
  if (at.get('awaited')) return { view: 'repeats', job: null, tab: 'answers', id }
  if (at.get('caller')) return { view: 'repeats', job: null, tab: 'programs', id: at.get('caller')! }
  if (at.get('board')) return { view: 'boards', job: null, id: at.get('board')! }
  if (at.get('document')) return { view: 'knows', job: null, tab: 'books', id: at.get('document')! }
  if (at.get('week')) return { view: 'knows', job: null }
  if (at.get('register')) return { view: 'knows', job: null, tab: 'lists', id: at.get('register')! }
  if (at.get('models')) return { view: 'settings', job: null, tab: 'models' }
  if (at.get('signed-in')) return { view: 'settings', job: null, tab: 'tools', said: at.get('signed-in')! }
  if (at.get('microsoft')) return { view: 'settings', job: null, tab: 'devices', said: at.get('microsoft')! }
  // Anybody can write such an address, so only a reason of ours is shown, never words out of it.
  if (at.get('autodesk')) return { view: 'settings', job: null, tab: 'devices', said: /^(?:yes|autodesk-[a-z-]{1,40})$/.test(at.get('autodesk')!) ? at.get('autodesk')! : 'autodesk-cut-off' }
  const place = at.get('open') ?? ''
  const open = Object.hasOwn(PLACES, place) ? PLACES[place] : undefined
  return open ? { view: 'settings', job: null, tab: open } : NOTHING
}
