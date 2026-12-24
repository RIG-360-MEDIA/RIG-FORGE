/** Words for what the newer parts can answer. An unknown word shows as the page's own "something went wrong". */
export const NO_MAIL: Record<string, string> = {
  'google-does-not-allow-this': 'Google does not allow Forge to see your mail. Connect it again and allow it.', 'google-mail-not-connected': 'Your Google mail is not connected.', 'google-connect-again': 'Your Google mail must be connected again.',
  'too-many-jobs': 'You have 20 jobs open.', 'closed-for-you': 'An admin has closed this for you.', 'switched-off': 'An admin has turned this off.', 'person-left': 'It is paused.', 'no-such-coworker': 'That coworker is gone.', 'no-such-model': 'Its AI model is gone.', 'no-such-project': 'You are not on that project any more.',
}
export const REASONS: Record<string, string> = {
  // The person's PC and files.
  'pc-is-locked': 'The screen of that PC is locked.', 'windows-asks-something': 'Windows is asking something on that PC. Answer it there first.', 'paused-by-person': 'Forge Helper is paused on that PC.', 'stopped-by-person': 'You stopped this on the PC.', 'person-took-over': 'You were using that program, so the coworker let go.',
  'computer-not-connected': 'That computer is off or not connected.', 'which-computer': 'Several computers are on. Say which one to use.', 'helper-too-old': 'Forge Helper on that PC has to be updated.', 'no-copy-possible': 'No copy of the old version could be kept, so nothing was written over.', 'too-big-to-keep-a-copy': 'No copy of the old version could be kept, so nothing was written over.',
  'file-changed': 'Somebody changed that file in the meantime.', 'private-window': 'That window is private. Forge takes no picture of it.', 'no-model-here-can-see-pictures': 'No model that can see pictures is set up.', 'changed-since': 'Somebody changed it since. Nothing was taken back.', 'folder-not-empty': 'That folder has files in it now, so it stays.', 'a-yes-is-still-open': 'Answer the open card first. It is for the other computer.',
  // Recordings and words.
  'recording-too-big': 'Too big. 60 MB is the most for a recording.', 'not-a-recording': 'This is not a sound file Forge can read.', 'too-many-recordings': 'Three recordings are being written down already.', 'not-readable': 'This recording cannot be read.', 'took-too-long': 'It took too long, and the recording was deleted.', 'not-a-word': 'This is not a name or word.', 'too-many-words': 'The list is full.', 'admins-only': 'Only an admin can do this for the whole company.',
  // Repeating jobs, reminders and what is watched.
  'only-by-itself': 'This one only runs by itself.', 'already-running': 'It is running already.', 'is-a-watch': 'This cannot be changed. Remove it and make it again.', 'only-its-time': 'Only its time can be changed.', 'changed-meanwhile': 'This was changed in the meantime. Nothing was overwritten.',
  'in-the-past': 'That day has already passed.', 'all-in-the-past': 'These days have already passed.', 'not-a-day': 'There is no such day.', 'too-many-dates': 'Too many dates for one reminder.', 'too-many-reminders': 'You have as many reminders as you can have. Remove one first.',
  // Emails and calls that begin jobs.
  'not-an-address': 'This is not an email address.', 'anybody-could-write': 'Anybody can have an address there. Name one person instead.', 'your-own-address': 'This is your own address.', 'needs-our-own-model': 'This needs an AI model in our own office.', 'too-many': 'You have as many of these as you can have. Remove one first.',
  // Offers, skills, documents and boards.
  'choose-a-project': 'Choose a project first.', 'cannot-yet': 'This does not work yet.', 'not-tried-yet': 'It was not tried yet.', 'trial-is-running': 'The trial is still running.', 'trial-did-not-work': 'The trial did not work.', 'no-job-fits': 'None of your last jobs fits. Use it once in a job.', 'no-such-version': 'That version is no longer here.', 'too-many-skill-files': 'A skill can have five files.',
  'has-blanks': 'This skill asks for details first, so it can only be tried in a real job.', 'not-a-pack': 'This file holds no skills.', 'nothing-in-it': 'This file holds no skills.', 'too-many-skills': 'At most 50 skills at once.',
  'no-such-file': 'This file is no longer here.', 'no-words-in-it': 'This file has no words Forge can read, only pictures.', 'others-need-it': 'Other cards wait for this one. Change them first.', 'cards-wait-for-each-other': 'These cards wait for each other.', 'not-now': 'This cannot be done now.', 'too-many-cards': 'A board can have no more cards.', 'no-such-card': 'This card is no longer here.',
  'not-failed': 'This job did not fail.', 'not-finished': 'This job is not finished yet.', 'values-missing': 'These are still empty', 'old-value-left': 'These old words would still stand in it', 'blanks-open': 'Something in this skill is still empty',
  // Rules, rights and checks.
  'bad-place': 'Choose the project or folder again.', 'too-many-checks': 'Your company has as many checks as it can have.', 'hidden-letters': 'This holds letters nobody can see. Type it again.', 'bad-test': 'These details do not fit the action.', 'bad-days': 'Choose at most 400 days, and the first day before the last.',
  // Setting something up.
  'office-not-working': 'The program for documents does not run. Ask whoever runs Forge.',
}
