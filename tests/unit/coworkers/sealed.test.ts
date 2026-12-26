// ST0.6: nothing in the coworkers code can act without the gate. This reads the source, so a new way round fails here
// before it can run. To allow something new, it must be added below, on purpose, in review.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const LIB = 'lib/coworkers'
/** Outside things each file may use. Not named here = none. */
const ALLOWED: Record<string, readonly string[]> = {
  'asked-values.ts': ['zod'],
  'link.ts': ['node:crypto'], 'browser-line.ts': ['node:crypto'], 'files.ts': ['node:crypto'], 'tools-files.ts': ['zod'], 'tools-pc.ts': ['node:crypto', 'zod'],
  // Forge's own functions, run as the person inside their firm. Only the tools use these two files.
  'forge.ts': ['node:util', '@/lib/assistant/tools/bylaws', '@/lib/assistant/tools/members', '@/lib/assistant/tools/projects', '@/lib/assistant/tools/tasks', '@/lib/assistant/tools/tickets', '@/lib/chat/forgie', '@/lib/chat/service', '@/lib/db', '@/lib/org-features', '@/lib/payment-types', '@/lib/payments', '@/lib/proposal-pdf', '@/lib/proposal-types', '@/lib/proposals', '@/lib/tenant-context'],
  'google.ts': ['googleapis', '@/lib/assistant/tools/gcal', '@/lib/assistant/tools/gcontacts', '@/lib/assistant/tools/gdrive', '@/lib/assistant/tools/gmail', '@/lib/google/oauth', '@/lib/tenant-context'],
  'tools-forge.ts': ['zod'], 'tools-google.ts': ['zod'], 'tools-google-kit.ts': ['zod'], 'tools-mail-read.ts': ['zod'], 'tools-mail-sort.ts': ['zod'], 'tools-day.ts': ['zod'], 'tools-when.ts': ['zod'], 'tools-mail-watch.ts': ['zod'], 'mail-starts.ts': ['node:crypto'], 'mail-notes.ts': ['node:crypto'], 'reply-watch.ts': ['node:crypto'], 'tools-mail-write.ts': ['zod'],
  // Gmail's client comes in from google.ts: here only its types. Emails are taken apart and built in plain code.
  'google-mail.ts': ['zod'], 'mail-text.ts': ['htmlparser2'], 'mail-raw.ts': ['node:crypto'],
  'tools-math.ts': ['zod'], 'tools-own.ts': ['zod'], 'when.ts': ['zod'], 'plan.ts': ['zod'], 'tools-person.ts': ['zod'], 'tools-results.ts': ['zod'], 'notes.ts': ['node:crypto'], 'memory-forget.ts': ['node:crypto'], 'memory-trace.ts': ['node:crypto'], 'memory-when.ts': ['node:crypto'], 'memory-learn.ts': ['node:crypto', 'zod'], 'memory-habit.ts': ['node:crypto'], 'memory-week.ts': ['node:crypto'], 'memory-no.ts': ['node:crypto'], 'memory-again.ts': ['node:crypto'], 'memory-typed.ts': ['zod'], 'notify.ts': ['node:crypto'], 'schedules.ts': ['node:crypto'], 'start.ts': ['node:crypto'], 'worker-settings.ts': ['node:crypto'],
  // Added tools: the list keeps keys locked with Forge's own lock; the client only goes out through the checked way.
  'undo.ts': ['node:crypto'], 'plugins.ts': ['node:crypto', '@/lib/secret-box', 'zod'], 'plugin-client.ts': ['zod'], 'tools-added.ts': ['zod'], 'social.ts': ['zod'], 'tools-social.ts': ['zod'], 'mates.ts': ['node:crypto'], 'shown.ts': ['node:crypto', 'zod'], 'tools-pictures.ts': ['zod'], 'speech.ts': ['zod'],
  // Work that goes on by itself, and cards: made-up ids and checked details only.
  'again.ts': ['node:crypto'], 'remind-change.ts': ['zod'], 'aside.ts': ['node:crypto'], 'card-aside.ts': ['node:crypto', 'zod'], 'reminders.ts': ['node:crypto'], 'standing-round.ts': ['node:crypto'], 'library-learn.ts': ['node:crypto'], 'tools-library.ts': ['zod'], 'tools-registers.ts': ['zod'], 'register-store.ts': ['node:crypto'], 'register-put.ts': ['node:crypto'], 'register-page.ts': ['node:crypto', 'xlsx'], 'board.ts': ['node:crypto', 'zod'], 'skill-news.ts': ['node:crypto'], 'skill-pack.ts': ['jszip'], 'add-on-file.ts': ['node:fs/promises', 'node:path', 'jszip'], 'tools-board.ts': ['zod'], 'skill-files.ts': ['node:crypto'], 'skill-trial.ts': ['node:crypto'], 'remind-from.ts': ['zod'], 'offers.ts': ['node:crypto'], 'offer-work.ts': ['zod'], 'standing-set.ts': ['zod'], 'tools-standing.ts': ['zod'],
  'made-files.ts': ['zod'], 'computers.ts': ['zod'], 'pc-back.ts': ['zod'], 'tools-undo.ts': ['zod'], 'tools-window.ts': ['zod'], 'close-look.ts': ['zod'], 'tools-meeting.ts': ['zod'], 'voice-store.ts': ['node:crypto'], 'folder.ts': ['node:crypto'], 'tools-folder.ts': ['zod'], 'recordings.ts': ['node:crypto'], 'tools-computers.ts': ['zod'], 'right-when.ts': ['zod'], 'tools-tables.ts': ['zod'], 'table-store.ts': ['node:crypto'], 'said-settings.ts': ['zod'], 'step-seen.ts': ['zod'], 'step-result.ts': ['zod'], 'meeting-notes.ts': ['zod'], 'dictation.ts': ['node:crypto'], 'dictation-run.ts': ['node:crypto'], 'schedule-files.ts': ['node:crypto'], 'check-back.ts': ['node:crypto'], 'wake-when.ts': ['node:crypto'], 'schedule-change.ts': ['zod'],
  // What an admin asked to be checked: the wish, the worker's side of it, and the one tool that tries a connection.
  'browser-ends.ts': ['zod'], 'checks.ts': ['node:crypto'], 'check-run.ts': ['node:crypto'], 'tools-check.ts': ['zod'],
  // Signing in to a tool server: the rules, the page's side, and the worker's side that goes out by the checked way. Keys are locked with Forge's own lock.
  'autodesk.ts': ['node:crypto', 'zod'], 'autodesk-sign-in.ts': ['node:crypto', '@/lib/secret-box'], 'tools-autodesk.ts': ['zod'],
  'oauth.ts': ['zod'], 'sign-in.ts': ['node:crypto', '@/lib/secret-box'], 'sign-in-run.ts': ['node:crypto', '@/lib/secret-box'],
  // Microsoft 365: the page's side makes the address and takes the answer; the worker's side has the keys and goes out by the checked way.
  'owner-lock.ts': ['node:crypto'], 'microsoft-signin.ts': ['node:crypto'], 'microsoft-keys.ts': ['zod'], 'onedrive.ts': ['node:crypto'], 'outlook-shape.ts': ['node:crypto'], 'tools-onedrive.ts': ['zod'],
  // Starts one program only: the locked-down document box.
  'office.ts': ['node:child_process'],
  // Asks the system for one locked box for one program of a coworker, with no way out of it. The coworker writes only what runs inside.
  'code-box.ts': ['node:child_process', 'node:crypto', 'zod'], 'tools-code.ts': ['zod'],
  'tools-change.ts': ['zod'], 'tools-unpack.ts': ['zod'], 'tools-remarks.ts': ['zod'], 'doc-parts.ts': ['zod'], 'file-kinds.ts': ['node:zlib'], 'library-words.ts': ['node:crypto'], 'answer-back.ts': ['node:crypto'], 'record-ask.ts': ['zod'], 'rule-ask.ts': ['zod'], 'rules.ts': ['node:crypto'], 'chat.ts': ['node:crypto'], 'tools-browser.ts': ['zod'], 'tools-web.ts': ['zod'], 'web-check.ts': ['zod'], 'web-ask.ts': ['zod'], 'web-sums.ts': ['zod'], 'web-find.ts': ['zod'], 'tools-review.ts': ['zod'], 'watches.ts': ['node:crypto', 'zod'], 'tools-watch.ts': ['zod'], 'tools-apps.ts': ['zod'], 'page-text.ts': ['htmlparser2'],
  'approvals.ts': ['node:crypto'], 'canonical.ts': ['node:crypto'], 'desk.ts': ['node:crypto'], 'edit-card.ts': ['node:crypto'], 'gate.ts': ['node:crypto'], 'runner.ts': ['node:crypto'],
  'ticket.ts': ['node:crypto', 'zod'], 'team.ts': ['node:crypto', 'zod'], 'team-talk.ts': ['zod'], 'tools.ts': ['zod'], 'model-client.ts': ['zod'], 'model-settings.ts': ['zod'], 'model-hours.ts': ['zod'], 'model-admin.ts': ['node:crypto', '@/lib/secret-box'], 'model-change.ts': ['node:crypto'], 'money-page.ts': ['node:crypto'], 'compare.ts': ['node:crypto'], 'model-look.ts': ['@/lib/secret-box'], 'model-keys.ts': ['@/lib/secret-box'], 'model-exams.ts': ['node:crypto', 'zod'], 'service-list.ts': ['zod'], 'wire-claude.ts': ['zod'], 'wire-gemini.ts': ['zod'], 'wire-responses.ts': ['zod'], 'gives.ts': ['zod'], 'mcp.ts': ['zod'], 'model-door.ts': ['node:crypto', 'zod'],
  'passkeys.ts': ['node:crypto', '@simplewebauthn/server'],
  'to-open.ts': ['zod'],
  // A person's own rules. The path tools only compare folder names; nothing is opened.
  'asks-first.ts': ['node:path'], 'own-rules.ts': ['node:crypto'],
  // A firm's own checks: the page's side, and the reader that goes only through the model door.
  'firm-checks.ts': ['node:crypto'], 'rights.ts': ['node:crypto'], 'calls.ts': ['node:crypto', '@/lib/secret-box'], 'callers.ts': ['node:crypto', '@/lib/secret-box'], 'call-sign.ts': ['node:crypto'], 'tools-calls.ts': ['zod'], 'look-over.ts': ['node:crypto'], 'job-report.ts': ['node:crypto'],
  // How long things are kept, who leaves, and who watches.
  'keep.ts': ['node:crypto'], 'person-leaves.ts': ['node:crypto'], 'hand-over.ts': ['node:crypto'], 'house.ts': ['node:crypto'], 'alerts.ts': ['node:crypto'], 'problem.ts': ['node:crypto'], 'rig-access.ts': ['node:crypto'], 'restore-closed.ts': ['node:crypto'], 'restore-again.ts': ['node:crypto'], 'firm-leaves.ts': ['node:crypto'], 'firm-files.ts': ['jszip'], 'firm-gone.ts': ['node:crypto'],
  'web.ts': ['next/server', '@/lib/api-helpers', '@/lib/auth', '@/lib/authz', '@/lib/db'],
  // The coworker's own browser: signed tickets. The door itself goes out through outbound.ts like everyone else.
  'browser-ticket.ts': ['node:crypto', 'zod'], 'browser-hands.ts': ['zod'], 'tools-site.ts': ['zod'], 'tools-site-picture.ts': ['zod'], 'browser-view.ts': ['zod'], 'browser-signins.ts': ['node:crypto'], 'browser-steps.ts': ['zod'], 'browser-recipes.ts': ['zod'], 'browser-answers.ts': ['zod'], 'tools-recipes.ts': ['zod'],
  // What the worker's database login may open. It only writes the words of the steps, and what the database keeps of a password.
  'worker-login.ts': ['node:crypto'],
  // The only file that may open a connection: the model door and web tools go through its address checks.
  'outbound.ts': ['node:dns/promises', 'node:http', 'node:https', 'node:net', 'node:tls'],
  // Looks at the certificate of a site that left out a part of it. It sends nothing; the parts come through outbound.ts.
  'cert-chain.ts': ['node:crypto', 'node:net', 'node:tls'],
}
/** Names that reach the world, run code from text, or read settings. */
const REACH = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'eval', 'Function', 'require', 'process', 'globalThis', 'global'])
const REACH_ALLOWED: Record<string, readonly string[]> = { 'web.ts': ['process'], 'browser-web.ts': ['process', 'globalThis'], 'microsoft-web.ts': ['process'] }

interface Facts { values: string[]; types: string[]; reach: string[]; dynamic: boolean }
function read(file: string): Facts {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const facts: Facts = { values: [], types: [], reach: [], dynamic: false }
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      if (n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
        const named = ts.isImportDeclaration(n) ? n.importClause?.namedBindings : undefined
        const onlyTypes = ts.isImportDeclaration(n)
          ? n.importClause?.isTypeOnly || (!n.importClause?.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly))
          : n.isTypeOnly
        ;(onlyTypes ? facts.types : facts.values).push(n.moduleSpecifier.text)
      }
      return
    }
    if (ts.isImportEqualsDeclaration(n) || (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) || ts.isMetaProperty(n)) facts.dynamic = true
    if (ts.isIdentifier(n) && REACH.has(n.text)) {
      const p = n.parent
      const onlyAName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isTypeReferenceNode(p)
      if (!onlyAName) facts.reach.push(n.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return facts
}
const files = readdirSync(LIB).filter((f) => f.endsWith('.ts'))
const facts = new Map(files.map((f) => [f, read(path.join(LIB, f))]))
const local = (f: string): string[] => facts.get(f)!.values.filter((v) => v.startsWith('./')).map((v) => `${v.slice(2)}.ts`)
/** Everything a file can run, through its own imports. */
function reaches(start: string, seen = new Set<string>()): Set<string> {
  for (const f of local(start)) if (!seen.has(f)) { seen.add(f); reaches(f, seen) }
  return seen
}

test('every file uses only the outside things it is allowed', () => {
  for (const [f, k] of facts) {
    const outside = k.values.filter((v) => !v.startsWith('./'))
    assert.deepEqual(outside.filter((v) => !(ALLOWED[f] ?? []).includes(v)), [], `${f} uses something new`)
    assert.deepEqual([...new Set(k.reach)].filter((r) => !(REACH_ALLOWED[f] ?? []).includes(r)), [], `${f} reaches out by itself`)
    assert.equal(k.dynamic, false, `${f} loads code while running`)
  }
})

test('the engine can run nothing but its own reasoning: no tools, database, keys, network or approvals', () => {
  // What it may run: its own thinking in small files, and the forms tools are described with (no tool itself).
  const own = ['asked-values.ts', 'browser-words.ts', 'claim-hindi.ts', 'claim-look.ts', 'claim-text.ts', 'claim-words.ts', 'claims.ts', 'counted.ts', 'coverage.ts', 'denial.ts', 'differ.ts', 'figures.ts', 'fold.ts', 'fresh-look.ts', 'gap-note.ts', 'gives.ts', 'go-on.ts', 'job-mode.ts', 'labels.ts', 'law.ts', 'letters.ts', 'limits.ts', 'many.ts', 'nearby.ts', 'own-names.ts', 'page-kind.ts', 'plan.ts', 'planted.ts', 'quotes.ts', 'ran.ts', 'refusals.ts', 'repair.ts', 'script.ts', 'short-details.ts', 'step-needs.ts', 'tool-shelf.ts', 'tools.ts', 'values.ts', 'watch.ts', 'when.ts', 'words.ts']
  assert.deepEqual([...reaches('engine.ts')].filter((f) => !own.includes(f)), [])
  for (const f of ['engine.ts', ...own]) assert.deepEqual(facts.get(f)!.values.filter((v) => !v.startsWith('./') && v !== 'zod'), [], `${f} stays without a way out`)
})

test('only the gate runs a tool', () => {
  // The model door's own queue also has a run(): that one starts model calls.
  const callers = files.filter((f) => /\.run\(/.test(readFileSync(path.join(LIB, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/(queue|this)\.run\(/g, '')))
  assert.deepEqual(callers, ['gate.ts'])
})

test('giving a yes is not reachable from the engine side; the web app cannot run tools or models', () => {
  for (const f of ['engine.ts', 'gate.ts', 'team.ts', 'tools.ts', 'model-door.ts', 'policy.ts', 'people.ts']) assert.ok(!reaches(f).has('passkeys.ts') && !reaches(f).has('web.ts'), f)
  const routes = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? routes(path.join(dir, e.name)) : [path.join(dir, e.name)]))
  const all = [...routes('app/api/coworkers'), ...routes('app/dashboard/coworkers'), ...routes('components/coworkers')]
  assert.ok(all.length >= 12)
  for (const r of all) {
    const k = read(r)
    for (const bad of ['engine', 'worker', 'model-door', 'model-client', 'model-keys', 'model-look', 'model-passed', 'model-exams', 'service-list', 'wire-claude', 'wire-gemini', 'wire-responses', 'outbound', 'gate', 'ticket', 'queue', 'office', 'tools-files', 'tools-change', 'tools-unpack', 'tools-remarks', 'scans', 'tools-pc', 'forge', 'browser-hands', 'browser-answers', 'tools-site', 'tools-recipes', 'google', 'google-mail', 'tools-forge', 'tools-google', 'tools-mail', 'tools-mail-read', 'tools-mail-sort', 'tools-mail-write', 'tools-day', 'tools-when', 'tools-mail-watch', 'mail-look', 'plugin-client', 'tools-added', 'tools-check', 'check-run', 'check-tool', 'check-model', 'look-over', 'job-report-file', 'sign-in-run', 'microsoft-keys', 'graph', 'onedrive', 'outlook-mail', 'outlook-calendar', 'two-accounts', 'tools-onedrive', 'autodesk', 'autodesk-keys', 'tools-autodesk', 'social', 'tools-social', 'assemble', 'worker-settings', 'keep-run', 'person-wipe', 'firm-files', 'firm-gone', 'house', 'restore', 'restore-again']) assert.ok(!k.values.some((v) => v.endsWith(`coworkers/${bad}`)), `${r} uses ${bad}`)
    assert.equal(k.dynamic, false, r)
  }
})

test('a card can make a task in Forge only when a person presses: one route, and nothing else, may use that file', () => {
  assert.deepEqual(files.filter((f) => local(f).includes('offer-task.ts')), [])
  assert.deepEqual(facts.get('offer-task.ts')!.values, ['./forge', './offer-take'])
})

test('this test would notice: planted ways round are found', () => {
  const planted: Array<[string, (k: Facts) => boolean]> = [
    [`import { exec } from 'node:child_process'`, (k) => k.values.includes('node:child_process')],
    [`import fs, { type Stats } from 'fs'`, (k) => k.values.includes('fs')],
    [`export * from 'node:fs'`, (k) => k.values.includes('node:fs')],
    [`const f = fetch; void f('x')`, (k) => k.reach.includes('fetch')],
    [`void globalThis['fet' + 'ch']('x')`, (k) => k.reach.includes('globalThis')],
    [`void import('node:' + 'fs')`, (k) => k.dynamic],
    [`const r = require('fs')`, (k) => k.reach.includes('require')],
    [`new Function('return 1')()`, (k) => k.reach.includes('Function')],
    [`process.getBuiltinModule('fs')`, (k) => k.reach.includes('process')],
  ]
  for (const [code, found] of planted) assert.ok(found(readText(code)), code)
})
test('only words that stand in our code are named as ours, never a text that was put together', () => {
  let seen = 0
  for (const f of readdirSync('lib/coworkers').filter((x) => x.endsWith('.ts'))) {
    for (const m of readFileSync(path.join('lib/coworkers', f), 'utf8').matchAll(/(?<!function )\bours(?:<[^>]*>)?\(([^\n]*)/g)) {
      seen += 1
      assert.match(m[1]!, /^'(?:[^'\\]|\\.)*'\)/, `${f}: ours(${m[1]!.slice(0, 60)}`)
    }
  }
  assert.ok(seen > 20)
})
test('only a skill may say that a person agreed to its text as orders', () => {
  const says = readdirSync('lib/coworkers').filter((f) => f.endsWith('.ts') && /\bagreed: true\b/.test(readFileSync(path.join('lib/coworkers', f), 'utf8')))
  assert.deepEqual(says, ['tools-own.ts'])
})
function readText(code: string): Facts {
  const file = path.join(process.env.TEMP ?? '.', `planted-${process.pid}.ts`)
  writeFileSync(file, code)
  try { return read(file) } finally { rmSync(file) }
}
