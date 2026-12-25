import { MICROSOFT_WORDS } from '@/lib/coworkers/microsoft-parts'

/** Words for what the newer parts can answer. An unknown word shows as the page's own "something went wrong". */
export const NO_MAIL: Record<string, string> = {
  restored: 'An older copy of Forge was put back. Look at this rule, and turn it on if you still want it.',
  'google-does-not-allow-this': 'Google does not allow Forge to see your mail. Connect it again and allow it.', 'google-mail-not-connected': 'Your Google mail is not connected.', 'google-connect-again': 'Your Google mail must be connected again.',
  'too-many-jobs': 'You have 20 jobs open.', 'closed-for-you': 'An admin has closed this for you.', 'switched-off': 'An admin has turned this off.', 'person-left': 'It is paused.', 'no-such-coworker': 'That coworker is gone.', 'no-such-model': 'Its AI model is gone.', 'no-such-project': 'You are not on that project any more.',
}
export const REASONS: Record<string, string> = {
  ...MICROSOFT_WORDS,
  // The person's PC and files.
  'pc-is-locked': 'The screen of that PC is locked.', 'windows-asks-something': 'Windows is asking something on that PC. Answer it there first.', 'paused-by-person': 'Forge Helper is paused on that PC.', 'stopped-by-person': 'You stopped this on the PC.', 'person-took-over': 'You were using that program, so the coworker let go.',
  'computer-not-connected': 'That computer is off or not connected.', 'which-computer': 'Several computers are on. Say which one to use.', 'helper-too-old': 'Forge Helper on that PC has to be updated.', 'no-copy-possible': 'No copy of the old version could be kept, so nothing was written over.', 'too-big-to-keep-a-copy': 'No copy of the old version could be kept, so nothing was written over.',
  'kept-closed': 'Files with keys or passwords, and hidden ones, are kept closed. No coworker opens them.',
  'file-changed': 'Somebody changed that file in the meantime.', 'private-window': 'That window is private. Forge does not look at it.', 'no-model-here-can-see-pictures': 'No model that can see pictures is set up.', 'changed-since': 'Somebody changed it since. Nothing was taken back.', 'folder-not-empty': 'That folder has files in it now, so it stays.', 'a-yes-is-still-open': 'Answer the open card first. It is for the other computer.',
  // Recordings and words.
  'recording-too-big': 'Too big. 60 MB is the most for a recording.', 'not-a-recording': 'This is not a sound file Forge can read.', 'too-many-recordings': 'Three recordings are being written down already.', 'not-readable': 'This recording cannot be read.', 'took-too-long': 'It took too long, and the recording was deleted.', 'not-a-word': 'This is not a name or word.', 'too-many-words': 'The list is full.', 'admins-only': 'Only an admin can do this for the whole company.',
  // Repeating jobs, reminders and what is watched.
  'only-by-itself': 'This one only runs by itself.', 'already-running': 'It is running already.', 'is-a-watch': 'This cannot be changed. Remove it and make it again.', 'only-its-time': 'Only its time can be changed.', 'changed-meanwhile': 'This was changed in the meantime. Nothing was overwritten.',
  'in-the-past': 'That day has already passed.', 'all-in-the-past': 'These days have already passed.', 'not-a-day': 'There is no such day.', 'too-many-dates': 'Too many dates for one reminder.', 'last-one': 'This is your only device. An admin can take it off.', 'not-your-own': 'Your own devices are under Devices.', 'too-many-reminders': 'You have as many reminders as you can have. Remove one first.',
  // Emails and calls that begin jobs.
  'needs-a-new-key': 'Its old key no longer works. Make a new key first.', 'paused-by-an-admin': 'An admin paused this. Only an admin can switch it on again.',
  'not-an-address': 'This is not an email address.', 'anybody-could-write': 'Anybody can have an address there. Name one person instead.', 'your-own-address': 'This is your own address.', 'needs-our-own-model': 'This needs an AI model in our own office.', 'too-many': 'You have as many of these as you can have. Remove one first.',
  // Offers, skills, documents and boards.
  'choose-a-project': 'Choose a project first.', 'cannot-yet': 'This does not work yet.', 'not-tried-yet': 'It was not tried yet.', 'trial-is-running': 'The trial is still running.', 'trial-did-not-work': 'The trial did not work.', 'no-job-fits': 'None of your last jobs fits. Use it once in a job.', 'no-such-version': 'That version is no longer here.', 'too-many-skill-files': 'A skill can have five files.',
  'steps-gone': 'The steps of this talk were deleted after their time, so it cannot go on. Start a new job.', restoring: 'An older copy of Forge is being put right. Try again in a few minutes.', 'firm-leaves': 'Everything of your company is being deleted, so nothing new is taken.',
  'no-such-computer': 'This computer is no longer joined.', 'connect-again': 'The sign-in has ended. Sign in again.', 'no-voice': 'There is no speech program here yet.', 'memory-is-off': 'An admin has turned remembering off.',
  'nothing-chosen': 'Choose at least one.', 'different-jobs': 'These belong to different jobs. Answer them one by one.', 'already-watched': 'This is being watched already.', 'too-many-watches': 'You watch as many as you can. Stop one first.', 'no-such-day': 'There is no such day.',
  'too-many-phrases': 'At most 8 lines of what people say.', 'has-blanks': 'This skill asks for details first, so it can only be tried in a real job.', 'not-a-pack': 'This file holds no skills.', 'nothing-in-it': 'This file holds no skills.', 'too-many-skills': 'At most 50 skills at once.',
  'no-such-file': 'This file is no longer here.', 'no-words-in-it': 'This file has no words Forge can read, only pictures.', 'others-need-it': 'Other cards wait for this one. Change them first.', 'cards-wait-for-each-other': 'These cards wait for each other.', 'not-now': 'This cannot be done now.', 'too-many-cards': 'A board can have no more cards.', 'no-such-card': 'This card is no longer here.',
  'not-failed': 'This job did not fail.', 'not-finished': 'This job is not finished yet.', 'values-missing': 'These are still empty', 'old-value-left': 'These old words would still stand in it', 'blanks-open': 'Something in this skill is still empty',
  // Rules, rights and checks.
  'bad-place': 'Choose the project or folder again.', 'too-many-checks': 'Your company has as many checks as it can have.', 'hidden-letters': 'This holds letters nobody can see. Type it again.', 'bad-test': 'These details do not fit the action.', 'bad-days': 'Choose at most 400 days, and the first day before the last.',
  // Going on when something comes, times and money of a run, checks for one client, blanks with a kind.
  'only-an-admin-sees-proposals': 'Only an admin sees proposals.', 'too-soon': 'That is too soon. Choose a later time.', 'too-late': 'That is too far away. Sixty days is the most.', 'cannot-read-the-time': 'Forge cannot read this time. Choose a day again.', 'ten-are-open': 'Ten talks are waiting already. Call one off first.',
  'not-late': 'It is not late yet.', 'which-folder': 'There is more than one folder with this name, or it is not of your company. Press the one you mean.', 'no-such-folder': 'There is no folder with this name in your Google Drive.', 'google-drive-not-connected': 'Your Google Drive is not connected. Connect Google in your profile first.',
  'twenty-today': 'Enough for today. Try again tomorrow.', 'name-not-in-the-sentence': 'Write the name as it is in your sentence.', 'subject-not-in-the-sentence': 'Write what it is about as it is in your sentence.', 'no-such-answer': 'This answer is no longer waited for.', 'talk-is-gone-by-then': 'Your company deletes old talks before that day. Choose an earlier one.',
  'no-such-client': 'This client is not in your projects.', 'project-or-client': 'Choose a project or a client, not both.', 'blank-does-not-fit': 'This does not fit', 'value-does-not-fit': 'This does not fit', 'needs-senior': 'Only an admin or the project lead can do this.',
  // What is remembered.
  'no-room': 'What every job reads is full. Shorten it, or take another one out.', 'one-like-it': 'There is one like it already.', 'too-personal': 'Private things are not kept for a project or the company.', 'name-is-taken': 'Another note has this name now. Change that one first.', 'already-over': 'That day has already passed.',
  // The coworker's own browser.
  'no-page-open': 'The page is closed.', 'not-your-turn': 'The coworker still has the browser.', 'own-browser-away': 'The coworker’s browser does not answer just now.', 'own-browser-broken': 'The coworker’s browser does not answer just now.', 'browser-stopped': 'The coworker’s browser does not answer just now.', 'browsers-busy': 'All browsers are in use. The coworker tries again.',
  // Autodesk.
  'autodesk-not-set-up': 'Autodesk is not set up in Forge yet. Whoever runs Forge has to register it there first.', 'autodesk-off': 'An admin has not turned on Autodesk for your company.', 'autodesk-refused': 'Autodesk did not agree to the sign-in.', 'autodesk-wrong-answer': 'The answer did not belong to this sign-in, so nothing was taken over. Begin again.',
  'autodesk-too-late': 'The sign-in took too long. Begin again.', 'autodesk-cut-off': 'The sign-in was cut off. Begin again.', 'autodesk-signed-out': 'Autodesk was turned off in the meantime.',
  // Setting something up.
  'office-not-working': 'The program for documents does not run. Ask whoever runs Forge.',
}
