import { whyNot } from '@/lib/coworkers/why-not'

const WHY: Record<string, string> = {
  'last-one-still-open': 'Skipped once: the last one is still open.', 'person-left': 'Paused.', 'computer-was-off': 'Skipped once: your PC was off all day.', 'waiting-for-computer': 'Waiting for your PC to be on.', 'too-many-jobs': 'Waiting: you have 20 jobs open.',
  'nothing-due': 'Nothing was due last time.', 'no-such-model': 'Paused: its AI model is gone.', 'no-such-project': 'Paused: you are not on that project any more.', 'no-such-coworker': 'Paused: that coworker is gone.',
  'failed-many-times': 'It failed several times in a row, so it is paused.', 'stuck-many-times': 'It ran, but did not finish the work several times in a row, so it is paused.', 'results-not-read': 'You have not opened the last results, so it is paused. Turn it on again if you still need it.',
  'quiet-hours': 'It waits until your quiet hours are over.', 'its-last-day': 'Its last day has come.', 'done-so-often': 'It has run as many times as you asked.', 'goal-reached': 'You said the goal is reached.', 'could-not-be-read': 'Forge can no longer read when it should run. Remove it and make it again.',
  'could-not-start': 'It could not be started. Switch it on to try again.', 'trying-again': 'The last run broke at the start. It is tried again by itself.', 'nothing-new-yet': 'Nothing new has come in.', 'enough-for-today': 'It ran 10 times today. It goes on tomorrow.',
  restored: 'An older copy of Forge was put back, so it is paused. Look at it, and turn it on if you still want it.', 'said-to-end': 'You asked a coworker to end it.', 'switched-off': 'An admin has turned this off for now.', 'closed-for-you': 'An admin has closed this for you.',
}
/** Why one that runs by itself stands as it does. An unknown word is never shown raw. */
export const whyRepeat = (reason: string | null, status: string): string | null => (reason === null || (reason === 'restored' && status !== 'paused') ? null : WHY[reason] ?? (status === 'paused' ? 'Paused.' : null))

/** The same for something that is watched. While it is broken Forge does not know whether there is news, so it never says "nothing new". */
export function whyWatch(reason: string | null, status: string, broken: { since: string; why: string | null } | null): string | null {
  if (status === 'paused' && reason) return WHY[reason] && reason !== 'could-not-start' ? WHY[reason]! : `Stopped: ${whyNot(reason)}.`
  if (broken) return `Forge could not look since ${broken.since}: ${whyNot(broken.why ?? '')}. It keeps trying.`
  return reason === 'nothing-new-yet' ? null : reason === null ? null : WHY[reason] ?? null
}

export const MODES: Array<['' | 'watch' | 'prepare' | 'look', string]> = [['', 'As usual: it asks before it changes or sends anything'], ['watch', 'Only look and tell me'], ['prepare', 'Make drafts, send nothing'], ['look', 'Only look, and put up cards for what it finds']]
export const HAPPENS: Array<['new-file' | 'proposal-reply' | 'question' | 'event' | 'drive-file', string]> = [['new-file', 'A new file in one of my projects'], ['proposal-reply', 'An answer to a proposal'], ['question', 'Somebody asks for help in a project'], ['event', 'An event in my calendar is new, moved or cancelled'], ['drive-file', 'A new file in my Google Drive']]
