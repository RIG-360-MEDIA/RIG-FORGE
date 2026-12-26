/**
 * Every place in the database that can hold words, and what becomes of them when somebody has a thing forgotten. A new
 * table or column that stands in none of these lists makes a test fail (memory-stored-pg.test.ts). Then decide:
 *   WIPED      it belongs to a job: add it to `wipeStored` in memory-stored.ts (or to memory-wipe.ts), and to `storedIn`
 *              so that the job is found by it. The test puts words in every one of these and looks whether they go.
 *   OWN        the person made it and can still open it: add it to `stillKept` or `placesOf`, so that they are told.
 *              When they can end it without taking it out of the database, also to `wipeEnded`.
 *   NO_WORDS   it cannot hold what a person said. Say why.
 * Columns called `id`, or ending in Id or Hash, are left out by their name.
 */
export const WIPED: Readonly<Record<string, readonly string[]>> = {
  CoworkerJob: ['goal', 'title', 'statusReason', 'answer', 'remembered', 'method', 'give', 'fields', 'brought', 'shownBy', 'offered', 'books', 'standing', 'handOn', 'registers'],
  CoworkerMessage: ['text', 'drops', 'extra', 'aloud'],
  CoworkerAction: ['args', 'summary', 'reason', 'result', 'words', 'fitWhy', 'cover', 'nowhere', 'proof', 'wayBack', 'notes'],
  CoworkerModelCall: ['answer', 'reason'],
  CoworkerRefused: ['message'],
  CoworkerSetup: ['setup'],
  CoworkerLimit: ['quote'],
  CoworkerCommand: ['body', 'result'],
  CoworkerJobCard: ['card', 'sound'],
  CoworkerKeptPage: ['asked', 'address', 'title', 'text', 'links', 'notes'],
  CoworkerNews: ['body', 'line'],
  CoworkerCall: ['body', 'thing'],
  CoworkerLookOver: ['name', 'result'],
  CoworkerReport: ['bytes'],
  CoworkerTable: ['name', 'columns', 'rows', 'notes'],
  CoworkerMailSeen: ['from', 'subject'],
  CoworkerMailAnswer: ['from'],
  CoworkerHabit: ['before', 'after', 'same'],
  CoworkerOffer: ['source', 'sourceLine', 'title', 'why', 'body', 'words'],
  CoworkerScheduleNotes: ['text'],
  CoworkerAgain: ['why'],
  CoworkerMoneyAsk: ['words'],
  CoworkerCompare: ['question'],
  CoworkerSkillTrial: ['chosen'],
  CoworkerAside: ['question', 'answer'],
  CoworkerMark: ['words'],
  CoworkerProblem: ['sent', 'reply'],
  CoworkerHold: ['why'],
}

/** `ends`: its words go when the person has ended it. The others are deleted when the person takes them away, or by themselves after a time. */
export const OWN: Readonly<Record<string, { ends: boolean; columns: readonly string[] }>> = {
  CoworkerMate: { ends: true, columns: ['name', 'does', 'instructions', 'firstTask'] },
  CoworkerSchedule: { ends: true, columns: ['goal', 'watch', 'state', 'openParts', 'lastFault', 'runFault', 'doneWhen', 'notes', 'driveFolder', 'driveFolderOwner'] },
  CoworkerCaller: { ends: true, columns: ['name', 'goal', 'fits', 'thing'] },
  CoworkerOwnRule: { ends: true, columns: ['place'] },
  CoworkerNote: { ends: false, columns: ['topic', 'text', 'useWhen', 'says', 'why'] },
  CoworkerFile: { ends: false, columns: ['name', 'text'] },
  CoworkerPage: { ends: false, columns: ['now', 'before'] },
  CoworkerCue: { ends: false, columns: ['say', 'phrases'] },
  CoworkerWord: { ends: false, columns: ['word'] },
  CoworkerSound: { ends: false, columns: ['name', 'text'] },
  CoworkerComputer: { ends: true, columns: ['name', 'about'] },
  CoworkerMailStart: { ends: false, columns: ['from', 'words', 'goal'] },
  CoworkerReplyWait: { ends: true, columns: ['name', 'address', 'about', 'quote', 'sentence'] },
  CoworkerSkill: { ends: false, columns: ['topic', 'says'] },
  CoworkerSkillVersion: { ends: false, columns: ['name', 'useWhen', 'steps', 'says', 'why'] },
  CoworkerSkillFile: { ends: false, columns: ['name'] },
  CoworkerBook: { ends: false, columns: ['name', 'useWhen', 'fileName', 'why'] },
  CoworkerBookPart: { ends: false, columns: ['chapter', 'text', 'about', 'points'] },
  CoworkerBoard: { ends: true, columns: ['goal', 'doneWhen'] },
  CoworkerBoardCard: { ends: true, columns: ['title', 'task', 'why', 'note'] },
  CoworkerReminder: { ends: true, columns: ['title', 'draft', 'waitPerson', 'waitSubject'] },
  CoworkerReminderDate: { ends: true, columns: ['what', 'quote', 'changeQuote'] },
  CoworkerScheduleFile: { ends: true, columns: ['name'] },
  CoworkerRecipe: { ends: false, columns: ['site', 'name', 'steps', 'inputs'] },
  CoworkerSiteSignIn: { ends: false, columns: ['site'] },
  CoworkerFolderFile: { ends: false, columns: ['name'] },
  CoworkerRegister: { ends: false, columns: ['name', 'nameKey', 'columns'] },
  CoworkerRegisterRow: { ends: false, columns: ['cells'] },
  CoworkerMateVersion: { ends: true, columns: ['name', 'does', 'instructions'] },
}

/** The older values of a list that lives on: the words are taken out with every forgetting, and out of what comes later (register-forget.ts). */
export const HISTORY: Readonly<Record<string, readonly string[]>> = { CoworkerRegisterRow: ['source', 'changedSource'], CoworkerRegisterChange: ['before', 'source'] }

/** Deleted at once with every forgetting, whatever stands in it. It lives ten minutes at the most in any case. */
export const AT_ONCE: Readonly<Record<string, readonly string[]>> = { CoworkerDictation: ['spoken', 'tidy'] }

export const NO_WORDS: ReadonlyArray<{ why: string; columns: Readonly<Record<string, readonly string[]>> }> = [
  {
    why: 'the record of the firm: no line of it can ever be changed. The person is told how many lines hold it, and a note about a person never writes its words there',
    columns: { CoworkerRecord: ['event', 'summary'] },
  },
  {
    why: 'stands beside words that are listed: the note itself goes with them, and other notes, files and pages are shown by the columns above',
    columns: { CoworkerNote: ['sound', 'quote', 'source', 'phrases'], CoworkerFile: ['bytes', 'notes'], CoworkerPage: ['address'] },
  },
  {
    why: 'keyed sums of what was forgotten or refused, never the words themselves',
    columns: { CoworkerForgotten: ['subject', 'values', 'rare', 'words', 'sources'], CoworkerSaidNo: ['words', 'figures'], CoworkerMemoryKey: ['secret'], CoworkerAction: ['asked', 'sameAs', 'toWhom'] },
  },
  {
    why: 'the sound of a recording: it is deleted when it is written down, and after a day in any case',
    columns: { CoworkerSoundPiece: ['bytes'] },
  },
  {
    why: 'a file that goes with a skill: it is not opened to look for words. The skill is shown, and deleting it deletes the file',
    columns: { CoworkerSkillFile: ['bytes'] },
  },
  {
    why: 'a file of a repeating job: it is shown by its name, and by what a run read out of its copy. It is deleted with the job',
    columns: { CoworkerScheduleFile: ['bytes'] },
  },
  {
    why: 'a file in the lasting folder: it is shown by its name, and by what a job read out of a copy. The person deletes it on their page',
    columns: { CoworkerFolderFile: ['bytes'] },
  },
  {
    why: 'a sign-in for a website, locked with the key of the installation. It is shown by its website and goes after 30 days',
    columns: { CoworkerSiteSignIn: ['locked'] },
  },
  {
    why: 'a sign-in to Microsoft: the keys are locked, the account is the address of the person themselves, the rest are fixed words of the program. It goes when the person signs out',
    columns: { CoworkerMicrosoft: ['account', 'parts', 'granted', 'refresh', 'access', 'why', 'ask', 'askParts', 'askState', 'askVerifier', 'askCode', 'askReturn'], CoworkerMicrosoftFirm: ['byUserId'] },
  },
  {
    why: 'a fixed sentence of the program about a model, with the name of the model in it',
    columns: { CoworkerJob: ['modelWhy', 'stands'], CoworkerModelChange: ['why'] },
  },
  {
    why: 'repeats for some days what stands elsewhere: the list of the week, and what Google had to tell. The words go in the same moment the person has them forgotten: its own test below says so',
    columns: { CoworkerWeekRound: ['lines'], CoworkerGoogleNews: ['line', 'place'], CoworkerGoogleLook: ['events'] },
  },
  {
    why: 'steps shown on a computer, never what was typed. Gone after seven days, also from the job that used them',
    columns: { CoworkerShown: ['place', 'steps'] },
  },
  {
    why: 'made by an admin for the whole firm: rules, checks, connections and models. No person’s own note is told to them, and only an admin takes them back',
    columns: {
      CoworkerFirmCheck: ['name', 'kinds', 'onlyFor', 'level', 'text', 'status', 'acceptedBy'], CoworkerProgram: ['name', 'path', 'signer'], CoworkerRule: ['kind', 'tool', 'action', 'place', 'createdBy'], CoworkerRight: ['forKind', 'what', 'except'],
      CoworkerPlugin: ['kind', 'name', 'address', 'secret', 'secretHeader', 'settings', 'actions', 'seen', 'status', 'statusReason', 'older', 'createdBy', 'notes', 'test', 'fault'],
      CoworkerCheck: ['kind', 'target', 'status', 'result'], CoworkerModel: ['name', 'remoteModel', 'address', 'keyRef', 'marks', 'settings', 'service', 'addedBy'],
      CoworkerModelKey: ['secret', 'setBy'], CoworkerModelUse: ['roles', 'people', 'setBy'], CoworkerModelExam: ['mark', 'exam', 'score'], CoworkerModelLook: ['service', 'address', 'secret', 'state', 'why', 'models'],
      CoworkerSignIn: ['status', 'why', 'said', 'redirectUri', 'resource', 'issuer', 'server', 'clientSecret', 'clientAuth', 'scope', 'wants', 'address', 'verifier', 'code', 'refresh', 'access'],
      CoworkerAutodeskSignIn: ['status', 'why', 'said', 'account', 'redirectUri', 'verifier', 'code', 'access', 'refresh'], CoworkerSignInClient: ['issuer', 'redirectUri', 'clientSecret', 'clientAuth', 'from'], CoworkerSite: ['site', 'rules'],
    },
  },
  {
    why: 'who did what, when and how far, in ids, numbers and a few fixed words: keeping times, holds, leaving, alerts, faults, and the list of what is gone',
    columns: {
      CoworkerKeep: ['changedBy'], CoworkerHold: ['scope', 'target', 'endedBy'], CoworkerLeaving: ['kind', 'status', 'plan', 'counts', 'place', 'stuck', 'confirmedBy'], CoworkerGone: ['kind', 'ref'], CoworkerBeat: ['restorePlace'], CoworkerWorker: ['version'],
      CoworkerFault: ['part', 'kind'], CoworkerAlert: ['kind', 'target', 'toldTo'], CoworkerProblem: ['status'], CoworkerHandOver: ['status'],
    },
  },
  {
    why: 'written by an admin when they let RIG look at one job: their own reason, for the firm to check later',
    columns: { CoworkerRigAccess: ['why'] },
  },
  {
    why: 'the firm’s work, offered to a colleague when somebody left. It is empty once they answered or its time is over',
    columns: { CoworkerHandOver: ['job'] },
  },
  {
    why: 'the files of a firm that leaves, and the written confirmation. The files go with the firm',
    columns: { CoworkerExportPart: ['what', 'bytes', 'sha256'], CoworkerFirmGone: ['firm', 'byName', 'counts'] },
  },
  {
    why: 'keys, and names of computers',
    columns: { CoworkerComputer: ['kind', 'publicKey', 'session', 'state'], CoworkerPasskey: ['name', 'publicKey'], CoworkerPasskeySetup: ['kind', 'challenge'], CoworkerStepUp: ['challenge'], CoworkerCommand: ['signature', 'status'], CoworkerCaller: ['secret', 'status', 'acceptedBy', 'pausedBy'], CoworkerJobComputer: ['kind'] },
  },
  {
    why: 'one of a few fixed words, a place in a text, a number of a step, or the id of something',
    columns: {
      CoworkerJob: ['status', 'leaseBy', 'planFirst', 'titleBy', 'without', 'goalParts', 'modelBy', 'modelBefore', 'outcome', 'mode', 'engineVersion'], CoworkerWouldHave: ['step', 'rule', 'would'], CoworkerDictation: ['status'], CoworkerRecipe: ['status'], CoworkerRegister: ['scope', 'owner', 'state', 'usedBy'], CoworkerRegisterRow: ['state'], CoworkerRegisterChange: ['kind', 'stateBefore'], CoworkerScheduleFile: ['type', 'sha256'], CoworkerMessage: ['role', 'news', 'parts'], CoworkerModelCall: ['requestKey', 'status', 'fill'], CoworkerRefused: ['requestKey', 'why'],
      CoworkerAction: ['requestKey', 'tool', 'action', 'risk', 'status', 'approvedBy', 'fit', 'undoes', 'edited', 'insteadOf'], CoworkerCall: ['state', 'why'], CoworkerNews: ['held'], CoworkerLookOver: ['kind', 'target', 'status'], CoworkerReport: ['status'],
      CoworkerFolderFile: ['type', 'sha256', 'by'], CoworkerTable: ['file'], CoworkerNote: ['scope', 'kind', 'status', 'acceptedBy', 'writtenBy', 'area', 'endedBy', 'fromApps', 'onlyFor', 'saidIn'], CoworkerNoteUse: ['place', 'why'], CoworkerFile: ['source', 'type', 'sha256', 'whyNoText', 'scheduleFile'],
      CoworkerCue: ['status'], CoworkerSchedule: ['kind', 'rule', 'status', 'statusReason', 'mode', 'endsOn', 'quietFrom', 'quietTo', 'onlyIf', 'tryUntil', 'byHand', 'toldWaiting', 'driveFolderId'], CoworkerMate: ['tools'], CoworkerOwnRule: ['thing', 'acts', 'placeKind'], CoworkerOpened: ['key', 'said'], CoworkerForgotten: ['scope'], CoworkerSaidNo: ['scope'],
      CoworkerHabit: ['kind', 'place', 'status', 'drafts'], CoworkerEndedSeen: ['what'], CoworkerMemoryAsk: ['kind', 'notes', 'answer'], CoworkerDraftMark: ['place', 'how'], CoworkerBudget: ['scope', 'target', 'setBy'], CoworkerSwitch: ['scope', 'target', 'offBy'], CoworkerDeadlineSeen: ['step'], CoworkerSound: ['status', 'why', 'lease'],
      CoworkerMailStart: ['status', 'statusReason'], CoworkerMailSeen: ['state', 'why', 'thread'], CoworkerReplyWait: ['state', 'hint'], CoworkerMailNote: ['mark', 'state'], CoworkerMailAnswer: ['state', 'why'], CoworkerPerson: ['mailNotes', 'mailNotesWhy', 'notices'],
      CoworkerSkill: ['scope', 'state'], CoworkerSkillVersion: ['by'], CoworkerSkillFile: ['type', 'sha256', 'by'], CoworkerSkillUse: ['how', 'ended'], CoworkerSkillTrial: ['pairs'], CoworkerBook: ['scope', 'state'], CoworkerBookPart: ['state'],
      CoworkerOffer: ['kind', 'status'], CoworkerOfferKind: ['kind', 'offWhy'], CoworkerAgain: ['status', 'on'], CoworkerWeekRound: ['week', 'said'], CoworkerGoogleNews: ['key', 'kind', 'ref', 'placeId'], CoworkerGoogleLook: ['trouble'], CoworkerBoard: ['state'], CoworkerBoardCard: ['needs', 'notBefore', 'state'], CoworkerReminderDate: ['on', 'time', 'state', 'movedFrom', 'was'],
      CoworkerAlive: ['worker'], CoworkerFinding: ['kind', 'about'], CoworkerHappened: ['key'], CoworkerModelChoice: ['target', 'setBy'], CoworkerModelChange: ['before', 'state', 'requestKey'], CoworkerMoneyAsk: ['scope', 'state', 'answeredBy'], CoworkerMoneyNote: ['scope', 'target', 'period'],
      CoworkerCompare: ['leftModel', 'rightModel', 'leftJob', 'rightJob', 'pick'], CoworkerAside: ['status'], CoworkerMark: ['why'], CoworkerMateVersion: ['tools'],
    },
  },
]
