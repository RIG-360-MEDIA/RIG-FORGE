/**
 * Plain words for what stands in the record: how a step ended, why, and what started a job. A state without words here is
 * "not known". It is never shown as done, and nobody is named as the one who started a job by a guess.
 */
import type { Query } from './db'
import { REFUSALS } from './refusals'

export type Outcome = 'done' | 'blocked' | 'not-done' | 'open' | 'unsure' | 'unknown'
const OUTCOMES: Readonly<Record<string, Outcome>> = { done: 'done', refused: 'blocked', rejected: 'blocked', failed: 'not-done', expired: 'not-done', cancelled: 'not-done', waiting: 'open', approved: 'open', running: 'open', unsure: 'unsure' }
export const outcomeOf = (status: string): Outcome => (Object.hasOwn(OUTCOMES, status) ? OUTCOMES[status]! : 'unknown')
export const statusesOf = (o: Outcome): string[] => Object.keys(OUTCOMES).filter((s) => OUTCOMES[s] === o)
export const OUTCOME_WORDS: Readonly<Record<Outcome, string>> = { done: 'Done', blocked: 'Blocked', 'not-done': 'Did not happen', open: 'Still open', unsure: 'Not sure', unknown: 'Not known' }

const ASKED: Readonly<Record<string, string>> = {
  read: 'Only looked something up, which needs no yes.', draft: 'Only made a draft, which needs no yes.', 'own-words': 'A search made only of words you typed yourself, which needs no yes.', 'nothing-private': 'A search with nothing private in it, which needs no yes.', 'allow-rule': 'The firm allows this one change without asking.', change: 'It changes something, so it needs a yes.', send: 'It leaves the firm, so it needs a yes each time.',
  delete: 'It deletes something, so it needs a yes each time.', senior: 'The firm wants a senior to say yes to this.', 'own-rule': 'The person wants to be asked first about this.', repeat: 'The same thing was already asked for in this job.', 'same-person': 'Something was already asked for to the same person in this job.', 'leaving-check': 'It would have used an address or details that nobody gave, after reading text from outside.',
}
const ENDED: Readonly<Record<string, string>> = {
  'waits-already': 'The same question was open already.', withdrawn: 'The coworker took it back.', replaced: 'A new question came in its place.',
  question: 'It asked a question.', plan: 'It showed its plan first.', 'plan-first': 'The plan was not agreed yet.', 'does-not-fit': 'A second look found that nobody asked for this.', 'said-no': 'The person had already said no to exactly this.', 'no-web-now': 'The person had already said no to looks like this on the web.', 'done-already': 'Exactly this was already sent in this job.', 'site-resting': 'The website had asked for a pause.', 'person-did-this': 'You had already signed in there, so it had to look at the page first.', 'page-stands-still': 'The page had not changed for several looks, so it was not opened again.', 'own-browser-first': 'It wanted to use your Chrome, but you had not said so. It had to try its own browser first.', undo: 'The person wanted to take a step back.', rejected: 'The person said no.', 'done-by-person': 'The person did it themselves, so the coworker did not.', 'unknown-risk': 'Forge did not know how risky this is.', 'only-for-helpers': 'Only a helper may do this.', 'asked-enough': 'It had asked often enough.',
  expired: 'Nobody answered in time.', 'person-left': 'The person no longer works here.', 'senior-left': 'The senior who was asked no longer works here.', restored: 'An older copy of Forge was put back. Look whether it was done after that copy was made.', 'job-stopped': 'The job was stopped.', stopped: 'The job was stopped.', 'switched-off': 'An admin had turned this off.', 'closed-for-you': 'An admin had closed this for this person.', 'tool-changed': 'The tool changed after the yes, so it was not used.', 'changed-since-yes': 'Something changed after the yes, so it was not done.', 'rule-changed': 'The rule about who must say yes changed after the yes, so it was not used.', 'changed-since': 'Somebody changed it in the meantime, so it was not taken back.', interrupted: 'It was cut off halfway.', 'no-answer': 'No answer came back.',
  'microsoft-not-set-up': 'Microsoft was not set up here.', 'microsoft-off': 'Microsoft was not turned on for the firm.', 'microsoft-not-connected': 'The person was not signed in to Microsoft.', 'microsoft-part-not-connected': 'This part of Microsoft was not turned on.', 'microsoft-connect-again': 'The sign-in to Microsoft had ended.',
  'microsoft-app-refused': 'Microsoft no longer accepted the key of Forge itself.', 'microsoft-not-answering': 'Microsoft did not answer.', 'microsoft-busy': 'Microsoft asked Forge to wait.', 'microsoft-does-not-allow-this': 'The person’s Microsoft account may not do this.', 'microsoft-said-no': 'Microsoft did not accept it.', 'microsoft-odd-address': 'Microsoft named an address Forge does not trust.', 'account-changed': 'The account was changed after this was made.',
  'whole-mail-not-allowed': 'This Forge may not read whole emails in Gmail.', 'name-is-taken': 'A file with that name was there already, so nothing was written.', 'file-changed': 'Somebody had changed the file since it was read, so nothing was written over.', 'outlook-search-words': 'Outlook cannot search for that.', 'outlook-no-archive': 'This Outlook mailbox has no archive folder.', 'outlook-cannot-be-watched': 'Forge cannot wait for new emails in Outlook yet.', 'draft-of-another-talk': 'A draft cannot be moved into another talk.', 'not-the-organizer': 'Somebody else made this meeting, so only they can change it.', 'no-mail-connected': 'No mail account was connected.', 'no-calendar-connected': 'No calendar was connected.',
  'job-out-of-time': 'The job ran out of time.', 'job-out-of-steps': 'The job used all its steps.', 'tool-error': 'The tool did not work.', 'did-not-happen': 'It was looked at again later: it did not happen.', 'looked-again': 'It was looked at again later.', 'tool-said': 'The other side said no.', timeout: 'It did not answer in time.',
  'autodesk-not-set-up': 'Autodesk is not set up in Forge yet.', 'autodesk-off': 'Autodesk is turned off for your company.', 'autodesk-not-connected': 'Autodesk was not connected.', 'autodesk-connect-again': 'The sign-in at Autodesk had ended.', 'autodesk-comments-off': 'Comments were not allowed when Autodesk was connected.',
  'autodesk-other-account': 'Another Autodesk account was connected in the meantime.', 'autodesk-app-refused': 'Autodesk did not accept Forge itself.', 'autodesk-not-allowed': 'Autodesk did not allow this.', 'autodesk-busy': 'Autodesk was too busy.', 'autodesk-not-answering': 'Autodesk did not answer.', 'autodesk-old-project': 'Issues of older BIM 360 projects cannot be used here.', 'autodesk-file-not-ready': 'Autodesk was still putting the file together.',
  'autodesk-file-broken': 'The file did not arrive whole.', 'autodesk-no-file': 'There was no file behind this name.', 'autodesk-strange-address': 'The file lay at a place Forge does not trust.', 'autodesk-too-much': 'There was too much in it for one look.', 'autodesk-odd-answer': 'Autodesk answered in a way Forge does not know.', 'autodesk-said-no': 'Autodesk said no.',
}
const BY_OUTCOME: Readonly<Record<Outcome, string>> = { done: 'It was allowed.', blocked: 'It is not allowed here.', 'not-done': 'It did not work.', open: 'It still waits.', unsure: 'No clear answer came back. Please check.', unknown: 'Forge has no words for what became of this.' }
export const WHY_KNOWN: readonly string[] = [...Object.keys(ASKED), ...Object.keys(ENDED)]
/** The stored reason in plain words. An unknown one is never shown raw: it may hold words from outside. */
export function whyWords(status: string, reason: string | null): string {
  const o = outcomeOf(status)
  const id = (reason ?? '').split(':')[0]!
  if (Object.hasOwn(REFUSALS, id)) return `Coworkers never do this: ${REFUSALS[id as keyof typeof REFUSALS]}.`
  if (Object.hasOwn(ENDED, id)) return ENDED[id]!
  // Why it was asked says nothing about why it failed.
  return Object.hasOwn(ASKED, id) && (o === 'done' || o === 'open') ? ASKED[id]! : BY_OUTCOME[o]
}

export type Starter = 'person' | 'schedule' | 'helper' | 'mail' | 'reminder' | 'watch' | 'call' | 'board' | 'check' | 'not-known'
/** The event in the record that began a job. A new way to start a job needs its own event, or it shows as not known. */
const STARTS: Readonly<Record<string, Starter>> = { 'job-started': 'person', 'job-started-by-schedule': 'schedule', 'helper-asked': 'helper', 'job-started-by-mail': 'mail', 'job-started-by-reminder': 'reminder', 'job-started-by-watch': 'watch', 'job-started-by-call': 'call', 'job-started-by-board': 'board' }
export const STARTER_WORDS: Readonly<Record<Starter, string>> = { person: 'The person', schedule: 'A repeating job', helper: 'Another coworker', mail: 'An email', reminder: 'A reminder', watch: 'Something that is watched', call: 'A call from another program', board: 'A card of a work board', check: 'A check', 'not-known': 'Not known' }

/** What started each of these jobs, from the record alone. A card of a board is started like any job first, so the closer word wins. */
export async function whatStarted(q: Query, orgId: string, jobIds: readonly string[]): Promise<Map<string, Starter>> {
  if (jobIds.length === 0) return new Map()
  const rows = await q<{ id: string; userId: string; checkId: string | null; event: string | null; actorId: string | null }>(
    `SELECT j."id", j."userId", j."checkId", r."event", r."actorId" FROM "CoworkerJob" j LEFT JOIN LATERAL (SELECT "event","actorId" FROM "CoworkerRecord" x WHERE x."organizationId" = $1 AND x."jobId" = j."id" AND x."event" = ANY($3::text[]) ORDER BY x."event" = 'job-started', x."seq" LIMIT 1) r ON true
     WHERE j."organizationId" = $1 AND j."id" = ANY($2::text[])`, orgId, [...new Set(jobIds)], Object.keys(STARTS))
  return new Map(rows.map((r) => {
    const by = r.checkId ? 'check' : r.event ? STARTS[r.event]! : 'not-known'
    return [r.id, by === 'person' && r.actorId !== r.userId ? 'not-known' : by]
  }))
}

/** The states of a step that the chain also holds. When the two tell different stories, the line is not to be trusted. */
const FITS: Readonly<Record<string, readonly string[]>> = { waiting: ['asked'], approved: ['approved'], running: ['started'], done: ['done', 'answered'], refused: ['refused'], rejected: ['rejected', 'done-by-person'], failed: ['failed'], expired: ['expired'], cancelled: ['cancelled'], unsure: ['unsure'] }
const STATES = new Set(Object.values(FITS).flat())
export const sameStory = (status: string, events: readonly string[]): boolean => { const last = events.filter((e) => STATES.has(e)).at(-1); return last !== undefined && (FITS[status]?.includes(last) ?? false) }
