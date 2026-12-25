/**
 * Text as a person can trust it. A yes covers exact characters, so anything that would hide, reorder or push
 * characters out of sight is shown as a mark instead. Only the screen uses this; what is carried out is unchanged.
 */
import { JOINER_OK } from './letters'

export interface Piece { text: string; mark: boolean }

const NAMES: Record<string, string> = { '\u00A0': 'special space', '\u200B': 'invisible space', '\u200E': 'direction mark', '\u200F': 'direction mark', '\uFEFF': 'invisible space', '\u00AD': 'hidden hyphen' }
/** Control, invisible and direction-changing characters, odd spaces, and half characters. Newline and tab are handled apart. */
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\p{Cf}\p{Cs}\p{Co}\p{Cn}\u115F\u1160\u3164\uFFA0\u2800\u{E0100}-\u{E01EF}]/u
const LONG_GAP = /(?:[ \t]*\n){3,}|[ \t]{12,}/
/** One word that mixes Latin with letters that look the same in another alphabet. */
const LOOKALIKE = /(?=[^\s]*\p{Script=Latin})(?=[^\s]*[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\uFF01-\uFF5E])[^\s]+/u

const ALL = new RegExp(`${LONG_GAP.source}|${HIDDEN.source}`, 'gu')

export function visible(text: string): Piece[] {
  const out: Piece[] = []
  const add = (t: string, mark: boolean): void => {
    if (t === '') return
    const last = out.at(-1)
    if (last && !last.mark && !mark) last.text += t
    else out.push({ text: t, mark })
  }
  let at = 0
  for (const m of text.matchAll(ALL)) {
    const c = m[0]
    if (c === '\u200C' || c === '\u200D') {
      const before = [...text.slice(Math.max(0, m.index - 2), m.index)].at(-1) ?? ''
      if (JOINER_OK.test(before)) continue
    }
    words(text.slice(at, m.index), add)
    add(nameOf(c), true)
    if (c.includes('\n')) add('\n', false)
    at = m.index + c.length
  }
  words(text.slice(at), add)
  return out
}

function nameOf(c: string): string {
  if (c.includes('\n')) return `[${c.split('\n').length - 1} line breaks]`
  if (c.length > 1 && c.trim() === '' && /^[ \t]+$/.test(c)) return `[${c.length} spaces]`
  return `[${NAMES[c] ?? `hidden character ${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`}]`
}

function words(text: string, add: (t: string, mark: boolean) => void): void {
  let at = 0
  for (const m of text.matchAll(new RegExp(LOOKALIKE.source, 'gu'))) {
    add(text.slice(at, m.index + m[0].length), false)
    add('[look-alike letters]', true)
    at = m.index + m[0].length
  }
  add(text.slice(at), false)
}

/** What each action is, in words this code owns. The model never chooses them. */
export const ACTIONS: Readonly<Record<string, string>> = {
  'pc.save': 'Save a file on your PC', 'pc.copy': 'Copy files on your PC', 'pc.move': 'Move files on your PC', 'pc.folder': 'Make a folder on your PC', 'pc.bin': 'Put files in the bin',
  'projects.create': 'Create a project', 'projects.update': 'Change a project', 'projects.add-member': 'Add someone to a project', 'projects.archive': 'Archive a project',
  'tasks.create': 'Create a task', 'tasks.status': 'Change a task', 'tickets.create': 'Create a ticket', 'chats.send': 'Send a Forge message',
  'proposals.create': 'Save a draft proposal', 'proposals.edit': 'Change a proposal', 'proposals.mark-sent': 'Mark a proposal as sent',
  'calendar.add': 'Add to your calendar', 'calendar.invite': 'Send an invitation', 'calendar.move': 'Move an event', 'calendar.cancel': 'Cancel an event',
  'schedules.create': 'Start a job by itself, again and again', 'schedules.pause': 'Pause a repeating job', 'schedules.change': 'Change a repeating job', 'schedules.end': 'End a repeating job', 'schedules.put-back': 'Put a repeating job back as it was', 'schedules.resume': 'Switch a repeating job on again', 'watch.page': 'Look at a web page again and again', 'watch.folder': 'Look for new files in a folder', 'watch.mail': 'Look for new mail from somebody', 'memory.forget': 'Forget something', 'knowledge.change': 'Change a fact in all its places', 'knowledge.back': 'Put a changed fact back', 'library.learn': 'Learn a document', 'registers.share': 'Begin a register others read too', 'registers.putshared': 'Write into a register', 'registers.back': 'Take back a change in a register',
  'coworkers.create': 'Make a new coworker', 'added.read': 'Send details to an added tool', 'added.change': 'Change something with an added tool', 'added.send': 'Send something with an added tool', 'added.remove': 'Delete something with an added tool',
  'social.publish': 'Publish for everyone to see', 'social.reply': 'Answer a comment publicly', 'social.delete': 'Delete a post',
  'autodesk.download': 'Bring in a file from Autodesk', 'autodesk.comment': 'Comment on an Autodesk issue', 'drive.folder': 'Make a Drive folder', 'drive.doc': 'Make a Google Doc', 'onedrive.create': 'Save a file in OneDrive', 'onedrive.update': 'Change a file in OneDrive', 'onedrive.restore': 'Put an earlier version of a file back', 'apps.press': 'Press a button in a program', 'apps.see': 'Take a picture of a window', 'apps.pressat': 'Press at a place in a picture', 'pc.replace': 'Write over a file on your PC', 'undo.back': 'Put things back on your PC', 'computers.use': 'Work on another computer',
  'forms.submit': 'Submit a web form', 'site.send': 'Send something on a website', 'site.pressat': 'Press at a place on a website', 'site.type': 'Fill in fields on a website', 'site.choose': 'Choose in a list on a website', 'site.search': 'Search on a website', 'site.attach': 'Put a file into a form on a website', 'recipe.run': 'Go through ready steps on a website', 'recipe.save': 'Suggest ready steps for a website', 'mail.send': 'Send an email', 'mailwatch.answer': 'Wait for an answer by email', 'mailwatch.start': 'Let emails from this sender start a job', 'mailwatch.stop': 'Stop waiting for an email', 'mailbox.draft': 'Write a draft email', 'mailbox.send': 'Send a draft email', 'mailbox.label': 'Change labels on emails', 'mailbox.archive': 'Take emails out of the inbox', 'files.move': 'Move a file', 'files.copy': 'Copy a file', 'files.save': 'Save a file', 'files.delete': 'Delete a file',
}
/** Is this one of the names above, and not one that an added tool brought along? */
export const isOurName = (name: string): boolean => Object.values(ACTIONS).includes(name)
export const actionName = (tool: string, action: string): string => ACTIONS[`${tool}.${action}`] ?? `${action} (${tool})`

/** "sendAt" or "send_at" as a person would write it. What is no name from a program stays as it is. */
export function labelOf(key: string): string {
  if (!/^[A-Za-z][\w-]*$/.test(key)) return key
  const w = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()
  return w.charAt(0).toUpperCase() + w.slice(1)
}
