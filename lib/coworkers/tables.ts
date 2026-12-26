/**
 * Every table that holds something of a firm, and what happens to it when a talk is over its time, when a person leaves and
 * when the firm leaves. A new table must be added here: tests/integration/coworkers/tables.test.ts goes over the SQL files
 * and over the real database and fails for one that is missing. Nothing may be forgotten because nobody thought of it.
 */
import type { Query } from './db'

/**
 * `gone`: rows of this person go. `mine`: only the ones nobody else could read. `step`: person-leaves.ts does something of
 * its own with it. `firm`: it is work, a rule or a number of the firm, and stays. `none`: it knows no person.
 */
type OfPerson = 'gone' | 'mine' | 'step' | 'firm' | 'none'
/** `with`: the database takes it along with the talk. `gone`: deleted by the talk's number. `stays`: it is not part of the talk. `none`: it knows no talk. */
type OfTalk = 'with' | 'gone' | 'stays' | 'none'
/** `gone`: deleted when the steps are over their time. `blank`: only the words in `blanks` go, the numbers stay. */
type OfSteps = 'gone' | 'blank'

export interface TableRule {
  person: OfPerson
  talk: OfTalk
  steps?: OfSteps
  blanks?: string
  /** What a leaving firm gets of it as a file: `rows`, or why it is not in there. */
  files: 'rows' | { not: string }
  /** Columns that are never written into a file. */
  hides?: readonly string[]
  /** Only these rows go into the file. */
  only?: string
  /** Rows taken in one go. Small where one row is big. */
  bite?: number
  /** Stays when the firm is gone, with the reason. */
  kept?: string
  /** Belongs to a part of Forge that may not be here yet. */
  later?: true
}

const PRIVATE = { not: 'It belongs to one person, not to the firm.' } as const
const INSIDE = { not: 'It only helps Forge to work and says nothing about the firm.' } as const
const KEYS = { not: 'It holds keys or half-finished sign-ins.' } as const
const IN_JOBS = { not: 'It stands in the folder of its job.' } as const
const TALK = { not: 'It is a talk between one person and a coworker. The question and the answer are in the folder of the job.' } as const
const later = true as const

/** In the order in which a firm is taken away: what hangs on something else comes before it. */
export const TABLES: Readonly<Record<string, TableRule>> = {
  // What hangs on a talk.
  CoworkerMark: { person: 'firm', talk: 'with', files: TALK },
  CoworkerAside: { person: 'gone', talk: 'with', files: TALK },
  CoworkerAgain: { person: 'firm', talk: 'with', files: INSIDE },
  CoworkerForgetJob: { person: 'none', talk: 'with', files: INSIDE },
  CoworkerNoteUse: { person: 'none', talk: 'with', files: INSIDE },
  CoworkerCueTold: { person: 'none', talk: 'with', files: INSIDE },
  CoworkerJobCard: { person: 'gone', talk: 'with', files: PRIVATE },
  CoworkerPromiseLook: { person: 'gone', talk: 'with', files: INSIDE },
  CoworkerLearn: { person: 'gone', talk: 'with', files: INSIDE },
  CoworkerModelChange: { person: 'firm', talk: 'with', files: INSIDE },
  CoworkerMoneyAsk: { person: 'gone', talk: 'with', files: 'rows' },
  CoworkerCompare: { person: 'gone', talk: 'with', files: PRIVATE },
  CoworkerJobComputer: { person: 'none', talk: 'with', files: INSIDE },
  CoworkerTable: { person: 'none', talk: 'with', steps: 'gone', files: IN_JOBS, bite: 50 },
  CoworkerKeptPage: { person: 'firm', talk: 'with', steps: 'gone', files: INSIDE, bite: 50 },
  CoworkerWouldHave: { person: 'none', talk: 'with', steps: 'gone', files: INSIDE, later },
  CoworkerSkillUse: { person: 'firm', talk: 'gone', files: INSIDE },
  CoworkerMailAnswer: { person: 'gone', talk: 'with', files: PRIVATE },
  CoworkerMailNote: { person: 'gone', talk: 'with', files: PRIVATE },
  CoworkerReplyWait: { person: 'gone', talk: 'gone', files: PRIVATE },
  CoworkerDraftMark: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerOpened: { person: 'firm', talk: 'none', files: INSIDE },
  CoworkerMessage: { person: 'firm', talk: 'with', files: TALK },
  CoworkerFile: { person: 'step', talk: 'with', files: IN_JOBS, bite: 20 },
  CoworkerReport: { person: 'gone', talk: 'with', steps: 'gone', files: IN_JOBS, bite: 20 },
  CoworkerLookOver: { person: 'firm', talk: 'with', files: INSIDE },
  CoworkerLimit: { person: 'none', talk: 'with', files: TALK },
  CoworkerRefused: { person: 'none', talk: 'with', steps: 'gone', files: INSIDE },
  CoworkerKnownValue: { person: 'none', talk: 'with', steps: 'gone', files: INSIDE },
  CoworkerJobSetup: { person: 'none', talk: 'with', steps: 'gone', files: INSIDE },
  CoworkerModelCall: { person: 'step', talk: 'with', steps: 'blank', blanks: '"answer" = NULL', files: 'rows', hides: ['answer', 'requestKey', 'requestHash'] },
  CoworkerCommand: { person: 'step', talk: 'gone', steps: 'gone', files: INSIDE, bite: 100 },
  CoworkerAction: { person: 'step', talk: 'with', steps: 'gone', files: IN_JOBS },
  CoworkerJob: { person: 'step', talk: 'with', files: IN_JOBS, bite: 100 },
  CoworkerSetup: { person: 'none', talk: 'none', files: INSIDE },
  // What starts or feeds a talk.
  CoworkerCall: { person: 'step', talk: 'stays', files: { not: 'What other programs sent is kept for a month only.' } },
  CoworkerCaller: { person: 'step', talk: 'none', files: 'rows', hides: ['secret'] },
  CoworkerHappened: { person: 'none', talk: 'stays', files: INSIDE },
  CoworkerNews: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerScheduleNotes: { person: 'none', talk: 'stays', files: INSIDE },
  CoworkerDeadlineSeen: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerScheduleFile: { person: 'step', talk: 'none', files: { not: 'It stands with the repeating job. Each run has its copy in the folder of its job.' }, bite: 5 },
  CoworkerSchedule: { person: 'step', talk: 'none', files: 'rows' },
  CoworkerHandOver: { person: 'step', talk: 'none', files: INSIDE },
  CoworkerReminderDate: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerReminder: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerOffer: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerOfferKind: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerFinding: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerMailSeen: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerMailStart: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerMailLook: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerGoogleLook: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerGoogleNews: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerWeekRound: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerBoard: { person: 'gone', talk: 'none', files: 'rows' },
  // What coworkers know.
  CoworkerNote: { person: 'step', talk: 'stays', files: 'rows', only: `"scope" <> 'me' AND ("status" <> 'proposed' OR "passedOn")`, hides: ['quote'] },
  CoworkerSaidNo: { person: 'mine', talk: 'none', files: PRIVATE },
  CoworkerHabit: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerMemoryAsk: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerCue: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerEndedSeen: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerForgotten: { person: 'firm', talk: 'none', files: INSIDE },
  CoworkerMemoryKey: { person: 'none', talk: 'none', files: KEYS },
  CoworkerPage: { person: 'gone', talk: 'stays', files: PRIVATE, bite: 50 },
  CoworkerShown: { person: 'gone', talk: 'none', files: PRIVATE, bite: 50 },
  // Ready steps for a website are kept by one person for their own coworkers.
  CoworkerRecipe: { person: 'gone', talk: 'stays', files: PRIVATE },
  CoworkerSkillFile: { person: 'none', talk: 'none', files: { not: 'It stands with the skill, in the notes of the firm.' }, bite: 20 },
  CoworkerSkillVersion: { person: 'none', talk: 'stays', files: 'rows', only: `EXISTS (SELECT 1 FROM "CoworkerSkill" s WHERE s."id" = x."skillId" AND s."scope" <> 'me')` },
  CoworkerSkillTrial: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerSkill: { person: 'mine', talk: 'none', files: 'rows', only: `"scope" <> 'me'` },
  CoworkerRegisterChange: { person: 'step', talk: 'stays', files: 'rows', only: `EXISTS (SELECT 1 FROM "CoworkerRegister" s WHERE s."id" = x."registerId" AND s."scope" <> 'me')` },
  CoworkerRegisterRow: { person: 'step', talk: 'stays', files: 'rows', only: `EXISTS (SELECT 1 FROM "CoworkerRegister" s WHERE s."id" = x."registerId" AND s."scope" <> 'me')` },
  CoworkerRegister: { person: 'mine', talk: 'stays', files: 'rows', only: `"scope" <> 'me'` },
  CoworkerBook: { person: 'mine', talk: 'stays', files: INSIDE, bite: 5 },
  CoworkerSound: { person: 'gone', talk: 'none', files: PRIVATE, bite: 2 },
  CoworkerDictation: { person: 'gone', talk: 'none', files: INSIDE },
  CoworkerWord: { person: 'gone', talk: 'none', files: 'rows', only: `"userId" = ''` },
  CoworkerMateVersion: { person: 'gone', talk: 'none', files: PRIVATE },
  CoworkerMate: { person: 'step', talk: 'none', files: PRIVATE },
  CoworkerPerson: { person: 'gone', talk: 'none', files: INSIDE },
  // Devices, keys and sign-ins.
  CoworkerStepUp: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerPasskeySetup: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerPasskey: { person: 'step', talk: 'none', files: KEYS },
  CoworkerPairing: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerComputer: { person: 'step', talk: 'none', files: KEYS },
  CoworkerCheck: { person: 'firm', talk: 'none', files: INSIDE },
  CoworkerSignIn: { person: 'step', talk: 'none', files: KEYS },
  CoworkerAutodeskSignIn: { person: 'step', talk: 'none', files: KEYS },
  CoworkerAutodeskFirm: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerSiteSignIn: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerFolderFile: { person: 'gone', talk: 'none', files: PRIVATE, bite: 5 },
  CoworkerMicrosoft: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerMicrosoftFirm: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerSignInClient: { person: 'none', talk: 'none', files: KEYS },
  CoworkerPlugin: { person: 'step', talk: 'none', files: 'rows', hides: ['secret', 'secretHeader', 'settings', 'seen', 'older', 'test'] },
  // Rules, money and models of the firm.
  CoworkerOwnRule: { person: 'step', talk: 'none', files: PRIVATE },
  CoworkerRight: { person: 'step', talk: 'none', files: 'rows' },
  CoworkerRule: { person: 'step', talk: 'none', files: 'rows' },
  CoworkerFirmCheck: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerProgram: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerBudget: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerMoneyNote: { person: 'none', talk: 'none', files: INSIDE },
  CoworkerModelLook: { person: 'gone', talk: 'none', files: KEYS },
  CoworkerModelKey: { person: 'firm', talk: 'none', files: KEYS },
  CoworkerModelUse: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerModelChoice: { person: 'gone', talk: 'none', files: 'rows', only: `"userId" = '*'` },
  CoworkerModelExam: { person: 'none', talk: 'none', files: 'rows' },
  CoworkerModel: { person: 'none', talk: 'none', files: 'rows', hides: ['keyRef', 'settings'] },
  // Keeping, leaving and watching.
  CoworkerProblem: { person: 'firm', talk: 'stays', files: 'rows' },
  CoworkerRigAccess: { person: 'firm', talk: 'stays', files: 'rows' },
  CoworkerAlert: { person: 'none', talk: 'none', files: INSIDE },
  CoworkerAlertTo: { person: 'step', talk: 'none', files: 'rows' },
  CoworkerKeep: { person: 'firm', talk: 'none', files: 'rows' },
  CoworkerKeepRun: { person: 'none', talk: 'none', files: INSIDE },
  CoworkerHold: { person: 'firm', talk: 'stays', files: 'rows' },
  CoworkerRecordStart: { person: 'none', talk: 'none', files: 'rows' },
  CoworkerRecord: { person: 'firm', talk: 'stays', files: 'rows', bite: 2000 },
  CoworkerGone: { person: 'none', talk: 'none', files: INSIDE },
  CoworkerExportPart: { person: 'none', talk: 'none', files: { not: 'These are the files themselves.' }, bite: 1 },
  CoworkerSwitch: { person: 'step', talk: 'none', files: 'rows', kept: 'The firm stays switched off, so nothing can start in it.' },
  CoworkerLeaving: { person: 'firm', talk: 'none', files: INSIDE, kept: 'It says how far the deletion is. It goes with the last step.' },
  CoworkerFirmGone: { person: 'firm', talk: 'none', files: INSIDE, kept: 'It is the written confirmation.' },
}

/** Tables without a firm in them. The first three go with the row they hang on; the rest hold nothing of any firm. */
export const NO_FIRM: Readonly<Record<string, string>> = {
  CoworkerBoardCard: 'Goes with its board.', CoworkerBookPart: 'Goes with its book.', CoworkerSoundPiece: 'Goes with its recording.',
  CoworkerSite: 'What public websites allow. No firm and no person.', CoworkerAlive: 'When a worker was last alive.', CoworkerWorker: 'When a worker was last alive, and its version.',
  CoworkerBeat: 'How far the book outside the database is.', CoworkerFault: 'How often a part of Forge failed. Only the name of the part and the kind of fault.',
}

export interface Present { name: string; columns: ReadonlySet<string> }
/** The tables of coworkers that this database really has. */
export async function presentTables(q: Query): Promise<ReadonlyMap<string, Present>> {
  const rows = await q<{ t: string; c: string }>(`SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name LIKE 'Coworker%'`)
  const out = new Map<string, { name: string; columns: Set<string> }>()
  for (const { t, c } of rows) out.set(t, { name: t, columns: (out.get(t)?.columns ?? new Set<string>()).add(c) })
  return out
}
/** Names come from the list above, never from outside. */
export const quoted = (name: string): string => { if (!/^[A-Za-z]{1,60}$/.test(name)) throw new Error('not a table'); return `"${name}"` }
export const BITE = 500

/** Tables of the list that are here, with their rule. */
export const here = (present: ReadonlyMap<string, Present>, which: (r: TableRule) => boolean): Array<[string, TableRule]> => Object.entries(TABLES).filter(([name, r]) => present.has(name) && which(r))
