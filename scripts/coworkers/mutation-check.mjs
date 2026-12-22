// Tests the tests. Breaks one safety line at a time and expects the suite to fail. A break that no test
// notices ("survived") means the suite would not catch that mistake in real life.
//   node scripts/coworkers/mutation-check.mjs [text to filter by]      exit 1 if any break survives
// Works in a throwaway copy, so the real files are never touched.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const G = 'lib/coworkers/gate.ts'
const A = 'lib/coworkers/approvals.ts'
const P = 'lib/coworkers/policy.ts'
const T = 'lib/coworkers/ticket.ts'
const R = 'lib/coworkers/record.ts'
const S = 'lib/coworkers/sql/0001-coworkers.sql'
const L = 'lib/coworkers/labels.ts'
const F = 'lib/coworkers/refusals.ts'
const D = 'lib/coworkers/model-door.ts'
const C = 'lib/coworkers/model-client.ts'
const O = 'lib/coworkers/outbound.ts'
const Q = 'lib/coworkers/queue.ts'
const E = 'lib/coworkers/engine.ts'
const N = 'lib/coworkers/runner.ts'
const M = 'lib/coworkers/team.ts'
const K = 'lib/coworkers/passkeys.ts'
const PAGE = 'lib/coworkers/desk.ts'
const WORK = 'lib/coworkers/worker.ts'
const TEAMLIST = 'lib/coworkers/people.ts'
const S2 = 'lib/coworkers/sql/0002-models.sql'

/** [name, file, exact text, replacement] */
const FILES = 'lib/coworkers/files.ts'
const BOX = 'coworkers/office/box.mjs'
const NOTES = 'lib/coworkers/notes.ts'
const SCHED = 'lib/coworkers/schedules.ts'
const START = 'lib/coworkers/start.ts'
const TF = 'lib/coworkers/tools-forge.ts'
const FO = 'lib/coworkers/forge.ts'
const TG = 'lib/coworkers/tools-google.ts'
const MUTATIONS = [
  ['memory: others read a person’s own', NOTES, `(n."scope" = 'me' AND n."userId" = $2)`, `(n."scope" = 'me' AND $2::text IS NOT NULL)`],
  ['memory: another firm reads it', NOTES, '`n."organizationId" = $1 AND ((', '`$1::text IS NOT NULL AND (('],
  ['memory: anyone reads a project’s notes', NOTES, `OR p."leadId" = $2 OR EXISTS (SELECT 1 FROM "ProjectMember" m WHERE m."projectId" = p."id" AND m."userId" = $2)))))\``, `OR true))))\``],
  ['memory: one project’s notes reach another job', NOTES, `AND (n."scope" <> 'project' OR n."projectId" = $5)) f`, `AND ($5::text IS NULL OR true)) f`],
  ['memory: planted notes are used at once', NOTES, `a.scope === 'me' && !outside ? 'kept' : 'proposed'`, `a.scope === 'me' ? 'kept' : 'proposed'`],
  ['memory: a coworker writes firm knowledge itself', NOTES, `a.scope === 'me' && !outside ? 'kept' : 'proposed'`, `!outside ? 'kept' : 'proposed'`],
  ['memory: proposed notes are found', NOTES, `AND n."status" = 'kept' AND n."scope" = ANY`, `AND n."status" <> 'old' AND n."scope" = ANY`],
  ['memory: secrets are kept', NOTES, `if (holdsSecret(`, `if (false && holdsSecret(`],
  ['memory: staff accept firm knowledge', NOTES, `return scope === 'firm' ? isAdmin(q, who)`, `return scope === 'firm' ? true`],
  ['memory: a yes covers other words', NOTES, `(yes && n.text !== seen)`, `false`],
  ['memory: off is ignored when writing', NOTES, `a.scope === 'me' && !(await memoryOn(q, who))`, `false`],
  ['memory: off is ignored when reading', NOTES, `scopes.includes('me') && !(await memoryOn(q, who))`, `false`],
  ['memory: deleting keeps old copies', NOTES, `OR ("organizationId" = $1 AND "status" = 'old'`, `OR (false AND "organizationId" = $1 AND "status" = 'old'`],
  ['memory: old versions stay for ever', NOTES, `UNDO_DAYS * 86_400_000`, `UNDO_DAYS * 864_000_000`],
  ['memory: given to outside models', N, `const found = j.own ? await`, `const found = j ? await`],
  ['memory: the job stays open to outside models', N, `found ? labelRank('private') : 0`, `0`],
  ['memory: a restart reads newer notes', N, `if (!j || j.remembered !== null)`, `if (!j)`],
  ['schedule: two workers start it twice', SCHED, `FOR UPDATE SKIP LOCKED`, ``],
  ['schedule: piles up on an open job', SCHED, `if (last && OPEN.includes(last.status))`, `if (false)`],
  ['schedule: every missed turn is done', SCHED, `const next = nextTime(ruleSchema.parse(s.rule), now)`, `const next = nextTime(ruleSchema.parse(s.rule), due)`],
  ['schedule: a leaver’s goes on', SCHED, `if (this.cfg.stillHere && !(await`, `if (false && this.cfg.stillHere && !(await`],
  ['schedule: fails for ever', SCHED, `bad.length === STOP_AFTER &&`, `false &&`],
  ['schedule: does not wait for the PC', SCHED, `if (s.needsComputer) {`, `if (false) {`],
  ['schedule: waits for the PC for ever', SCHED, `now.getTime() - due.getTime() >= WAIT_FOR_COMPUTER_MS`, `false`],
  ['schedule: anyone turns it off', SCHED, `AND "organizationId" = $2 AND "userId" = $3 AND "status" <> 'ended' FOR UPDATE`, `AND $2::text IS NOT NULL AND $3::text IS NOT NULL AND "status" <> 'ended' FOR UPDATE`],
  ['schedule: anyone removes it', SCHED, `WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 RETURNING`, `WHERE "id" = $1 AND $2::text IS NOT NULL AND $3::text IS NOT NULL RETURNING`],
  ['schedule: no limit', SCHED, `mine.length >= MAX_SCHEDULES ||`, ``],
  ['deadline: the same draft again', SCHED, `if (added.length > 0) fresh`, `if (added) fresh`],
  ['deadline: other people’s tasks', SCHED, `(t."assigneeId" = $2 OR p."leadId" = $2)`, `$2::text IS NOT NULL`],
  ['deadline: another firm’s tasks', SCHED, `WHERE t."organizationId" = $1 AND (t."assigneeId"`, `WHERE $1::text IS NOT NULL AND (t."assigneeId" = 'zoya' OR t."assigneeId"`],
  ['project: anyone starts a job on it', START, `if (input.projectId && !(await mayWorkOn(q, who, input.projectId)))`, `if (false)`],
  ['bell: rings for a job on the screen', 'lib/coworkers/notify.ts', `if (!job.scheduleId && now`, `if (false && now`],
  ['bell: piles up', 'lib/coworkers/notify.ts', `AND NOT "read"`, `AND NOT "read" AND false`],
  ['forge: the name on the card is not checked', FO, `(real === ref.name ? ref.id`, `(real ? ref.id`],
  ['forge: a project job reaches another project', FO, `(c.projectId && c.projectId !== projectId ?`, `(false ?`],
  ['forge: staff see fees', FO, `if (!canUsePayments(`, `if (false && !canUsePayments(`],
  ['forge: an old copy overwrites a proposal', FO, `if (row.updatedAt.toISOString() !== a.seen)`, `if (false)`],
  ['forge: the wrong proposal is marked', FO, `row.refNo !== ref.refNo ?`, `false ?`],
  ['google: a file not on the card is sent', TG, `x.name !== f.name`, `false`],
  ['google: a changed event is cancelled', TG, `if (now.title !== e.title ||`, `if (false && now.title !== e.title ||`],
  ['google: too much is attached', TG, `> MAX_ATTACHED`, `> Infinity`],
  ['google: a time in the past of a busy hour', TG, `at = Math.max(at, e)`, `at = e`],
  ['office: formulas may reach outside', BOX, 'if (OUTSIDE.test(v.formula))', 'if (false)'],
  ['office: hidden sheets not told', BOX, 'if (book.Workbook?.Sheets?.[n]?.Hidden)', 'if (false)'],
  ['office: the box may open anything', 'lib/coworkers/office.ts', `execArgv: ['--permission', ...this.cfg.readable.map((p) => \`--allow-fs-read=\${p}\`), `, 'execArgv: ['],
  ['files: another job reads it', FILES, `"jobId" = $2 AND "id" = $3\`, orgId, root, id)`, `$2::text IS NOT NULL AND "id" = $3\`, orgId, root, id)`],
  ['files: another firm reads it', FILES, `FROM "CoworkerFile" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3\`, who.orgId`, `FROM "CoworkerFile" WHERE $1::text IS NOT NULL AND "userId" = $2 AND "id" = $3\`, who.orgId`],
  ['files: another person downloads it', FILES, `AND "userId" = $2 AND "id" = $3\`, who.orgId, who.userId, id)`, `AND $2::text IS NOT NULL AND "id" = $3\`, who.orgId, who.userId, id)`],
  ['files: attaching another person’s file', FILES, `"userId" = $2 AND "jobId" IS NULL AND "id" = ANY`, `$2::text IS NOT NULL AND "jobId" IS NULL AND "id" = ANY`],
  ['files: a file is pulled out of its job', FILES, `AND "jobId" IS NULL AND "id" = ANY`, `AND "id" = ANY`],
  ['files: some of the files are enough', FILES, 'rows.length !== wanted.length ||', ''],
  ['files: no limit for a job', FILES, '|| Number(have!.size) + bytes > MAX_JOB_BYTES', ''],
  ['files: no limit on waiting files', FILES, 'if (Number(n!.n) >= MAX_LOOSE)', 'if (false)'],
  ['files: old waiting files stay', FILES, `AND "createdAt" < $3::timestamptz\``, `AND "createdAt" < $3::timestamptz AND false\``],
  ['files: macros accepted', FILES, `if (b.includes('vbaProject.bin'))`, 'if (false)'],
  ['files: type taken from the name', FILES, `if (!wide && b.includes(0)) return { why: 'unknown-type' }`, ''],
  ['ticket: signature not checked', T, 'if (given.length !== want.length || !timingSafeEqual(given, want))', 'if (false)'],
  ['ticket: expiry not checked', T, 'now >= c.exp ||', ''],
  ['ticket: future tickets accepted', T, 'c.iat > now + CLOCK_SKEW_MS ||', ''],
  ['ticket: audience not checked', T, 'if (c.aud !== aud)', 'if (false)'],
  ['gate: job owner not matched', G, 'job.userId !== c.userId ||', ''],
  ['gate: job project not matched', G, 'job.projectId !== c.projectId ||', ''],
  ['gate: job coworker not matched', G, ' || job.coworkerId !== c.coworkerId', ''],
  ['gate: repeated step runs again', G, 'if (seen) {', 'if (false && seen) {'],
  ['gate: reused step id accepted', G, 'if (seen.hash !== hash)', 'if (false)'],
  ['gate: job lock removed', G, `"id" = $2 FOR UPDATE\`, orgId, jobId)`, `"id" = $2\`, orgId, jobId)`],
  ['gate: approved action not claimed first', G, `if (action.status !== 'approved')`, `if (action.status === 'waiting')`],
  ['gate: late yes still runs', G, 'const late = action.expiresAt !== null && now >= action.expiresAt', 'const late = false'],
  ['gate: no second look', G, 'recheck && def.recheck &&', 'false && def.recheck &&'],
  ['gate: unclear send called failed', G, `notDone ? 'failed' : 'unsure'`, `'failed'`],
  ['gate: identity content passed on', G, `if (label === 'identity')`, 'if (false)'],
  ['gate: label not raised', G, 'GREATEST("label", $3::smallint)', 'GREATEST("label", LEAST($3::smallint, 0::smallint))'],
  ['gate: outside text not noted', G, 'outcome.outsideText ?? true', 'false'],
  ['gate: stopped job still acts', G, 'if (!states.includes(job.status))', 'if (false)'],
  ['gate: time limit ignored', G, 'if (now >= job.deadlineAt)', 'if (false)'],
  ['gate: step limit ignored', G, 'job.steps >= job.maxSteps', 'false'],
  ['gate: off switch ignored', G, 'return off.length > 0 ?', 'return false ?'],
  ['gate: RIG-wide switch ignored', G, `IN ($1, '*')`, `IN ($1, $1)`],
  ['gate: allow rule ignores person', G, `r.kind === 'allow' && r.userId === userId &&`, `r.kind === 'allow' &&`],
  ['gate: allow rule ignores place', G, '&& r.place === place', ''],
  ['gate: allow rule never ends', G, `AND ("expiresAt" IS NULL OR "expiresAt" > $4::timestamptz)`, `AND $4::timestamptz IS NOT NULL`],
  ['gate: known values shared between jobs', G, `"organizationId" = $1 AND "jobId" = $2 AND "valueHash" = ANY`, `"organizationId" = $1 AND $2::text IS NOT NULL AND "valueHash" = ANY`],
  ['gate: sweep repeats instead of not-sure', G, `overdue ? 'expired' : hasEffect(a.risk) ? 'unsure' : 'failed'`, `overdue ? 'expired' : 'failed'`],
  ['policy: refusals ignored', P, 'if (i.refusal)', 'if (false)'],
  ['policy: delete does not ask', P, `i.risk === 'S' || i.risk === 'X'`, `i.risk === 'S'`],
  ['policy: send does not ask', P, `i.risk === 'S' || i.risk === 'X'`, `i.risk === 'X'`],
  ['policy: send needs no fingerprint', P, `: i.risk === 'S' ? 'send' : 'delete', needsStepUp: true`, `: i.risk === 'S' ? 'send' : 'delete', needsStepUp: false`],
  ['policy: change that leaves the firm is mild', P, `i.risk === 'C' && i.outsideFirm`, 'false'],
  ['policy: leaving check off', P, 'if (leaving)', 'if (false)'],
  ['policy: allow rule survives outside text', P, 'i.allowRule && !i.sawOutsideText', 'i.allowRule'],
  ['approvals: anyone can approve', A, `if (!mayDecide(a, job, userId)) return 'not-your-decision'`, ''],
  ['approvals: asker can be the senior', A, ' && userId !== job.userId', ''],
  ['approvals: changed content accepted', A, 'if (a.hash !== shownHash)', 'if (false)'],
  ['approvals: fingerprint not needed', A, 'a.needsStepUp && !checked', 'false'],
  ['approvals: check reusable', A, `AND "usedAt" IS NULL AND`, 'AND'],
  ['approvals: old check accepted', A, `AND "expiresAt" > $4::timestamptz RETURNING`, 'RETURNING'],
  ['approvals: check for other items accepted', A, '|| row.actionSetHash !== actionSetHash(shown)', ''],
  ['approvals: check by another person accepted', A, `AND "userId" = $3\n`, `AND $3::text IS NOT NULL\n`],
  ['approvals: device answer not verified', A, 'return this.cfg.verifyAssertion({ orgId, userId }, row.challenge, check.assertion)', 'return true'],
  ['approvals: late yes accepted', A, 'now >= a.expiresAt', 'false'],
  ['record: writers not in line', R, 'await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7201))::text`, `coworker-record:${e.orgId}`)', ''],
  ['record: content change unseen', R, 'if (rowHash(r) !== r.hash)', 'if (false)'],
  ['record: cut end unseen', R, 'if (anchor &&', 'if (false && anchor &&'],
  ['record: numbers and keys not hidden', R, `.replace(/(?<![\\w])(?:\\d[ -]?){9,}\\d(?![\\w])/g, '[number]')`, ''],
  ['sql: record can be edited', S, 'BEFORE UPDATE OR DELETE ON "CoworkerRecord"', 'BEFORE DELETE ON "CoworkerRecord"'],
  ['sql: record can be emptied', S, 'BEFORE TRUNCATE ON "CoworkerRecord"\n  FOR EACH STATEMENT EXECUTE FUNCTION coworker_record_append_only()', 'BEFORE INSERT ON "CoworkerStepUp"\n  FOR EACH STATEMENT EXECUTE FUNCTION suppress_redundant_updates_trigger()'],
  ['sql: label can go down', S, 'NEW."label" < OLD."label" OR', ''],
  ['sql: stored content can change', S, 'NEW."args", NEW."hash", NEW."summary")', 'OLD."args", NEW."hash", NEW."summary")'],
  ['labels: unknown counts as public', L, `(v as Label) : 'private'`, `(v as Label) : 'public'`],
  ['labels: private goes outside', L, `if (label === 'private')`, 'if (false)'],
  ['labels: identity goes to our model', L, `if (label === 'identity')`, 'if (false)'],
  ['labels: free service gets work names', L, 'm.workAllowed && m.paidNoTraining', 'm.workAllowed'],
  ['refusals: unknown field typed into', F, `? 'ordinary' : 'unknown'`, `? 'ordinary' : 'ordinary'`],
  ['refusals: password type allowed', F, `type === 'password' ||`, ''],
  ['refusals: secret words ignored', F, 'if (SECRET_WORDS.test(', 'if (false && SECRET_WORDS.test('],
  ['refusals: Forge pages open', F, 'hostIs(host, forgeHosts) ||', ''],
  ['refusals: non-web pages open', F, `if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'N06'`, ''],
  ['refusals: administrator programs driven', F, 'if (elevated)', 'if (false)'],
  ['refusals: terminals driven when listed', F, 'if (COMMAND_PROGRAMS.has(name))', 'if (false)'],
  ['door: gate ticket accepted', D, "verifyTicket(ticket, 'model-door',", "verifyTicket(ticket, 'gate',"],
  ['door: job owner not matched', D, 'job.userId !== c.userId ||', ''],
  ['door: job project not matched', D, 'job.projectId !== c.projectId ||', ''],
  ['door: job coworker not matched', D, ' || job.coworkerId !== c.coworkerId', ''],
  ['door: stopped job still asks', D, '!ACTIVE.includes(job.status) ||', ''],
  ['door: late job still asks', D, ' || now >= job.deadlineAt', ''],
  ['door: label ignored', D, 'if (!read.ok) return read.reason', ''],
  ['door: private falls back to outside', D, "if (failed?.isPrivate && !m.isPrivate) return 'private-content'", ''],
  ['door: untested model gets tools', D, "if (ask.tools.length > 0 && !m.marks.includes('tools'))", 'if (false)'],
  ['door: too long allowed', D, 'likelyTokens(ask) + ask.maxOutput > m.contextTokens', 'false'],
  ['door: disabled model used', D, 'rows[0]?.enabled ?', 'rows[0] ?'],
  ['door: another firm model used', D, `"id" = $2 AND "organizationId" IN ($1, '*')`, `"id" = $2 AND $1::text IS NOT NULL`],
  ['door: off switch ignored', D, 'if (await isOff(q, job, model.id))', 'if (false)'],
  ['door: money not checked', D, 'if (!money.ok)', 'if (false)'],
  ['door: money line removed', D, 'await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7202))::text`, `coworker-money:${job.organizationId}`)', ''],
  ['door: running calls not counted', D, 'COALESCE("costMicros","reservedMicros") AS x', 'COALESCE("costMicros",0) AS x'],
  ['door: failed calls free', D, 'sent ? null : BigInt(0)', 'BigInt(0)'],
  ['door: unsent calls charged', D, 'sent ? null : BigInt(0)', 'null'],
  ['door: no firm limit means unlimited', D, "if (!limits.some((l) => l.scope === 'firm'))", 'if (false)'],
  ['door: all firms share one spend', D, 'FROM "CoworkerModelCall" WHERE "organizationId" = $1) s', 'FROM "CoworkerModelCall" WHERE $1::text IS NOT NULL) s'],
  ['door: same step paid twice', D, "if (seen?.status === 'done' && seen.answer)", 'if (false)'],
  ['door: reused step id accepted', D, 'if (seen && seen.requestHash !== requestHash)', 'if (false)'],
  ['door: hanging model never cut off', D, 'Promise.race([this.cfg.call(a.model, ask, signal), aborted(signal)])', 'this.cfg.call(a.model, ask, signal)'],
  ['door: extra fields accepted', D, "maxOutput: z.number().int().min(1).max(100_000) })\n  .strict()", "maxOutput: z.number().int().min(1).max(100_000) })\n  .passthrough()"],
  ['client: outside model on inside address', C, 'model.isPrivate ? { ...cfg.outbound, allowAddress: () => true } : cfg.outbound', '{ ...cfg.outbound, allowAddress: () => true }'],
  ['client: outside model without security', C, 'httpsOnly: !model.isPrivate', 'httpsOnly: false'],
  ['client: missing key ignored', C, 'if (model.keyRef && !key)', 'if (false)'],
  ['fetch: address not checked', O, 'if (!ips.every(allowed))', 'if (false)'],
  ['fetch: only first address checked', O, '!ips.every(allowed)', '!allowed(ips[0] as string)'],
  ['fetch: looked up again when connecting', O, '        lookup: (_host, opts, cb) => {', '        family: 4, lookupUnused: (_host, opts, cb) => {'],
  ['fetch: wrapped addresses allowed', O, '&& !v6Blocked.check(ip, \'ipv6\')', ''],
  ['fetch: key follows to another site', O, 'if (next.origin !== url.origin) current = { ...current, headers: {}, body: undefined', 'if (next.origin !== url.origin) current = { ...current, body: undefined'],
  ['fetch: content follows to another site', O, 'headers: {}, body: undefined, method', 'headers: {}, method'],
  ['fetch: size not limited', O, 'if (size > max)', 'if (false)'],
  ['queue: more than its places', Q, 'this.running < this.places &&', ''],
  ['queue: bylaw waits', Q, "if (a.kind !== b.kind) return a.kind === 'bylaw'", ''],
  ['queue: firms do not take turns', Q, 'if (firm !== 0) return firm < 0', ''],
  ['queue: place lost on failure', Q, '} finally {\n      this.running -= 1', '} finally {\n      this.running -= 0'],
  ['gate: coworker uses any tool', G, 'if (this.cfg.mayUse && !this.cfg.mayUse(', 'if (false && this.cfg.mayUse && !this.cfg.mayUse('],
  ['engine: circles not noticed', E, 'if (times >= SAME_CALL_LIMIT) this.circles = true', ''],
  ['engine: no progress not noticed', E, 'this.stale >= NO_PROGRESS_LIMIT', 'false'],
  ['engine: new results not counted as progress', E, 'this.stale = fresh ? 0 : this.stale + 1', 'this.stale += 1'],
  ['engine: data can close itself', E, ".replace(/<(\\s*\\/?\\s*data\\b)/gi, '‹$1')", ''],
  ['engine: stored fields in another order', E, 'canonicalArgs(value) ??', 'JSON.stringify(value) ??'],
  ['engine: passing refusals told to the model', E, "(/^(job|ticket)-/.test(a.why) || a.why === 'switched-off')", 'false'],
  ['engine: goes on without the yes', E, "if (answer.status === 'waiting') return", "if (false) return"],
  ['engine: does not wait for helpers', E, 'if (open.length > 0) return', 'if (false) return'],
  ['engine: empty answers accepted', E, "text.trim() !== '' &&", ''],
  ['runner: two pick the same job', N, 'await q(`SELECT pg_advisory_xact_lock(7203)::text`)', ''],
  ['runner: claim not checked at the end', N, `AND "leaseBy" = $3 AND "status" = 'working' FOR UPDATE`, 'AND $3::text IS NOT NULL FOR UPDATE'],
  ['runner: dead runner keeps the job', N, `OR (j."status" = 'working' AND j."leaseUntil" <= $1::timestamptz)`, ''],
  ['runner: no limit per person', N, 'COALESCE(b.n, 0) < $2::int', '$2::int IS NOT NULL'],
  ['runner: firms do not take turns', N, 't.firm_at ASC NULLS FIRST, ', ''],
  ['runner: people do not take turns', N, 't.person_at ASC NULLS FIRST, ', ''],
  ['runner: anyone can stop a job', N, `AND "id" = $2 AND "userId" = $3
         UNION`, `AND "id" = $2 AND $3::text IS NOT NULL
         UNION`],
  ['runner: helpers go on after Stop', N, `UNION SELECT c."id" FROM "CoworkerJob" c JOIN tree t ON c."parentJobId" = t."id" WHERE c."organizationId" = $1)`, ')'],
  ['runner: Stop leaves a card behind', N, `"status" IN ('waiting','approved') RETURNING`, `"status" IN ('nothing') RETURNING`],
  ['runner: lost wake-ups stay lost', N, 'SET "status" = \'queued\' WHERE j."organizationId" = $1 AND', 'SET "status" = \'queued\' WHERE false AND j."organizationId" = $1 AND'],
  ['team: forbidden coworker asked', M, 'if (!mayAsk(ctx.coworkerId, a.coworker))', 'if (false)'],
  ['team: helpers without end', M, 'if (depth > MAX_DEPTH)', 'if (false)'],
  ['team: too many helpers', M, '>= MAX_HELPERS_PER_JOB', '>= 1000'],
  ['team: helper forgets the label', M, 'a.task, parent.label, parent.sawOutsideText,', 'a.task, 0, parent.sawOutsideText,'],
  ['team: helper forgets outside text', M, 'a.task, parent.label, parent.sawOutsideText,', 'a.task, parent.label, false,'],
  ['team: helper answer has no label', M, "label: LABELS[child.label] ?? 'private',", "label: 'public',"],
  ['team: helper answer called inside text', M, 'outsideText: child.sawOutsideText,', 'outsideText: false,'],
  ['team: other jobs helper read', M, `AND "id" = $2 AND "parentJobId" = $3\`, ctx.orgId, a.jobId, ctx.jobId`, `AND "id" = $2 AND $3::text IS NOT NULL\`, ctx.orgId, a.jobId, ctx.jobId`],
  ['team: unfinished helper read', M, 'if (!FINISHED.includes(child.status))', 'if (false)'],
  ['device: no finger or PIN needed', K, 'counter: Number(key.counter) }, requireUserVerification: true,', 'counter: Number(key.counter) }, requireUserVerification: false,'],
  ['device: another person or firm', K, 'WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "removedAt" IS NULL FOR UPDATE', 'WHERE "id" = $1 AND $2::text IS NOT NULL AND $3::text IS NOT NULL AND "removedAt" IS NULL FOR UPDATE'],
  ['device: removed one still works', K, 'AND "userId" = $3 AND "removedAt" IS NULL FOR UPDATE', 'AND "userId" = $3 FOR UPDATE'],
  ['device: any number signed', K, 'expectedChallenge: bytesToText(challenge)', 'expectedChallenge: () => true'],
  ['device: copy not noticed', K, 'out.authenticationInfo.newCounter', '0'],
  ['device: old login adds one', K, "if (!(await this.cfg.signedInRecently(who)))", 'if (false)'],
  ['device: second needs no proof', K, 'if (had.length > 0 && !(await this.verify(who, setupId, proof)))', 'if (false)'],
  ['device: two first ones at once', K, 'if (keys.length !== had.length)', 'if (false)'],
  ['device: two first ones, no lock', K, "await q(`SELECT pg_advisory_xact_lock(7204, hashtext($1))::text`, `${who.orgId}\\n${who.userId}`)", 'void who; void q'],
  ['device: set-up used by another person', K, 'WHERE "id" = $1 AND "organizationId" = $2 AND "userId" = $3 AND "usedAt" IS NULL', 'WHERE "id" = $1 AND $2::text IS NOT NULL AND $3::text IS NOT NULL AND "usedAt" IS NULL'],
  ['device: set-up used twice', K, '"usedAt" IS NULL AND "expiresAt"', '"expiresAt"'],
  ['device: old set-up works', K, '"expiresAt" > $4::timestamptz AND', '$4::timestamptz IS NOT NULL AND'],
  ['device: add proof used to remove', K, '"kind" = $5', '$5::text IS NOT NULL'],
  ['device: last one removed', K, 'if ((await live(q, who)).length <= 1)', 'if (false)'],
  ['device: remove without proof', K, "|| !(await this.verify(who, proof.setupId, proof.assertion))", ''],
  ['device: admin resets own', K, 'if (adminId === who.userId)', 'if (false)'],
  ['device: address without https', K, "|| (u.protocol !== 'https:' && !local)", ''],
  ['device: look-alike address', K, "&& !u.hostname.endsWith(`.${cfg.siteId}`)", '&& !u.hostname.endsWith(cfg.siteId)'],
  ['desk: another person reads a job', PAGE, 'WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3 AND "parentJobId" IS NULL', 'WHERE "organizationId" = $1 AND "id" = $2 AND $3::text IS NOT NULL AND "parentJobId" IS NULL'],
  ['desk: another person lists jobs', PAGE, 'WHERE j."organizationId" = $1 AND j."userId" = $2 AND', 'WHERE j."organizationId" = $1 AND $2::text IS NOT NULL AND'],
  ['desk: asker sees the senior card', PAGE, '(a."seniorUserId" IS NULL AND j."userId" = $3)', '(j."userId" = $3)'],
  ['desk: anyone sees cards', PAGE, '(a."seniorUserId" IS NULL AND j."userId" = $3)', '(a."seniorUserId" IS NULL)'],
  ['desk: too many jobs, no lock', PAGE, "await q(`SELECT pg_advisory_xact_lock(7205, hashtext($1))::text`, `${who.orgId}\\n${who.userId}`)", ''],
  ['desk: model of another firm', START, `WHERE "organizationId" IN ($1, '*') AND "id" = $2 AND "enabled"`, 'WHERE $1::text IS NOT NULL AND "id" = $2 AND "enabled"'],
  ['desk: model turned off', START, `AND "id" = $2 AND "enabled"`, 'AND "id" = $2'],
  ['desk: any coworker name', START, 'if (!findCoworker(input.coworkerId))', 'if (false)'],
  ['record: half characters kept', 'lib/coworkers/record.ts', "text.replace(/\\p{Cs}/gu, '\\uFFFD')", 'text'],
  ['record: cut inside a character', 'lib/coworkers/record.ts', "a.s.length + c.length > max", "a.s.length + 1 > max"],
  ['gate: one stuck clean-up stops the rest', G, 'await one.catch((e: unknown) => broken.push(e))', 'await one'],
  ['gate: a repeat is not noticed', G, 'repeat: hasEffect(def.risk) &&', 'repeat: false &&'],
  ['gate: repeat only looks at finished ones', G, `AND "status" IN ('waiting','approved','running','done','unsure')`, `AND "status" IN ('done')`],
  ['gate: leaver keeps working', G, 'if (!(await this.cfg.stillHere(q, job.organizationId, job.userId)))', 'if (false)'],
  ['policy: allow rule skips a repeat', 'lib/coworkers/policy.ts', "if (i.repeat) return { kind: 'ask'", "if (false) return { kind: 'ask'"],
  ['runner: leaver still costs money', N, 'if (!(await this.cfg.gate.personMayWork(job.organizationId, job.userId)))', 'if (false)'],
  ['runner: fault is silent', N, 'this.cfg.onError?.(job.id, error)', ''],
  ['runner: fault waits a full minute', N, 'Math.min(this.leaseMs, job.runs * RETRY_STEP_MS)', 'this.leaseMs'],
  ['team: helper after Stop', 'lib/coworkers/team.ts', "if (!['planning', 'working'].includes(parent.status))", 'if (false)'],
  ['team: helper steps are extra', 'lib/coworkers/team.ts', 'GREATEST(1, "maxSteps" - $3::int)', 'GREATEST(1, "maxSteps" - 0 * $3::int)'],
  ['door: helpers have their own money', 'lib/coworkers/model-door.ts', `"jobId" IN (SELECT "id" FROM family)`, `"jobId" = $2`],
  ['door: limit on the job misses helpers', 'lib/coworkers/model-door.ts', `"target" IN (SELECT "id" FROM root)`, `"target" = $2`],
  ['labels: typed money is not private', 'lib/coworkers/labels.ts', '(?:lakhs?|crores?', '(?:lakhz|crorez'],
  ['visible: direction marks pass', 'lib/coworkers/visible.ts', '\\p{Cf}\\p{Cs}', '\\p{Cs}'],
  ['visible: long gaps pass', 'lib/coworkers/visible.ts', '{3,}|[ \\t]{12,}', '{3000,}|[ \\t]{12000,}'],
  ['visible: look-alikes pass', 'lib/coworkers/visible.ts', '\\p{Script=Cyrillic}\\p{Script=Greek}', '\\p{Script=Greek}'],
  ['people: tool names that only start the same', TEAMLIST, "name.startsWith(pattern.slice(0, -1))", "name.startsWith(pattern.slice(0, -2))"],
  ['people: collect offered to the model', TEAMLIST, "n !== 'team.collect' && ", ''],
  ['worker: one fault stops everything', WORK, "this.cfg.onError?.(part, error)\n      return null", "this.cfg.onError?.(part, error)\n      throw error"],
  ['sql: firm calls its model private', S2, `CHECK (NOT "isPrivate" OR "organizationId" = '*'),`, ''],
  ['sql: outside model without https', S2, `,\n  CHECK ("isPrivate" OR "address" LIKE 'https://%')`, ''],
]

const filter = process.argv[2] ?? ''
const env = process.env
if (!/@(localhost|127\.0\.0\.1):/.test(env.COWORKERS_TEST_DATABASE_URL ?? '')) {
  console.error('COWORKERS_TEST_DATABASE_URL must point at a database on this computer')
  process.exit(2)
}

// tsx keeps a cache by content, so a restored file is never mistaken for a broken one.
const copy = mkdtempSync(path.join(os.tmpdir(), 'break-it-'))
for (const dir of ['lib', 'coworkers', 'prisma', 'tests/unit/coworkers', 'tests/integration/coworkers', 'tests/coworkers-lab']) {
  mkdirSync(path.dirname(path.join(copy, dir)), { recursive: true })
  cpSync(dir, path.join(copy, dir), { recursive: true })
}
for (const file of ['package.json', 'tsconfig.json']) cpSync(file, path.join(copy, file))
symlinkSync(path.resolve('node_modules'), path.join(copy, 'node_modules'), 'junction')
process.on('exit', () => {
  // The link first, on its own: removing the folder must never reach the real node_modules.
  rmSync(path.join(copy, 'node_modules'))
  rmSync(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
})

const UNIT = 'tests/unit/coworkers/core.test.ts'
const GATE = 'tests/integration/coworkers/gate-pg.test.ts'
const DOOR = 'tests/integration/coworkers/model-door-pg.test.ts'
const FETCH = 'tests/unit/coworkers/queue-outbound.test.ts'
const ENGINE = 'tests/integration/coworkers/engine-pg.test.ts'
const DESK = 'tests/integration/coworkers/desk-pg.test.ts'
const DEVICE = 'tests/coworkers-lab/passkey.lab.ts'
/** Which tests must notice a break in which file. */
function testsFor(file, name = '') {
  if (name.startsWith('memory:')) file = 'notes'
  if (/office|files/.test(file)) return ['tests/unit/coworkers/office.test.ts', 'tests/integration/coworkers/files-pg.test.ts']
  if (/passkeys/.test(file)) return [DEVICE]
  if (/notes|schedules|notify|when|tools-own|start\.ts|0008/.test(file)) return ['tests/unit/coworkers/when.test.ts', 'tests/integration/coworkers/memory-pg.test.ts', DESK]
  if (/forge\.ts|google\.ts/.test(file)) return ['tests/unit/coworkers/tools-google.test.ts', 'tests/integration/coworkers/forge-pg.test.ts']
  if (/desk|worker\.ts|people/.test(file)) return [DESK]
  if (/engine|runner|team/.test(file)) return [ENGINE]
  if (/model-|0002|queue|outbound/.test(file)) return [DOOR, FETCH]
  return [UNIT, GATE, ENGINE, DOOR]
}

let why = ''
/** 'passed', 'failed' (stops at the first failed test) or 'hung'. */
function suite(tests) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', ...tests], { env, cwd: copy })
    let out = ''
    let end = null
    // The test programs it started must go too, or they slow down everything after them.
    const stop = (how) => { if (end) return; end = how; if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(p.pid), '/t', '/f']); else p.kill() }
    const timer = setTimeout(() => stop('hung'), 240_000)
    p.stdout.on('data', (d) => {
      out += d
      if (/^\s*not ok /m.test(out)) { why = out.slice(-1500); stop('failed') }
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      resolve(end ?? (code === 0 ? 'passed' : 'failed'))
    })
  })
}

process.on('SIGINT', () => process.exit(130))

const chosen = MUTATIONS.filter(([name]) => name.includes(filter))
// Each set of tests must pass before anything is broken, or it would "catch" everything.
for (const tests of new Set(chosen.map(([name, file]) => testsFor(file, name).join()))) {
  why = ''
  const how = await suite(tests.split(','))
  if (how === 'passed') continue
  console.error(`the tests fail before any break (${how}): fix that first`, tests, why)
  process.exit(2)
}
const survived = []
for (const [name, file, from, to] of chosen) {
  const target = path.join(copy, file)
  const text = readFileSync(target, 'utf8')
  const unix = text.replace(/\r\n/g, '\n')
  if (unix.split(from).length !== 2) {
    console.log(`BAD   ${name}: text found ${unix.split(from).length - 1} times`)
    survived.push(name)
    continue
  }
  writeFileSync(target, unix.replace(from, () => to))
  const how = await suite(testsFor(file, name))
  // Too slow is not proof that a test noticed.
  const passed = how !== 'failed'
  writeFileSync(target, text)
  console.log(`${how === 'hung' ? 'NO ANSWER' : passed ? 'SURVIVED' : 'caught'}  ${name}`)
  if (passed) survived.push(name)
}
console.log(`${chosen.length - survived.length} of ${chosen.length} breaks caught`)
process.exit(survived.length === 0 ? 0 : 1)
