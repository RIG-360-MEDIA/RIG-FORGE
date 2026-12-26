# AI Coworkers: what a page can use

For whoever builds the next page. Everything below works without the present page in `components/coworkers/`; that page is one way of using it, and `components/coworkers/api.ts` can be taken over as it is.

## The rules of every address

- All stand under `/api/coworkers/`. "reads" is a GET, "does" is a POST with JSON.
- The answer is always `{ data, error }`. `error` is a short fixed word such as `name-taken`; `explain()` in `api.ts` has the sentence for the person.
- The person is known by the usual Forge sign-in. A POST must come from Forge's own address.
- 401: signed out. 404 for everything: coworkers are not turned on for this firm. 503 `restoring`: the database is being put right, try later.
- A file is sent as `application/octet-stream`, with its name in the header `x-file-name` (URL encoded), or in `?name=` for `folder`, `shelf/bring`, `shelf/file` and `schedules/folders`.

## How a job runs

1. `choices` gives the coworkers, the AI models the person may pick, projects and skills.
2. Files go first to `files`, each gives an id. Then `jobs` (POST) begins the job. `may-cost: …` means: show the cost, ask, and send again with `mayCost: true`.
3. `jobs` (GET) is the list with what waits for the person. `jobs/<id>` is one job with its talk, plan, steps, helpers, files and cards. Neither is pushed: ask again every few seconds while the page is seen, slower when it is hidden.
4. A job that is over still takes a new message: `jobs/<id>/say`.
5. Each correction of a file is a new file with the same name. One with `newer` was replaced: show the newest as the result, and the older ones only when the person asks for earlier versions.

## Cards that wait for the person

- **A yes.** Every card has an `id` and a `hash`. The hash stands for exactly what was shown. `yes` takes both back; when something changed since, it is refused and the new card must be shown. Show all of the card, never a shorter form with a yes beside it.
- **`needsDevice`.** First `yes/begin`, then the person's fingerprint, face or PIN, then `yes` with the result (`sayYes()` in `api.ts` does all three).
- **A question.** `answer` with one answer for each question. An answer allows nothing.
- **No.** `no`, with the person's words if they gave any. The coworker reads them.

## Watching live

- `browser/state` says whether a page is open in the job. Ask when the talk opens and after each step on a website, not on and on.
- `browser/stream` gives each new picture as soon as the page looks different (`text/event-stream`, about a minute; then ask again). Stop it when the page is hidden. `useLive.ts` does this.
- `browser/view` begins a line to the live picture, to watch or to drive. `browser/live` and `browser/stream` need that line.
- `browser/hands` takes the wheel, sends the person's own presses and keys, and gives the wheel back ("carry on").

## Never build around these

- Text from websites, files and mails is shown as text, never as HTML.
- Passwords are typed by the person in the live picture, never in a field of the page.
- What a coworker may do is decided on the server. Hiding a button is no safety.

<!-- From here on written by scripts/coworkers/page-list.mjs. Do not change by hand. -->

## Every address (160)

### Jobs and the talk

- **does** `answer/back` Takes an answer back that the coworker has not read yet. The card stands there again.
  - sends: `object({ job: string().max(200), id: string().max(200) })`
- **does** `answer` The person's answer to a coworker's question: words, or a list where several choices may be ticked. It allows nothing by itself.
  - sends: `object({ id: string().max(200), hash: string().max(200), answers: array(union([string().max(2000), array(string().max(500)).min(1).max(10)])).min(1).max(4) })`
- **reads** `choices`
- **does** `edit` The person's own words on a card. It is no yes: the new card, with its new fingerprint, still needs one.
  - sends: `object({ id: string().max(200), hash: string().max(200), changes: record(string().max(40), string().max(60_000)).refine((c) => Object.keys(c).length <= 5) })`
- **reads** `jobs/[id]/again` For a finished job: may the page ask "again by itself?", and with `?form=1` the values that belonged to that one time.
- **does** `jobs/[id]/again` `try`: a job that failed goes on. `repeat`: a finished job done again with new values.
  - sends: `discriminatedUnion('what', [ object({ what: literal('try') }), object({ what: literal('repeat'), projectId: string().max(60).nullable(), files: array(string().max(60)).max(MAX_PER_MESSAGE), values: array(object({ was: string().min(1).max(500), now: string().max(500) })).max(60), }), ])`
- **reads** `jobs/[id]/computers` Which computers this job could work on, which one it does, and how far long work there is ("42 of 100").
- **does** `jobs/[id]/computers` The person chooses. Not while a card for the other computer waits for their yes.
  - sends: `object({ name: string().min(1).max(60) })`
- **does** `jobs/[id]/forget` Takes back one thing that was remembered from this talk.
  - sends: `object({ note: string().min(1).max(100) })`
- **does** `jobs/[id]/limit` The person takes one of their limits back. The coworkers are told in the talk.
  - sends: `object({ limit: string().min(1).max(200) })`
- **reads** `jobs/[id]/looks` What the reader with the firm's checks said about the finished files and the answer of this job. Quotes come from the work: show them as text.
- **does** `jobs/[id]/mark` Thumbs up or down under an answer. The coworker never sees it.
  - sends: `object({ message: string().max(200), good: boolean().nullable(), why: enum(WHYS).nullable().optional(), words: string().max(MOST_MARK_WORDS).optional() })`
- **reads** `jobs/[id]/memory` Which remembered things this job was given, what it wrote down, and a question about a changed draft that belongs under it.
- **does** `jobs/[id]/put-away` "Stop here" on the card of a job that stopped.
  - sends: `object({})`
- **reads** `jobs/[id]/report` The report of one job, for the page.
- **does** `jobs/[id]/report` `ask`: make a Word file of it. `take`: the file, or how far it is.
  - sends: `object({ what: enum(['ask', 'take']) })`
- **reads** `jobs/[id]`
- **does** `jobs/[id]/say` `justAsk`: a question beside the job, which the coworker never sees. `askThem`: the coworker itself shall hear it, also when code could answer.
  - sends: `object({ text: string().min(1).max(MAX_MESSAGE), files: array(string().max(60)).max(MAX_PER_MESSAGE).optional(), askThem: boolean().optional(), justAsk: boolean().optional(), parts: array(object({ from: number().int().min(0), to: number().int().min(0), how: enum(['typed', 'pasted', 'link']) })).max(200).optional(), heardTo: number().int().min(0).max(1_000_000).nullable().optional() })`
- **does** `jobs/[id]/stop-helper`
  - sends: `object({ helper: string().min(1).max(200) })`
- **does** `jobs/[id]/stop`
- **does** `jobs/[id]/take-back` Takes back a message no coworker has read yet.
  - sends: `object({ message: string().min(1).max(200) })`
- **does** `jobs/[id]/title`
  - sends: `object({ title: string().min(1).max(200) })`
- **reads** `jobs/[id]/to-open` Addresses a connected tool wants the person to open. The page shows them in full and never opens one by itself.
- **does** `jobs/[id]/to-open`
  - sends: `object({ actionId: string().max(60), key: string().max(100), opened: boolean() })`
- **does** `jobs/[id]/wake` "Go on with this when a file, an answer or an email comes." `then` is what the person wants done with it.
  - sends: `object({ on: enum(WAKE_ON), projectId: string().max(60).nullable().default(null), mail: object({ name: string().trim().min(2).max(100), address: string().max(254), about: string().trim().min(1).max(200) }).nullable().default(null), outsideToo: boolean().default(false), until: string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).nullable().default(null), then: string().trim().min(3).max(2000), })`
- **reads** `jobs/[id]/workers` Who works on it now: the one that leads, its helpers, and the last thing each did. From the record, not from a model.
- **reads** `jobs`
- **does** `jobs`
  - sends: `object({ mayCost: boolean().optional(), goal: string().min(1).max(MAX_GOAL * 10), coworkerId: string().max(100), modelId: string().max(200).nullable().optional(), projectId: string().max(60).nullable().optional(), skillId: string().max(60).nullable().optional(), blanks: record(string().max(60), string().max(MAX_VALUE)).optional(), shownId: string().max(60).nullable().optional(), files: array(string().max(60)).max(MAX_PER_MESSAGE).optional(), planFirst: boolean().optional(), parts: array(object({ from: number().int().min(0), to: number().int().min(0), how: enum(['typed', 'pasted', 'link']) })).max(200).optional(), strongModelId: string().max(200).nullable().optional() })`
- **does** `no` `did`: the person did it themselves. With words, the coworker reads why and makes a new card. The old card can never be said yes to again.
  - sends: `object({ id: string().max(200), hash: string().max(200), words: string().max(2000).optional(), did: boolean().optional() })`
- **reads** `offers` Cards Forge puts before this person, and the kinds that went quiet.
- **does** `offers`
  - sends: `discriminatedUnion('what', [ object({ what: literal('yes'), id, how: enum(['task']).optional(), projectId: string().max(60).nullable().optional() }), object({ what: literal('no'), id, words: string().trim().max(1000).nullable().optional() }), object({ what: literal('turn'), kind: enum(OFFER_KINDS), on: boolean() }), ])`
- **reads** `problem` What this person told RIG before, with the answers.
- **does** `problem` `look`: exactly what would be sent. `send`: that, and nothing else.
  - sends: `discriminatedUnion('what', [object({ what: literal('look'), ...ask }), object({ what: literal('send'), ...ask, hash: string().max(200) })])`
- **reads** `steps/[id]`
- **does** `steps/undo` Puts the change back on a card. Nothing happens before the person says yes to that card.
  - sends: `object({ id: string().max(60) })`
- **does** `stop-all` Only ever the person's own jobs.
  - sends: `object({})`
- **reads** `usage`
- **reads** `week` What Forge found open when it looked round this week, and whether it looks round at all.
- **does** `week`
  - sends: `object({ on: boolean() })`
- **does** `welcome` "Not now" on the first visit.
  - sends: `object({})`

### Yes, own devices and signing

- **does** `devices/begin`
- **does** `devices/remove/begin` The question one of the person's devices has to answer before a device can be taken off.
- **does** `devices/remove` Takes one of the person's own devices off. Never the last one: for that an admin helps.
  - sends: `object({ id: string().max(2000), setupId: string().max(200), assertion: unknown() })`
- **does** `devices/reset` For somebody who lost their device: an admin of the same firm takes all of that person's devices off. Never one's own.
  - sends: `object({ userId: string().max(60) })`
- **does** `devices`
  - sends: `object({ setupId: string().max(200), name: string().max(200), answer: unknown(), proof: unknown().optional() })`
- **reads** `may` Which parts of the page for looking after coworkers this person has. Each part asks again on its own.
- **reads** `own-rules` The person's own "ask me first" rules, what can be picked, and folders to pick from.
- **does** `own-rules` `try` only looks at what the rule would have done. A rule only ever adds questions.
  - sends: `discriminatedUnion('what', [ object({ what: literal('try'), rule }), object({ what: literal('add'), rule }), object({ what: literal('end'), id: string().min(1).max(60) }), ])`
- **does** `yes/begin`
  - sends: `object({ shown })`
- **does** `yes` Only writes the yes down. The worker carries it out.
  - sends: `z .object({ shown: array(object({ id: string().max(200), hash: string().max(200) })).min(1).max(100), check: object({ stepUpId: string().max(200), assertion: unknown() }).optional(), })`

### Files and folders

- **reads** `files/[id]`
- **reads** `files/[id]/view` The words of a file, for the page. Not ready yet: the worker is taking them out, ask again.
- **does** `files` One file, as plain bytes. It waits here until the message it belongs to is sent.
  - sends: `the bytes of a file`
- **reads** `folder/[id]`
- **does** `folder/remove` For good. Jobs that took a copy keep theirs.
  - sends: `object({ id: string().max(60) })`
- **reads** `folder` What this person's coworkers keep from job to job.
- **does** `folder` One file as plain bytes. `?name=` is what it is called; the same name takes the place of the old one.
  - sends: `the bytes of a file`
- **reads** `keep` How long things are kept, and what is kept on purpose.
- **does** `keep` `try`: how much would go. `set`: from now on. `hold`: this stays. `release`: it may go again. `drop`: delete a talk of one's own.
  - sends: `discriminatedUnion('what', [ object({ what: literal('try'), times }), object({ what: literal('set'), times, seen: object({ talks: n, steps: n, pictures: n, files: n, lines: n }) }), object({ what: literal('hold'), scope: enum(['job', 'person', 'firm']), target: string().max(100), why: string().max(300) }), object({ what: literal('release'), id }), object({ what: literal('drop'), jobId: id }), ])`
- **does** `shelf/bring` Skills from a file. None of them is used before the person has read and accepted it.
  - sends: `the bytes of a file`
- **reads** `shelf/file/[id]`
- **does** `shelf/file` One file that stays with a skill, such as an empty form.
  - sends: `the bytes of a file`
- **reads** `shelf/pack` The person's own skills as one file, to keep or to give to somebody.
- **reads** `shelf` Every skill this person may use with how it went, and those that wait for a yes. `?skill=`: one with its versions and files.
- **does** `shelf`
  - sends: `discriminatedUnion('what', [ object({ what: literal('state'), id, state: enum(['in-use', 'off']) }), object({ what: literal('pin'), id, pinned: boolean() }), object({ what: literal('back'), id, no: int().min(1) }), object({ what: literal('try'), id, jobIds: array(id).max(5).nullable() }), object({ what: literal('use'), id, seen: string().max(8000), anyway: boolean() }), object({ what: enum(['keep-file', 'drop-file']), id, fileId: id }), ])`

### The coworkers’ own browser: watching, taking over, ready steps

- **does** `browser/file` While the person drives: a file from their own device for the box they pressed on the website. As plain bytes.
- **does** `browser/hands` Take over, the person's own mouse and keys, and "carry on".
  - sends: `object({ job: string().max(100), line: string().max(100), do: enum(['take', 'give', 'input']), keep: boolean().optional(), keepSignIn: boolean().optional(), events: array(handsEvent).max(200).optional() })`
- **does** `browser/live` The picture of now. With the number of the last one, an unchanged picture is not sent again.
  - sends: `object({ job: string().max(100), line: string().max(100), since: number().int().optional() })`
- **reads** `browser/recipes` Ready steps for websites: what a coworker suggests, and what the person kept.
- **does** `browser/recipes` The person keeps a suggestion, or removes a recipe. Nothing runs before it is kept.
  - sends: `object({ id: string().max(100), keep: boolean() })`
- **does** `browser/sign-ins/remove` Removes one kept sign-in, and closes the browser that may still know it.
  - sends: `object({ site: string().min(1).max(300) })`
- **reads** `browser/sign-ins` The person's own kept sign-ins: the site and the dates, never what is in them.
- **does** `browser/state` Is there a page open in this job, and whose hands are on it?
  - sends: `object({ job: string().max(100) })`
- **does** `browser/stream` Each new picture as soon as the page looks different, for about a minute. Then the page asks again.
  - sends: `object({ job: string().max(100), line: string().max(100), since: number().int().optional() })`
- **does** `browser/view` Begins a line to the live picture of one job: to watch, or to take over. Good while the page keeps asking.
  - sends: `object({ job: string().max(100), mode: enum(['watch', 'drive']) })`

### The person’s Chrome, PC and programs

- **reads** `computers/add-on` The add-on for the person's own Chrome, made for this Forge.
- **does** `computers/begin` A code for the add-on. A computer can act for this person, so an old or borrowed sign-in is not enough.
- **does** `computers/remove`
  - sends: `object({ id: string().max(100) })`
- **does** `computers/rename` Answers with the name as it is kept: another computer of theirs may have the wanted one already.
  - sends: `object({ id: string().max(100), name: string().min(1).max(60) })`
- **reads** `computers`
- **reads** `programs` Windows programs coworkers may use. Everyone may read the list; an admin changes it, and each person ticks on their PC.
- **does** `programs`
  - sends: `discriminatedUnion('what', [ object({ what: literal('add'), name: string().min(1).max(60), path: string().min(1).max(260), signer: string().min(1).max(120), drawn: boolean() }), object({ what: literal('remove'), id: string().min(1).max(40) }), ])`
- **reads** `rig-access` What RIG may look at in this firm, and how often it did. Admins only.
- **does** `rig-access`
  - sends: `discriminatedUnion('what', [object({ what: literal('give'), jobId: id, hours: number().int(), why: string().max(300) }), object({ what: literal('end'), id })])`
- **does** `shown/change`
  - sends: `discriminatedUnion('what', [ object({ what: literal('remove'), id: string().max(60) }), object({ what: literal('cut'), id: string().max(60), keep: array(number().int().min(0).max(MAX_STEPS)).max(MAX_STEPS), seen: number().int() }), ])`
- **reads** `shown`

### Coworkers, skills and tools

- **reads** `autodesk` Is Autodesk set up, turned on, and connected for this person? Never anything of a key.
- **does** `autodesk`
  - sends: `discriminatedUnion('what', [ object({ what: literal('begin'), comments: boolean() }), object({ what: literal('out') }), object({ what: literal('turn'), on: boolean() }), ])`
- **reads** `autodesk/signed-in` The person comes back from Autodesk. It leads straight on to the page, so the code does not stay in the address bar.
- **does** `mates/back` Puts an older text and tool list back. `seen` is the version on the person's screen.
  - sends: `object({ id: string().max(60), no: number().int().min(1).max(1_000_000), seen: number().int().min(1).max(1_000_000) })`
- **does** `mates/remove`
  - sends: `object({ id: string().max(60) })`
- **reads** `mates`
- **does** `mates`
  - sends: `object({ id: string().max(60).nullable(), name: string().min(1).max(40), does: string().min(1).max(160), instructions: string().min(1).max(6000), tools: array(string().max(20)).max(GROUPS.length), seen: number().int().optional() })`
- **reads** `mates/versions`
- **does** `microsoft/firm` An admin turns Microsoft on or off for the whole firm.
  - sends: `object({ on: boolean() })`
- **reads** `microsoft` Whether this person is signed in to Microsoft, with which account and for what. Never a key.
- **does** `microsoft`
  - sends: `discriminatedUnion('what', [object({ what: enum(['begin', 'choose']), parts }), object({ what: literal('out') })])`
- **reads** `microsoft/signed-in` The person comes back from Microsoft. It leads straight on to the page, so the code does not stay in the address bar.
- **does** `skills/change`
  - sends: `object({ id: string().max(60), what: enum(['keep', 'drop', 'undo', 'remove']), seen: string().max(8000) })`
- **reads** `skills`
- **does** `skills`
  - sends: `object({ scope: enum(['me', 'firm']), name: string().min(1).max(MAX_TOPIC), useWhen: string().min(1).max(MAX_WHEN), steps: string().min(1).max(MAX_SKILL), says: array(string().max(200)).max(MAX_SAYS).optional(), why: string().max(300).nullable().optional() })`
- **does** `tools/change`
  - sends: `discriminatedUnion('what', [ object({ what: enum(['on', 'off', 'back', 'again', 'remove']), id }), object({ what: literal('accept'), id, fingerprint: string().length(64), choices: array(object({ name: string().max(80), risk: enum(RISKS), on: boolean() })).max(100), test }), object({ what: literal('try'), id, test }), object({ what: literal('try-all') }), object({ what: literal('key'), id, secret: string().min(1).max(4000), secretHeader: string().max(50).optional() }), object({ what: literal('edit'), id, actions: array(unknown()).min(1).max(100) }), ])`
- **reads** `tools/client` Read by the sign-in servers of other services, without a login: who Forge is and where people are sent back to. Nothing else is in it.
- **reads** `tools` Added tools, empty for anyone who is not an admin, and the services an admin can add with only a key.
- **does** `tools`
  - sends: `discriminatedUnion('kind', [ object({ kind: literal('mcp'), name: string().min(1).max(60), address: string().max(500), secret, secretHeader: string().max(50) }), object({ kind: literal('service'), name: string().min(1).max(60), address: string().max(500), secret, secretHeader: string().max(50), actions: array(unknown()).min(1).max(100), test }), object({ kind: literal('social'), name: string().min(1).max(60), secret: string().min(1).max(4000), platform: enum(Object.keys(PLATFORMS) as [keyof typeof PLATFORMS, ...Array<keyof typeof PLATFORMS>]), account: string().regex(/^[0-9]{3,40}$/) }), object({ kind: literal('ready'), ready: enum(Object.keys(READY_MADE) as [keyof typeof READY_MADE, ...Array<keyof typeof READY_MADE>]), name: string().min(1).max(60).optional(), secret: string().min(1).max(4000) }), ])`
- **reads** `tools/sign-in` How far each sign-in is. The address in it is for the admin who began: shown in full, opened only by their own click.
- **does** `tools/sign-in`
  - sends: `discriminatedUnion('what', [ object({ what: enum(['begin', 'out']), id }), object({ what: literal('number'), id, clientId: string().min(1).max(2000), clientSecret: string().min(1).max(4000).nullable() }), ])`
- **reads** `tools/signed-in` The admin comes back from a sign-in at another service. It leads straight on to the page, so the code does not stay in the address bar.

### Memory, company papers, registers and boards

- **reads** `boards` Big work laid out as cards. `?id=`: one board with its cards.
- **does** `boards`
  - sends: `discriminatedUnion('what', [ object({ what: literal('make'), ...board.boardSchema.shape, coworkerId: string().max(60), modelId: string().max(200).nullable().optional(), projectId: string().max(60).nullable().optional(), perDay: int().min(1).max(50).optional() }), object({ what: enum(['start', 'pause', 'stop', 'finish']), id }), object({ what: literal('pace'), id, perDay: int().min(1).max(50) }), object({ what: enum(['accept', 'again', 'drop']), id, no }), object({ what: literal('back'), id, no, words: string().trim().min(1).max(2000) }), object({ what: literal('move'), id, no, place: int().min(0).max(1000) }), object({ what: literal('change'), id, no, card: board.cardSchema }), object({ what: literal('add'), id, card: board.cardSchema }), ])`
- **reads** `books` Documents coworkers learned. `?id=`: one with what stands in each chapter.
- **does** `books`
  - sends: `discriminatedUnion('what', [ object({ what: literal('learn'), fileId: id, name: string().trim().min(1).max(200), useWhen: string().trim().min(1).max(500), scope: enum(['me', 'firm']), modelId: string().max(200).nullable().optional() }), object({ what: enum(['use', 'off', 'remove', 'go-on']), id }), ])`
- **reads** `hand-overs` Repeating jobs of someone who left, offered to this person.
- **does** `hand-overs` From a yes on it is this person's own job, with their own rights.
  - sends: `object({ id: string().min(1).max(100), take: boolean() })`
- **does** `notes/answer` `seen` and `before`: exactly what stood on the screen, the new words and the old ones beside them.
  - sends: `object({ id: string().max(60), yes: boolean(), seen: string().max(4000), before: string().max(4000).nullable().optional() })`
- **does** `notes/change` One press on one note: given to every job, wrong, right after all, over, true again.
  - sends: `discriminatedUnion('do', [ object({ do: literal('always'), id, on: boolean() }), object({ do: enum(['wrong', 'right', 'back']), id }), object({ do: literal('end'), id, day: string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), ])`
- **reads** `notes/firm` "About our firm": seven questions. An admin's answer counts at once, anybody else's is a suggestion.
- **does** `notes/firm`
  - sends: `object({ id: enum(FIRM_FORM.map((f) => f.id) as [typeof FIRM_FORM[number]['id'], ...Array<typeof FIRM_FORM[number]['id']>]), text: string().max(1000) })`
- **reads** `notes/habits` Changes the person makes to drafts again and again, and how often a draft goes out as it was written. `firm` is null for all but admins.
- **does** `notes/habits`
  - sends: `object({ id: string().max(60), how: enum(['yes', 'no', 'project']) })`
- **does** `notes/lessons` Learning from older letters: an ordinary job with fixed words. Each lesson waits for a yes, and all of it can be forgotten at once.
  - sends: `discriminatedUnion('do', [ object({ do: literal('start'), forTheFirm: boolean(), files: array(string().max(60)).min(1).max(LESSON_FILES) }), object({ do: enum(['list', 'forget']), jobId: string().max(60) }), ])`
- **does** `notes/look` Before something is forgotten: where else it stands. Or what was true when, all of it or on one day.
  - sends: `discriminatedUnion('what', [object({ id: string().max(60), what: enum(['places', 'history']) }), object({ id: string().max(60), what: literal('day'), day: iso.date() })])`
- **does** `notes/memory` Remembering at all, and learning by itself from talks and changed drafts.
  - sends: `union([object({ on: boolean() }), object({ learning: boolean() })])`
- **does** `notes/remove`
  - sends: `object({ id: string().max(60) })`
- **reads** `notes`
- **does** `notes`
  - sends: `object({ scope: enum(['me', 'project', 'firm']), projectId: string().max(60).nullable(), topic: string().min(1).max(MAX_TOPIC), text: string().min(1).max(MAX_NOTE), replaces: string().max(60).optional(), changed: boolean().optional(), always: boolean().optional(), onlyFor: string().max(100).optional(), })`
- **does** `notes/undo`
  - sends: `object({ id: string().max(60) })`
- **does** `notes/week` One of the few small questions a week about what is remembered.
  - sends: `object({ id: string().max(200), answer: enum(['forget', 'keep', 'still-true', 'one']) })`
- **reads** `notes/when` "When this comes up, say that." Such a line only adds words to a job and allows nothing.
- **does** `notes/when`
  - sends: `discriminatedUnion('do', [ object({ do: literal('add'), phrases: array(string().min(1).max(200)).min(1).max(5), say: string().min(1).max(1000), until: string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), times: number().int().min(1).max(100).nullable() }), object({ do: literal('answer'), id, yes: boolean(), seen: string().max(2000) }), object({ do: literal('pause'), id, paused: boolean() }), object({ do: literal('remove'), id }), ])`
- **reads** `registers/[id]` The whole register as an Excel file.
- **reads** `registers` All registers of this person.
- **does** `registers` Looking into one, and changing it by hand. The rights are the same as for a coworker.
  - sends: `discriminatedUnion('what', [ object({ what: literal('open'), id, state: enum(['open', 'closed', 'all']), words: string().max(200), sort: object({ column: string().max(200), down: boolean() }).nullable(), page: int().min(0).max(1000) }), object({ what: literal('story'), id, rowId: id }), object({ what: literal('make'), name: string().trim().min(1).max(200), columns: array(object({ name: string().trim().min(1).max(200), kind: enum(KINDS), key: boolean() })).min(1).max(60), scope: enum(['me', 'project', 'firm']), projectId: id.nullable() }), object({ what: literal('add'), id, columns: array(string().max(200)).min(1).max(60), rows: array(array(cell).max(60)).min(1).max(500), press: string().min(8).max(80) }), object({ what: literal('change'), id, rowId: id, ver: int().min(1), cells: array(cell).max(60), state }), object({ what: literal('delete-row'), id, rowId: id, ver: int().min(1) }), object({ what: enum(['agree', 'delete']), id }), ])`

### Repeating jobs, reminders, waiting for mail

- **reads** `awaited`
- **does** `awaited` `nudge`: a coworker writes a reminder as a draft. It gives the id of the job.
  - sends: `union([object({ stop: id }), object({ nudge: id })])`
- **does** `mail-notes/held` Somebody else answered a note. It can only be put away: their words never become the person's.
  - sends: `object({ mailId: string().max(200) })`
- **reads** `mail-notes`
- **does** `mail-notes`
  - sends: `object({ mode: enum(NOTE_MODES) })`
- **does** `mail-starts/held` The person decides about an email nobody opened: start the job all the same, or put it away.
  - sends: `object({ mailId: string().max(200), start: boolean() })`
- **does** `mail-starts/remove`
  - sends: `object({ id: string().max(60) })`
- **reads** `mail-starts`
- **does** `mail-starts`
  - sends: `object({ from: string().max(254), words: string().max(200).nullable(), goal: string().max(MAX_GOAL), coworkerId: string().max(100), modelId: string().max(200), projectId: string().max(60).nullable() })`
- **does** `mail-starts/turn`
  - sends: `object({ id: string().max(60), on: boolean() })`
- **reads** `notices`
- **does** `notices`
  - sends: `object({ notices: enum(NOTICES) })`
- **reads** `reminders/[id]/calendar` One reminder of this person as a file for the calendar of their phone or PC. A phone opens it only under its right kind.
- **reads** `reminders` Dates Forge will remind this person of, jobs a coworker will look at again, and people they wait for.
- **does** `reminders`
  - sends: `discriminatedUnion('what', [ object({ what: literal('make'), title: string().trim().min(1).max(200), dates: array(date).min(1).max(REMINDER_LIMITS.dates) }), object({ what: literal('move'), id, on: iso.date(), time: string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }), object({ what: literal('mark'), id, state: enum(['open', 'done', 'dropped']) }), object({ what: enum(['drop', 'drop-look', 'take-back']), id }), ])`
- **does** `schedules/change`
  - sends: `object({ id: string().max(60), change: editSchema })`
- **does** `schedules/end` The person says the goal is reached: it ends for good and stays readable.
  - sends: `object({ id: string().max(60) })`
- **reads** `schedules/files/[id]`
- **does** `schedules/files/remove` `id`: the repeating job. Runs that are over keep what they had.
  - sends: `object({ id: string().max(60), file: string().max(60) })`
- **reads** `schedules/files` Files that go with every run of a repeating job. Empty for one that is not this person's.
- **does** `schedules/files` One file as plain bytes. `?id=` says for which repeating job, `&name=` what it is called; the same name takes the place of the old one.
  - sends: `the bytes of a file`
- **reads** `schedules/folders` Folders of the person's Google Drive with this name, each with its owner: which one do they mean?
- **reads** `schedules/form` Repeating jobs that are ready to use: a name, what it does and the few things it asks.
- **does** `schedules/form` Fills in the form or shows the next dates, with the settings in plain words and why it could not be saved. Nothing is saved here.
  - sends: `discriminatedUnion('what', [ object({ what: literal('sentence'), sentence: string().trim().min(1).max(2000) }), object({ what: literal('ready'), id: string().max(20), answers: record(string().max(40), string().max(1000)) }), object({ what: literal('dates'), rule: anyRuleSchema, extras: extrasSchema.partial() }), ])`
- **reads** `schedules/notes` What a repeating job keeps for its next run. The person may read and correct it.
- **does** `schedules/notes`
  - sends: `object({ id: string().max(60), text: string().max(4000), seenNo: int().min(0) })`
- **does** `schedules/remove`
  - sends: `object({ id: string().max(60) })`
- **reads** `schedules`
- **does** `schedules`
  - sends: `object({ mayCost: boolean().optional(), kind: enum(['job', 'deadlines']), goal: string().max(MAX_GOAL * 10), coworkerId: string().max(100), modelId: string().max(200).nullable().optional(), projectId: string().max(60).nullable(), rule: anyRuleSchema, needsComputer: boolean(), extras: extrasSchema.optional(), files: array(string().max(60)).max(SCHEDULE_FILES.many).optional() })`
- **does** `schedules/run` Runs a repeating job once, now. Its usual times stay as they are.
  - sends: `object({ id: string().max(60), first: boolean() })`
- **reads** `schedules/runs` The runs of one repeating job, newest first, thirty at a time. `?id=`, and `&before=` for older ones.
- **does** `schedules/turn`
  - sends: `object({ id: string().max(60), on: boolean() })`

### Voice and recordings

- **does** `voice/recordings/drop`
  - sends: `object({ id: string().max(60) })`
- **reads** `voice/recordings` How far each recording is written down. A ready one has a `fileId`, to be sent with a message like any file.
- **does** `voice/recordings` A long recording, as plain bytes. It is written down on our own machine and then deleted.
  - sends: `the bytes of a file`
- **does** `voice` The person's own voice becomes text for their message box. The sound is not kept.
  - sends: `the bytes of a file`
- **does** `voice/tidy` Dictated words in a cleaner form. First `text`, then the page asks with `id` until it is there. Only for the person who spoke.
  - sends: `union([object({ text: string().min(1).max(MOST_SPOKEN) }), object({ id: string().max(60) })])`
- **reads** `voice/words` Names and words the speech program should know. `whole`: for the whole firm, admins only.
- **does** `voice/words`
  - sends: `union([object({ word: string().min(2).max(60), whole: boolean() }), object({ drop: string().max(60) })])`

### AI models and money

- **reads** `costs` What the models cost the firm, by model, person and job. `from` and `to` are whole days in Indian time; without them, the last 30 days.
- **does** `models/change` Another model for a talk that is under way, from its next step on. `auto`: Forge chooses.
  - sends: `object({ jobId: id, modelId: id })`
- **reads** `models/check` The models of this firm with their last check. Empty for anyone who is not an admin.
- **does** `models/check` "Check this model": the worker asks it four small things. No setting is changed.
  - sends: `object({ id: string().min(1).max(100) })`
- **reads** `models/compare` `id`: one of the person's own. Without it: their last ones, and for an admin how often each model won.
- **does** `models/compare`
  - sends: `discriminatedUnion('what', [ object({ what: literal('ask'), question: string().max(8000), left: id, right: id }), object({ what: literal('pick'), id, pick: enum(['left', 'right', 'same']) }), object({ what: literal('stop'), id }), ])`
- **reads** `models/firm` Without `look`: the firm's models, for an admin. With it: how far the worker is with asking the service.
- **does** `models/firm`
  - sends: `discriminatedUnion('what', [ object({ what: literal('look'), service: string().max(40), address: string().max(300).nullable(), key: string().min(1).max(600) }), object({ what: literal('add'), lookId: id, remote: string().min(1).max(200), details }), object({ what: literal('change'), id, details }), object({ what: literal('key'), id, key: string().min(1).max(600) }), object({ what: literal('turn'), id, on: boolean() }), object({ what: literal('remove'), id }), ])`
- **reads** `models/money` The person's own money, and for an admin the firm's with who asks for more.
- **does** `models/money`
  - sends: `discriminatedUnion('what', [ object({ what: literal('limit'), scope: enum(['firm', 'user', 'job']), person: id.nullable(), rupees }), object({ what: literal('ask'), jobId: id, words: string().max(500) }), object({ what: literal('answer'), id, rupees }), ])`
- **does** `models/pick` What the picker shows. It changes nothing; it is sent as a POST because what was typed so far must not stand in an address.
  - sends: `object({ coworkerId: id.optional(), jobId: id.optional(), goal: string().max(8000).optional(), files: boolean().optional(), skillId: id.optional() })`
- **reads** `models/side` Which model reads pictures, hears speech, searches by meaning and looks for tricks. For an admin.
- **does** `models/side`
  - sends: `object({ side: enum(SIDES), modelId: string().min(1).max(100).nullable() })`
- **reads** `models/usual` The usual models: a person's own, for one coworker or for all, and the admin's for the firm.
- **does** `models/usual`
  - sends: `object({ coworkerId: id.nullable(), forAll: boolean(), modelId: id.nullable() })`

### For admins

- **reads** `alerts` What is wrong now, what was, and who is told. Admins only.
- **does** `alerts`
  - sends: `object({ userId: string().min(1).max(100) })`
- **reads** `callers` The addresses other programs can call. With `?id=`: what came in there lately.
- **does** `callers` `add` and `new-key` show the key once. `start` and `drop` answer one call that waits for the person.
  - sends: `discriminatedUnion('what', [ object({ what: literal('add'), caller: object({ name: string().min(1).max(60), goal: string().min(1).max(8000), coworkerId: id, modelId: id.nullable().optional(), projectId: id.nullable(), thing: string().max(200).nullable(), askMe: boolean(), fits: array(object({ field: string().min(1).max(200), is: enum(['same', 'not', 'has']), value: string().min(1).max(200) })).max(5), }), }), object({ what: enum(['accept', 'pause', 'resume', 'end', 'new-key', 'start', 'drop']), id }), ])`
- **does** `calls/[id]` Another program calls here to start a job. No login: only the signature counts (see call-sign.ts).
- **reads** `firm-checks` The firm's own checks of finished work. Everyone may read them and put one forward; an admin turns it on.
- **does** `firm-checks`
  - sends: `discriminatedUnion('what', [ object({ what: literal('add'), check: object({ name: string().min(1).max(80), kinds: array(enum(THING_KINDS)).min(1).max(5), onlyFor: string().max(120).nullable(), level: enum(LEVELS), text: string().min(1).max(600), projectId: id.nullable().optional(), clientId: id.nullable().optional() }) }), object({ what: literal('accept'), id, hash: string().min(1).max(100) }), object({ what: literal('end'), id }), ])`
- **reads** `health` `worker`: whether anything can run just now. `troubles`: what often fails, only for an admin, else null.
- **does** `leave-firm/file` One of the packed files, or the written confirmation once everything is deleted. Taking one is written down, so it is no link.
  - sends: `discriminatedUnion('what', [object({ what: literal('part'), no: number().int().min(1).max(100_000) }), object({ what: literal('confirmation') })])`
- **reads** `leave-firm` Where it stands. Admins only.
- **does** `leave-firm` `begin`: stop everything and pack it. `stay`: call it off. `delete`: the second yes, with the company's name typed.
  - sends: `discriminatedUnion('what', [ object({ what: literal('begin'), check }), object({ what: literal('stay') }), object({ what: literal('delete'), name: string().max(300), hash: string().max(200), withoutFiles: boolean(), check }), ])`
- **reads** `leave-person` Who works here, who has left, and how it went with what was offered to colleagues. Admins only.
- **does** `leave-person` `look`: what will happen, nothing is changed. `leave`: now. It can be pressed twice.
  - sends: `discriminatedUnion('what', [ object({ what: literal('look'), userId: id }), object({ what: literal('leave'), userId: id, seen: string().max(200), handTo: record(id, id).optional(), senior: id.nullable().optional() }), ])`
- **reads** `record/check` Works out every link of the firm's record again.
- **does** `record/file` A table to keep. Taking it is itself written into the record.
  - sends: `the bytes of a file`
- **reads** `record/fill`
- **reads** `record`
- **reads** `rig` How it goes in every firm, in numbers. Only for the people on RIG's list; for all others this address is not there.
- **does** `rig` `look`: a job that a firm lets RIG see. `answer`: to a problem somebody sent. `tell`: who hears when Forge itself fails.
  - sends: `discriminatedUnion('what', [ object({ what: literal('look'), id }), object({ what: literal('answer'), id, reply: string().max(2000), close: boolean() }), object({ what: literal('tell'), userId: id }), ])`
- **reads** `rights` What an admin has closed for whom, and all that can be picked.
- **does** `rights` `try`: whom it would touch, nothing is stored. `close`: from now on they cannot use it. `open`: they can again.
  - sends: `discriminatedUnion('what', [ object({ what: literal('try'), right: ask }), object({ what: literal('close'), right: ask }), object({ what: literal('open'), id }), ])`
- **does** `rules/end`
  - sends: `object({ id: string().max(100), hash: string().max(200), check: object({ stepUpId: string().max(200), assertion: unknown() }).optional() })`
- **reads** `rules`
- **does** `rules`
  - sends: `object({ rule: ruleAsk, check: object({ stepUpId: string().max(200), assertion: unknown() }) })`
- **does** `rules/try` Reads only: what this rule would have done with the last actions. Nothing is kept.
- **reads** `setup` What is ready and what is missing in this firm, worked out now. Admins only.
- **reads** `switches` What is stopped, for everyone, but a colleague's stop only for admins. What could be stopped, for admins only.
- **does** `switches` Stopping is one tap for an admin. Letting them work again needs the admin's device check for exactly this switch.
  - sends: `discriminatedUnion('on', [ object({ on: literal(false), scope, target }), object({ on: literal(true), scope, target, hash: string().max(200), check: object({ stepUpId: string().max(200), assertion: unknown() }) }), ])`
