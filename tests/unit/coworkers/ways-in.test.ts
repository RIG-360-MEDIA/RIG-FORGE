// Something a person can do counts only when they can reach it. This reads the source from the page's routes and from the
// worker onwards; a function for a person that neither reaches was built for nobody.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const LIB = 'lib/coworkers'
/** One top-level thing, or one method of a class. */
interface Node { id: string; file: string; name: string; takesWho: boolean; exported: boolean; uses: Set<string>; props: Set<string>; owner?: string }
interface Source { nodes: Node[]; imports: Map<string, string>; /** `import * as board`: where `board.something` lies. */ whole: Map<string, string>; /** Loaded while running: `import('./x')`. */ late: string[]; all: { uses: Set<string>; props: Set<string> } }

const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [])) : [])

function names(n: ts.Node): { uses: Set<string>; props: Set<string> } {
  const [uses, props] = [new Set<string>(), new Set<string>()]
  const visit = (x: ts.Node): void => {
    if (ts.isTypeNode(x) || ts.isInterfaceDeclaration(x) || ts.isTypeAliasDeclaration(x)) return
    if (ts.isIdentifier(x)) (ts.isPropertyAccessExpression(x.parent) && x.parent.name === x ? props : uses).add(x.text)
    if (ts.isPropertyAccessExpression(x) && ts.isIdentifier(x.expression)) uses.add(`${x.expression.text}.${x.name.text}`)
    ts.forEachChild(x, visit)
  }
  visit(n)
  return { uses, props }
}
const who = (ps: ts.NodeArray<ts.ParameterDeclaration> | undefined): boolean => (ps ?? []).some((p) => ts.isIdentifier(p.name) && p.name.text === 'who')

function parse(file: string, text = readFileSync(file, 'utf8')): Source {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const [nodes, imports, whole] = [[] as Node[], new Map<string, string>(), new Map<string, string>()]
  const late = [...text.matchAll(/\bimport\('(\.[^']+)'\)/g)].map((m) => path.posix.normalize(`${path.posix.dirname(file)}/${m[1]}.ts`))
  const add = (name: string, body: ts.Node, takesWho: boolean, exported: boolean, owner?: string): void => { nodes.push({ id: `${file}#${owner ? `${owner}.` : ''}${name}`, file, name, takesWho, exported, owner, ...names(body) }) }
  const out = (n: ts.Node): boolean => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  for (const s of src.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && !s.importClause?.isTypeOnly) {
      const from = s.moduleSpecifier.text
      const to = from.startsWith('@/lib/coworkers/') ? `${LIB}/${from.slice(16)}.ts` : from.startsWith('.') ? path.posix.normalize(`${path.posix.dirname(file)}/${from}.ts`) : null
      const named = s.importClause?.namedBindings
      if (to && named && ts.isNamespaceImport(named)) whole.set(named.name.text, to)
      if (to && named && ts.isNamedImports(named)) for (const e of named.elements) if (!e.isTypeOnly) imports.set(e.name.text, `${to}#${(e.propertyName ?? e.name).text}`)
    } else if (ts.isFunctionDeclaration(s) && s.name) add(s.name.text, s, who(s.parameters), out(s))
    else if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) { if (ts.isIdentifier(d.name)) add(d.name.text, d, d.initializer !== undefined && ts.isArrowFunction(d.initializer) && who(d.initializer.parameters), out(s)) }
    else if (ts.isClassDeclaration(s) && s.name) {
      const methods = s.members.filter(ts.isMethodDeclaration)
      // The class itself holds everything but its methods: those are reached one by one.
      nodes.push({ id: `${file}#${s.name.text}`, file, name: s.name.text, takesWho: false, exported: out(s), uses: new Set(s.members.filter((m) => !ts.isMethodDeclaration(m)).flatMap((m) => [...names(m).uses])), props: new Set() })
      for (const m of methods) if (ts.isIdentifier(m.name)) add(m.name.text, m, who(m.parameters), out(s) && !(ts.getModifiers(m) ?? []).some((x) => x.kind === ts.SyntaxKind.PrivateKeyword), s.name.text)
    }
  }
  return { nodes, imports, whole, late, all: names(src) }
}

/** Everything that can run when it begins in these files. */
function reached(starts: readonly string[], lib: ReadonlyMap<string, Source>): Set<string> {
  const byId = new Map([...lib.values()].flatMap((s) => s.nodes.map((n) => [n.id, n] as const)))
  const [seen, props, open] = [new Set<string>(), new Set<string>(), [] as string[]]
  const use = (s: Source, file: string, n: { uses: Set<string>; props: Set<string> }): void => {
    for (const p of n.props) props.add(p)
    for (const u of n.uses) for (const id of [s.imports.get(u), u.includes('.') ? `${s.whole.get(u.split('.')[0]!)}#${u.split('.')[1]}` : undefined, `${file}#${u}`, ...s.late.map((f) => `${f}#${u}`)]) if (id && byId.has(id) && !seen.has(id)) { seen.add(id); open.push(id) }
  }
  for (const f of starts) { const s = parse(f); use(s, f, s.all) }
  for (let before = -1; before !== seen.size;) {
    before = seen.size
    for (let id = open.pop(); id; id = open.pop()) { const n = byId.get(id)!; use(lib.get(n.file)!, n.file, n) }
    for (const n of byId.values()) if (n.owner && !seen.has(n.id) && seen.has(`${n.file}#${n.owner}`) && props.has(n.name)) { seen.add(n.id); open.push(n.id) }
  }
  return seen
}

const lib = new Map(walk(LIB).filter((f) => f.endsWith('.ts')).map((f) => [f, parse(f)]))
const PAGE = [...walk('app/api/coworkers'), ...walk('app/dashboard/coworkers'), ...walk('components/coworkers')]
const WORKER = walk('coworkers').filter((f) => f.endsWith('.ts') && !f.includes('node_modules'))
const fromPage = reached(PAGE, lib)
const fromWorker = reached(WORKER, lib)

/** Reached by neither, on purpose, and why. */
const NOT_YET: Readonly<Record<string, string>> = {
}

test('every function made for a person is reached by the page or by a coworker’s tool', () => {
  const made = [...lib.values()].flatMap((s) => s.nodes).filter((n) => n.takesWho && n.exported)
  assert.ok(made.length > 150, `only ${made.length} found: this test no longer sees them`)
  const nobody = made.filter((n) => !fromPage.has(n.id) && !fromWorker.has(n.id)).map((n) => n.id.slice(LIB.length + 1))
  assert.deepEqual(nobody.filter((n) => !(n in NOT_YET)), [], 'built, but nobody can reach it: add a route or a tool')
  assert.deepEqual(Object.keys(NOT_YET).filter((n) => !nobody.includes(n)), [], 'these are reached now: take them out of the list')
})

/** What a person can do on the page, and the function that does it. A new feature adds its line here. */
const CAN: Readonly<Record<string, readonly string[]>> = {
  'connect and disconnect Autodesk, and the switch of the firm': ['autodesk-sign-in#AutodeskSignIns.begin', 'autodesk-sign-in#AutodeskSignIns.cameBack', 'autodesk-sign-in#AutodeskSignIns.signOut', 'autodesk-sign-in#AutodeskSignIns.turn', 'autodesk-sign-in#AutodeskSignIns.look'],
  'lay out a board and look at it': ['board#makeBoard', 'board-view#boards', 'board-view#boardView', 'board-view#workersOf'],
  'steer a board': ['board#startBoard', 'board#pauseBoard', 'board#stopBoard', 'board#finishBoard', 'board#setPerDay'],
  'steer the cards of a board': ['board#acceptCard', 'board#sendBack', 'board#retryCard', 'board#moveCard', 'board#changeCard', 'board#addCard', 'board#dropCard'],
  'answer an offered card': ['offers#Offers.list', 'offers#Offers.yes', 'offers#Offers.no', 'offers#Offers.quiet', 'offers#Offers.turn', 'offer-task#pressedOffers'],
  'choose a ready-made repeating job, or say one in a sentence': ['schedules-ready#fillReady', 'say-form#readForm', 'standing-set#nextDates', 'standing-set#settingsInWords'],
  'make, change, pause, end and remove a repeating job': ['schedules#Schedules.create', 'schedules#Schedules.list', 'schedules#Schedules.turn', 'schedules#Schedules.remove', 'standing-set#editSchedule', 'standing-set#endSchedule'],
  'keep files with a repeating job': ['schedule-files#scheduleFiles', 'schedule-files#putScheduleFile', 'schedule-files#keepWithSchedule', 'schedule-files#dropScheduleFile', 'schedule-files#scheduleFileBytes'],
  'see the runs of a repeating job with what they cost': ['schedule-runs#runsOf'],
  'run a repeating job now': ['standing-set#runNow'],
  'read and change its notes': ['standing#notesOf', 'standing#writeNotes'],
  'do the same job again': ['repeat-job#repeatForm', 'repeat-job#repeatJob', 'repeat-offer#mayOfferRepeat', 'again#tryAgain'],
  'see what a coworker will take up again': ['again#openAgain', 'again#dropAgain'],
  'let a talk go on when a file, an answer or an email comes': ['wake-when#wakeWhen'],
  'see which answers are late and have a reminder written': ['reply-watch#awaited', 'reply-watch#stopWaiting', 'nudge#writeNudge'],
  'see what is still open this week, and switch that off': ['week-round#weekView', 'week-round#turnWeek'],
  'have read a result': ['standing-set#markSeen'],
  'see the versions of a skill and put one back': ['skill-book#versionsOf', 'skill-book#putBack'],
  'see how skills go, keep one, put one away': ['skill-book#skillShelf', 'skill-book#pinSkill', 'skill-book#setState'],
  'look at a suggested skill, try it and use it': ['skill-book#proposals', 'skill-trial#startTrial', 'skill-trial#trialOf', 'skill-trial#useSkill'],
  'take skills out and bring them in': ['skill-pack#packSkills', 'skill-pack#bringIn'],
  'keep files with a skill': ['skill-files#skillFiles', 'skill-files#putSkillFile', 'skill-files#keepWithSkill', 'skill-files#dropSkillFile', 'skill-files#skillFileBytes'],
  'keep reminders': ['reminders#reminders', 'reminders#makeReminder', 'reminders#moveDate', 'reminders#markDate', 'reminders#dropReminder', 'reminders#waitingFor'],
  'let coworkers learn a document': ['library#books', 'library#bookView', 'library#useBook', 'library#putBookAway', 'library#dropBook', 'library-learn#learnDocument', 'library-learn#goOnReading'],
  'take a device for saying yes off': ['passkeys#Passkeys.beginRemove', 'passkeys#Passkeys.remove', 'passkeys#Passkeys.removeAll'],
  'see whether work goes on at all': ['overseer#watchWorker', 'health#healthOf'],
}
test('what a person can do has a way in on the page', () => {
  for (const [what, does] of Object.entries(CAN)) for (const d of does) {
    const id = `${LIB}/${d.replace('#', '.ts#')}`
    assert.ok(lib.get(id.split('#')[0]!)?.nodes.some((n) => n.id === id), `${d} is not there any more`)
    assert.ok(fromPage.has(id), `"${what}": no route calls ${d}`)
  }
})

test('this test would notice a feature without a way in', () => {
  const made = parse(`${LIB}/planted.ts`, `export async function giveBack(q: Query, who: Person): Promise<void> {}\nexport class Boxes { list(who: Person) { return inner(who) } }\nconst inner = (who: Person) => who`)
  const with_ = new Map([...lib, [`${LIB}/planted.ts`, made] as const])
  assert.deepEqual(made.nodes.filter((n) => n.takesWho && n.exported).map((n) => n.id), [`${LIB}/planted.ts#giveBack`, `${LIB}/planted.ts#Boxes.list`])
  const seen = reached([...PAGE, ...WORKER], with_)
  assert.ok(!seen.has(`${LIB}/planted.ts#giveBack`) && !seen.has(`${LIB}/planted.ts#Boxes.list`))
  // Taking the route away would show too.
  assert.ok(!reached(PAGE.filter((f) => !f.includes('/boards/')), lib).has(`${LIB}/board.ts#acceptCard`))
})
