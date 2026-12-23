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
  CoworkerJob: ['goal', 'title', 'statusReason', 'answer', 'remembered', 'method', 'give', 'fields', 'brought', 'shownBy'],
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
}

/** `ends`: its words go when the person has ended it. The others are deleted when the person takes them away, or by themselves after a time. */
export const OWN: Readonly<Record<string, { ends: boolean; columns: readonly string[] }>> = {
  CoworkerMate: { ends: true, columns: ['name', 'does', 'instructions', 'firstTask'] },
  CoworkerSchedule: { ends: true, columns: ['goal', 'watch', 'state', 'openParts', 'lastFault', 'runFault'] },
  CoworkerCaller: { ends: true, columns: ['name', 'goal', 'fits', 'thing'] },
  CoworkerOwnRule: { ends: true, columns: ['place'] },
  CoworkerNote: { ends: false, columns: ['topic', 'text'] },
  CoworkerFile: { ends: false, columns: ['name', 'text'] },
  CoworkerPage: { ends: false, columns: ['now', 'before'] },
  CoworkerCue: { ends: false, columns: ['say', 'phrases'] },
  CoworkerWord: { ends: false, columns: ['word'] },
  CoworkerSound: { ends: false, columns: ['name', 'text'] },
  CoworkerComputer: { ends: true, columns: ['name', 'about'] },
  CoworkerMailStart: { ends: false, columns: ['from', 'words', 'goal'] },
  CoworkerReplyWait: { ends: true, columns: ['name', 'address', 'about', 'quote', 'sentence'] },
}

export const NO_WORDS: ReadonlyArray<{ why: string; columns: Readonly<Record<string, readonly string[]>> }> = [
  {
    why: 'the record of the firm: no line of it can ever be changed. The person is told how many lines hold it, and a note about a person never writes its words there',
    columns: { CoworkerRecord: ['event', 'summary'] },
  },
  {
    why: 'stands beside words that are listed: the note itself goes with them, and other notes, files and pages are shown by the columns above',
    columns: { CoworkerNote: ['sound', 'quote', 'useWhen', 'source', 'phrases'], CoworkerFile: ['bytes', 'notes'], CoworkerPage: ['address'] },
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
    why: 'steps shown on a computer, never what was typed. Gone after seven days, also from the job that used them',
    columns: { CoworkerShown: ['place', 'steps'] },
  },
  {
    why: 'made by an admin for the whole firm: rules, checks, connections and models. No person’s own note is told to them, and only an admin takes them back',
    columns: {
      CoworkerFirmCheck: ['name', 'kinds', 'onlyFor', 'level', 'text', 'status', 'acceptedBy'], CoworkerRule: ['kind', 'tool', 'action', 'place', 'createdBy'], CoworkerRight: ['forKind', 'what', 'except'],
      CoworkerPlugin: ['kind', 'name', 'address', 'secret', 'secretHeader', 'settings', 'actions', 'seen', 'status', 'statusReason', 'older', 'createdBy', 'notes', 'test', 'fault'],
      CoworkerCheck: ['kind', 'target', 'status', 'result'], CoworkerModel: ['name', 'remoteModel', 'address', 'keyRef', 'marks', 'settings'],
      CoworkerSignIn: ['status', 'why', 'said', 'redirectUri', 'resource', 'issuer', 'server', 'clientSecret', 'clientAuth', 'scope', 'wants', 'address', 'verifier', 'code', 'refresh', 'access'],
      CoworkerSignInClient: ['issuer', 'redirectUri', 'clientSecret', 'clientAuth', 'from'], CoworkerSite: ['site', 'rules'],
    },
  },
  {
    why: 'keys, and names of computers',
    columns: { CoworkerComputer: ['kind', 'publicKey', 'session', 'state'], CoworkerPasskey: ['name', 'publicKey'], CoworkerPasskeySetup: ['kind', 'challenge'], CoworkerStepUp: ['challenge'], CoworkerCommand: ['signature', 'status'], CoworkerCaller: ['secret', 'status', 'acceptedBy'], CoworkerJobComputer: ['kind'] },
  },
  {
    why: 'one of a few fixed words, a place in a text, a number of a step, or the id of something',
    columns: {
      CoworkerJob: ['status', 'leaseBy', 'planFirst', 'titleBy', 'without', 'goalParts'], CoworkerMessage: ['role', 'news', 'parts'], CoworkerModelCall: ['requestKey', 'status'], CoworkerRefused: ['requestKey', 'why'],
      CoworkerAction: ['requestKey', 'tool', 'action', 'risk', 'status', 'approvedBy', 'fit', 'undoes'], CoworkerCall: ['state', 'why'], CoworkerNews: ['held'], CoworkerLookOver: ['kind', 'target', 'status'], CoworkerReport: ['status'],
      CoworkerTable: ['file'], CoworkerNote: ['scope', 'kind', 'status', 'acceptedBy', 'writtenBy', 'area', 'endedBy', 'fromApps', 'onlyFor', 'saidIn'], CoworkerNoteUse: ['place', 'why'], CoworkerFile: ['source', 'type', 'sha256'],
      CoworkerCue: ['status'], CoworkerSchedule: ['kind', 'rule', 'status', 'statusReason'], CoworkerMate: ['tools'], CoworkerOwnRule: ['thing', 'acts', 'placeKind'], CoworkerOpened: ['key', 'said'], CoworkerForgotten: ['scope'], CoworkerSaidNo: ['scope'],
      CoworkerHabit: ['kind', 'place', 'status', 'drafts'], CoworkerEndedSeen: ['what'], CoworkerMemoryAsk: ['kind', 'notes', 'answer'], CoworkerDraftMark: ['place', 'how'], CoworkerBudget: ['scope', 'target'], CoworkerSwitch: ['scope', 'target', 'offBy'], CoworkerDeadlineSeen: ['step'], CoworkerSound: ['status', 'why', 'lease'],
      CoworkerMailStart: ['status', 'statusReason'], CoworkerMailSeen: ['state', 'why', 'thread'], CoworkerReplyWait: ['state', 'hint'], CoworkerMailNote: ['mark', 'state'], CoworkerMailAnswer: ['state', 'why'], CoworkerPerson: ['mailNotes', 'mailNotesWhy'],
    },
  },
]
