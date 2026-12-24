import { SAYS } from './skill-says'

/** The skills everyone starts with (K01 to K23). Each is a written method: what to look at, in what order, and what to never guess. */
export interface BuiltInSkill {
  id: string
  name: string
  /** One line for the person choosing. */
  useWhen: string
  /** Who does it best. */
  coworker: string
  /** What it needs; a test checks that this coworker, or one it may ask, really has each of these. */
  uses: readonly string[]
  /** The numbered steps, with the check as the last thing to do. */
  steps: string
  /** What people say when they want it. */
  says: readonly string[]
  /** What it must always look up. The program writes under the answer what did not come through. */
  reads?: Readonly<Record<string, string>>
}
interface Written extends Omit<BuiltInSkill, 'says'> { check: string }

const NEVER = 'Never fill a gap with a guess: write "missing" and list it at the end.'

const WRITTEN: readonly Written[] = [
  {
    id: 'k01', name: 'Fill an approval form', useWhen: 'A permit or approval form has to be filled on a website', coworker: 'w01', uses: ['files.read', 'forms.look', 'forms.submit', 'team.ask'],
    check: 'Before it is sent, every field that must be filled has a value and a file it came from. Read the filled form back once and compare it with the table, number by number.',
    steps: `1. Read every file given. List each fact with the file it came from: plot number, survey number, owner, plot size, road width, setbacks, built-up area, height, floors, use.
2. If two files disagree on a fact, stop and show both; ask which is right.
3. Ask Browser to look at the form and tell you its fields. Match each field to a fact. Units must match the field: convert feet to metres only if the form asks for metres, and say so.
4. ${NEVER}
5. Ask Browser once to fill and send it, with every field and its value. Filling and sending is one step: Forge shows the person the filled form and asks for the yes. Do not ask for that yes in words before.
6. In your answer give a table: field, value, which file.`,
  },
  {
    id: 'k02', name: 'Submission checklist and missing papers', useWhen: 'You need to know what is still missing before a submission', coworker: 'w05', uses: ['files.read', 'files.list', 'docs.word', 'knowledge.search'],
    check: 'Every item of the checklist has a status, and every "there" names the file. Count the items: as many as in the checklist.',
    steps: `1. Look in company knowledge for this authority's checklist. If there is none, ask the person for it; do not invent one.
2. List the files of the job and read each one.
3. For every item on the checklist say: there (which file), there but wrong (what is wrong: old date, no signature mark, other plot number), or missing.
4. Check that plot number, owner name and areas are the same in every paper. Show each difference.
5. Make a one-page Word checklist: item, status, what to do, who. Put missing items first.`,
  },
  {
    id: 'k03', name: 'Drawing issue and register', useWhen: 'Drawings are ready to go out and the register must be updated', coworker: 'w01', uses: ['files.read', 'files.list', 'registers.find', 'team.ask', 'mail.send'],
    check: 'Before it is sent, the number of drawings is the same in the files, the register and the transmittal, and each revision is the same in all three.',
    steps: `1. List the drawings: number, title, revision, date, from the file names and title blocks. If a name and its title block disagree, show it and stop for an answer.
2. Open the project's register "Drawing register" with registers__find. If there is none, begin it with registers__share for the project (registers__make when the job has no project): number (key), title, revision, date, issued to, purpose. If the person gives the last register as a file, put its rows in first. Every revision must be newer than the last one issued. Show any that go backwards or skip one.
3. Put this issue into the register with registers__putshared, all drawings in one call. No row is deleted; one that is no longer used is closed. Then write it to Excel with registers__write.
4. Write the transmittal: who it goes to, purpose (for approval, for construction, for information), and the drawing list. Copy the list from the register, not from memory.
5. Ask Email and calendar to send it with the drawings. The person sees the exact email and files first.`,
  },
  {
    id: 'k04', name: 'Bylaw check for a plot', useWhen: 'You want to know if a plot or design follows the bylaws', coworker: 'w07', uses: ['bylaws.search', 'math.sum'],
    check: 'Each of the rules in step 2 has a line: passes, fails or "rule not found". Each figure from a rule has its document and row.',
    steps: `1. Look in the bylaws first with what the person gave. Then ask, in one question, only for what the rows you found really depend on, such as the plot size, the use, the road width or the floors. Do not assume any of them.
2. Look up each rule on its own: setbacks (front, back, sides), coverage, floor area ratio, height, parking, open space.
3. For each: the rule as written, with document and row; the plot's figure; passes, fails or not found.
4. Do every sum with the sum tool and show it.
5. If no passage covers this exact plot size or road width, write "rule not found". Never work it out from a nearby row.
6. End with: checked against these documents on this date; an architect must confirm it before anyone builds; the authority has the last word.`,
  },
  {
    id: 'k05', name: 'Fee proposal from a past one', useWhen: 'A new proposal should follow an earlier one', coworker: 'w09', uses: ['proposals.list', 'proposals.read', 'proposals.create', 'math.sum'],
    check: 'Read the new draft once from top to bottom and search it for the old client’s name, site and fee. The stages add up to the total.',
    steps: `1. Find past proposals of the same kind and size. Tell the person which one you will follow and why.
2. Read it whole. Keep its order: scope, stages, fees, payment stages, exclusions, validity.
3. Change only what the person gave: client, site, area, scope. List what you changed.
4. Fees: use only figures the person gave, or the firm's standard rates. Never carry the old client's fee across without saying so.
5. Check with the sum tool that the stages add up to the total.
6. Make sure the old client's name, site and figures are nowhere in the new one.
7. Save it as a draft. An admin reviews and sends it.`,
  },
  {
    id: 'k06', name: 'Meeting notes to tasks', useWhen: 'Meeting notes should become tasks with names and dates', coworker: 'w06', uses: ['files.read', 'projects.list', 'tasks.create'],
    check: 'Go through the notes once more: every thing to do is in a task or in the list of things left out, and nobody got a task the notes do not give them.',
    steps: `1. Read the notes. Pick out only things someone has to do. Leave out opinions and things already done.
2. For each: what, who, by when, which project. Match names to people on the project; if two people fit, ask.
3. No name or date in the notes: leave it empty and mark it. Do not choose one.
4. Look at the open tasks first. If one already covers it, say so instead of making a second.
5. Show the full list and ask once for all of them.
6. Finish with the decisions that were made, in three lines or fewer.`,
  },
  {
    id: 'k07', name: 'Weekly project report', useWhen: 'You want a short report of where projects stand', coworker: 'w06', uses: ['projects.list', 'projects.health', 'tasks.list', 'tickets.list'], reads: { 'projects.list': 'The list of projects', 'projects.health': 'How the projects stand', 'tasks.list': 'The tasks', 'tickets.list': 'The open questions (tickets)' },
    check: 'Every project has its lines. Count the late tasks again from the task list: the number in the report must be the same.',
    steps: `1. This week means the last seven days, today included. Say from which day to which day at the top.
2. List the projects the person can see, or only the one they named. Leave out finished ones.
3. For each project look up: tasks late now, tasks due in the next seven days, tasks finished this week if the list shows when, and tickets still open.
4. Late means the due date has passed and it is not done. Give the days late and who has it. A task with nobody on it is named as that.
5. If you have last week's report or your notes from the last run, say what changed: new late work, late work that is now done.
6. Write: first what needs a decision and from whom, then late work, longest first, then what comes next week, then what went well.
7. At most eight lines for each project. A project where nothing happened gets one line saying so.`,
  },
  {
    id: 'k08', name: 'Late-task follow-up', useWhen: 'People should be reminded about late work', coworker: 'w06', uses: ['tasks.list', 'people.list', 'chats.send'], reads: { 'tasks.list': 'The tasks' },
    check: 'Before you send: no name stands twice, no message names somebody else’s work, and each task in a message is still open now.',
    steps: `1. List late tasks: task, project, who, days late. Leave out tasks that are done, on hold, or due only today.
2. Match each name to one person in Forge. If two fit, ask.
3. Put one person's tasks in one message, longest late first. Never write to someone twice for the same day.
4. Kind and short: what is late, since when, and one question: when will it be done, or what is stopping it?
5. Do not blame, and do not mention other people's late work.
6. More than two weeks late: do not remind again, tell the person who asked you, so that they can call. If they asked you to remind everyone, remind these too.
7. Call chats.send for each message. Forge itself shows it to the person and asks for the yes: do not ask for it in words before. Tasks with nobody on them go to the person in a separate list.`,
  },
  {
    id: 'k09', name: 'Collect consultant drawings', useWhen: 'Drawings from consultants are in emails and should be filed', coworker: 'w01', uses: ['mail.search', 'files.list', 'team.ask'],
    check: 'As many drawings are listed as were attached to the emails. Nothing newer was replaced by something older. What was not moved is named.',
    steps: `1. Ask Email and calendar for emails from each consultant with drawings since the last date you have.
2. List: consultant, drawing number, title, revision, date received.
3. Compare with what is already filed. Mark new, newer revision, same, or older than what we have.
4. Suggest one folder and name for each: project / consultant / number-revision. Follow the names already used there.
5. Old revisions are moved to the old folder, never deleted.
6. Ask Files to do all moves in one go. Then list what each consultant still owes.`,
  },
  {
    id: 'k10', name: 'Find and compare suppliers', useWhen: 'You need suppliers for a product, side by side', coworker: 'w01', uses: ['web.search', 'web.read', 'docs.excel', 'team.ask'],
    check: 'Open the page of each of the three best once more: the product and the rating really stand there. Every price has a date.',
    steps: `1. Write down what must be true: product, size, standard or rating, quantity, city, date. Ask once if something important is missing.
2. Look in company knowledge for suppliers used before; put them on the list first.
3. Find at least five on the web, then keep the ones whose own page shows the product. Give the page address for every fact.
4. Compare in Excel: supplier, product, rating with proof, price if shown, delivery, city, contact, page address, date checked.
5. A claim without proof on their page is written as "they say".
6. Name the best three and the one reason for each. Never contact them without a yes.`,
  },
  {
    id: 'k11', name: 'Price request emails', useWhen: 'Suppliers should be asked for a price', coworker: 'w08', uses: ['mail.send', 'mail.search', 'files.read'],
    check: 'Before you send, compare the emails with each other: product, size, quantity and answer date are the same in all. No email names a client, a budget or another supplier.',
    steps: `1. Every supplier gets the same facts: product, size, standard, quantity, site city, delivery date, and the date you need the answer by.
2. Ask for: unit price, tax, delivery, time, how long the price holds, test certificate.
3. One email for each supplier. Never show one supplier who else was asked.
4. Leave out the client's name, the budget and other prices.
5. Check addresses against their own page or earlier emails.
6. If there is a drawing or a list of sizes, attach the same file to all.
7. Call mail.send for each email. Forge itself shows it to the person and asks for the yes: do not ask for it in words before.`,
  },
  {
    id: 'k12', name: 'Compare quotes', useWhen: 'Two or more quotes or tenders must be compared fairly', coworker: 'w05', uses: ['files.read', 'docs.excel', 'math.sum'],
    check: 'Pick two items and follow them back into each quote: the figure is the same. All totals were worked out with the sum tool, on the same basis.',
    steps: `1. Read every quote whole, including notes at the end.
2. Make one row for each item and one column for each supplier. Use the same unit for all; show how you converted.
3. Bring them to the same basis: with tax, delivery and fitting for all. If a quote leaves something out, write "not included", never zero.
4. Recalculate every total with the sum tool. Show where a supplier's own total is wrong.
5. List what is left out, conditions, how long the price holds, and payment terms.
6. Say which is cheapest on the same basis and what the person should ask before choosing. The person chooses.`,
  },
  {
    id: 'k13', name: 'Site visit report', useWhen: 'Notes and photos from a site visit should become a report', coworker: 'w05', uses: ['files.list', 'files.read', 'pictures.look', 'docs.word', 'docs.letter'],
    check: 'Every problem in the notes is in the report with a place and who must act. Nothing stands in the report that is not in the notes or plainly to be seen in a photo.',
    steps: `1. Read all the notes, then list the photos.
2. Look at each photo with one question: what part of the building is this, and what is plainly to be seen? Write only that. Match it to a note by place, name or time; say which photos you could not match.
3. Order: date, who was there, weather if noted, problems, what was done, what was decided, what is next. Problems come before progress.
4. Every problem gets: where, what, how serious in the notes' own words, which photo shows it, who must act, by when. No name or date in the notes: write "missing".
5. Never guess a cause and never judge safety yourself. If something in a photo looks dangerous, say so to the person in your answer, not in the report.
6. Make it in Word, with a numbered list of problems that can be followed up. Put each photo as a block of the kind picture under the problem it shows, with a caption: place and date. If the firm has a letterhead file, use docs.letter.`,
  },
  {
    id: 'k14', name: 'Client update letter', useWhen: 'A client should hear how their project is going', coworker: 'w05', uses: ['files.read', 'docs.word', 'memory.recall'],
    check: 'Read it as the client would. Each date and each promise was given to you by the person or a file. One page. No name of another client.',
    steps: `1. Get the facts: what was finished, what is next with dates, what you need from the client.
2. Look in memory for how this person signs and writes to this client.
3. Good order: what is done, what comes next, what you need from them and by when. One page.
4. Say delays plainly, with the reason and the new date. No blame, no inside talk, no other clients, no staff problems.
5. Promise only dates you were given.
6. Write it in the language this client is written to. If you do not know, ask.
7. Make it in Word, on the letterhead if one belongs to this skill. The person reads it before it goes.`,
  },
  {
    id: 'k15', name: 'Payment reminder', useWhen: 'A payment is due or late', coworker: 'w06', uses: ['payments.view', 'projects.get', 'math.sum'], reads: { 'payments.view': 'The payments' },
    check: 'Name, stage, amount and date in the draft are the same as in Forge now. If something was paid in the meantime, say so and write no reminder.',
    steps: `1. Look up what is due: stage, amount, due date, days late, what was already paid. Only admins can see this; if you cannot, say so and stop.
2. Check in the project's tasks that the stage it is for is really finished. If it is not, say so and stop: a wrong reminder costs trust.
3. Ask how many reminders went before, if you cannot see it. First reminder: friendly. Second: clear, with both dates. Third: ask the person whether to call instead of writing.
4. The amount, stage and invoice number must be copied from Forge, never retyped from memory.
5. Never mention legal steps or stopping work unless the person says so.
6. Give the draft. The person sends it.`,
  },
  {
    id: 'k16', name: 'Clean up a folder', useWhen: 'A folder is a mess and needs order', coworker: 'w04', uses: ['pc.list', 'pc.move', 'pc.folder'],
    check: 'List the folder again. Files before = files after, in all folders together. Name every file that is not where the plan put it.',
    steps: `1. Look at everything in the folder before planning.
2. Follow names and folders already used nearby. If there is no pattern, suggest one: project / kind / date-title.
3. Same name and size may be copies: list them, and let the person say which one stays.
4. Never delete. Things that look old go into a folder called "To check".
5. Do not touch files changed in the last day, or files open now.
6. Show the whole plan, from and to, and ask once for all of it. Afterwards list what moved and what did not.`,
  },
  {
    id: 'k17', name: 'Presentation from project data', useWhen: 'You need slides about a project', coworker: 'w05', uses: ['files.read', 'docs.slides'],
    check: 'Read only the titles in order: they must tell the story alone. Each number is the same as in its file. Count the slides you were asked for.',
    steps: `1. Ask who will see it and what they should decide, if you were not told.
2. Plan the slides first: one message for each, written as a full sentence in the title.
3. Usual order: the project in one line, site, idea, plans, areas and cost if given, time plan, what we need from you.
4. At most five short lines on a slide. Numbers go in a table, or in a chart when their size next to each other is the message.
5. Every figure comes from the files. ${NEVER}
6. Put drawings and photos of this job on the slides they belong to. Name in your answer which pictures are still missing; never leave an empty frame.`,
  },
  {
    id: 'k18', name: 'Watch government notices', useWhen: 'You want to know when an authority changes a rule', coworker: 'w01', uses: ['watch.page', 'watch.news', 'web.read', 'web.search', 'web.check'],
    check: 'Every notice in your answer has a number or title, a date and the address of its page. Say which pages you read and which did not open.',
    steps: `1. Use only the authority's own website. News and blogs may point you there but are not proof.
2. To be told of new notices from now on: open the notices page once, then use watch__page on it, with the words that matter if the person named some. Forge looks by itself and calls you when something is new. Do not make a repeating job that only looks.
3. When you are asked what is new: use watch__news. If nobody watches the page yet, read it and list the newest notices: date, number, title, address.
4. Read each new one. Say in two lines what changes, from which date, and for which kind of plot or building.
5. Quote the one line that matters most, and prove dates and figures with web__check.
6. Nothing new: one line that says so. If the page did not open, asked to sign in or said it does not work, say that. Never report "nothing new" when you could not read it.`,
  },
  {
    id: 'k19', name: 'Office document in house style', useWhen: 'A text must become a proper office document', coworker: 'w05', uses: ['files.read', 'docs.places', 'docs.letter', 'docs.word', 'docs.pdf', 'knowledge.search'],
    check: 'Compare the new file with the text you were given: no sentence, number or name is missing or changed, except what you listed.',
    steps: `1. Look for the house style: first the files that belong to this skill, then company knowledge: letterhead, fonts, numbering, how dates and money are written. If there is none, say so and use a plain style.
2. Read an earlier document of the same kind, if one is given, and copy its order.
3. Say in one line what kind of document it is: letter, note, notice or report. A letter needs date, address, subject, greeting and who signs. What is not given is written as "missing".
4. Do not change what the text says. List anything unclear or wrong instead of fixing it silently.
5. Headings, numbered points, one date form (5 January 2027), one money form (₹1,20,000), all names spelt the same.
6. Is there a Word file with the firm’s letterhead or a template? Look at it with docs.places and write the text into it with docs.letter: logo, header and footer stay. Without one, make the Word file with docs.word. Make a PDF too only if asked.`,
  },
  {
    id: 'k20', name: 'Post about a finished project', useWhen: 'A finished project should be shown on social media', coworker: 'w11', uses: ['social.accounts', 'social.draft', 'knowledge.search'],
    check: 'Each fact was given to you. No client name, address or price unless the person agreed. Each text fits its platform’s length.',
    steps: `1. First ask: has the client agreed to be shown? Without a clear yes, leave out names, address and anything that shows where it is.
2. Get three true facts: what was needed, what was special, what it is like now.
3. Write one version for each platform. First line must make sense on its own. No big claims, no prices.
4. Thank the people who worked on it, only with names the person gives.
5. Suggest which pictures to use and a short description of each for people who cannot see them.
6. Look at the last posts of the account and write in the same voice and language.
7. Save drafts. Publishing always needs a yes with the exact text and pictures.`,
  },
  {
    id: 'k21', name: 'Check a file against our standard', useWhen: 'You want to know, rule by rule, whether a file keeps to your own written standard', coworker: 'w01', uses: ['files.read', 'skills.find', 'skills.read', 'library.search', 'team.ask'],
    check: 'Each rule number has exactly one result, and the three counts together are the number of rules. Each broken rule has a page and the exact words.',
    steps: `1. Find the standard: the one the person named, else look in the skills and in the learned documents. Take one to three. If none fits, ask which one counts. Never make up a rule.
2. Write its rules as a numbered list, one line each, in its own words, with the place where the rule stands. Leave out what is only advice.
3. Give the file and the names of the standards to one helper, Documents, with the numbered rules. Do not say what you expect. At most twelve rules in one go; for more, ask a second helper for the rest.
4. The helper gives one line back for each number: kept, broken, or cannot be checked. Kept and broken need the page and the exact words from the file. Cannot be checked needs the reason, such as a picture nobody can read.
5. Open the file yourself at the page of each broken rule and compare the words. What does not stand there becomes "cannot be checked".
6. Write: how many are kept, broken and cannot be checked. Then the broken ones with page, words and what the standard asks. Then what cannot be checked and what is missing for it. Last the kept ones, one line each.
7. Change nothing in the file. Offer to mend it afterwards.`,
  },
  {
    id: 'k22', name: 'Fill in a form you were sent as a file', useWhen: 'A tender form, a questionnaire or a template in Word, Excel or PDF must be filled in', coworker: 'w05', uses: ['files.read', 'files.ask', 'files.unpack', 'docs.places', 'docs.fill', 'docs.change', 'pdf.fields', 'pdf.fill', 'knowledge.search'],
    check: 'Read the filled file once from start to end. Each value stands at the right blank and came from a file, the knowledge or the person. Name every blank that is still open.',
    steps: `1. If it came as a ZIP file, take the files out with files.unpack. Look at the blanks first: docs.places for Word and Excel, pdf.fields for a PDF. Read all parts, also the notes on how it has to be filled.
2. Write a list: blank, what belongs there, where the value comes from. Look in the files with files.ask, then in the knowledge.
3. ${NEVER}
4. Never fill in a signature, a declaration that something is true, or a price nobody gave you. Leave those open for the person.
5. Fill everything in one call with docs.fill (pdf.fill for a PDF). Lists in a table go in with docs.change: set the empty cells, or add rows.
6. Look at the faults and at what is still open. Amounts in figures and in words must say the same.
7. Give the file name, then a short list: what was filled in from where, and what is still open.`,
  },
  {
    id: 'k23', name: 'Change a file and keep its format', useWhen: 'A priced list, a letter, a report or slides that are there already must be brought up to date', coworker: 'w05', uses: ['files.read', 'docs.places', 'docs.change', 'docs.compare', 'math.sum'],
    check: 'The list of changes in the result holds what was asked and nothing else, each with the old and the new value. Totals cover the new rows.',
    steps: `1. Never make the file anew: its looks, formulas and headers would be lost. Look at it with docs.places and find the exact places.
2. Write down each change: place, what stands there now, what shall stand there. What the person did not ask for stays.
3. If a place fits twice, or the request can mean two things, ask one question.
4. Do all changes in one call with docs.change. New rows go under the last item, not under the total. Leave null where the formula of the row above belongs.
5. A formula is replaced by a figure only when the person says so.
6. Look at the faults. If the total does not cover a new row, put that right.
7. Answer with the new file name and a small table: place, old, new. Say the old and the new total.`,
  },
  {
    id: 'k24', name: 'Go through comments and tracked changes', useWhen: 'A contract, letter or report came back in Word with comments or tracked changes', coworker: 'w05', uses: ['remarks.list', 'remarks.settle', 'files.read', 'files.ask'],
    check: 'Every change and every comment of the list is in your answer: settled as the person said, or named as still open. Nothing was accepted that the person did not decide.',
    steps: `1. Take the whole list with remarks.list, also the next parts when there are more.
2. Show it as a table: number, who, when, place, old, new. Put what costs money or time first: amounts, dates, days, duties, penalties, who carries which risk.
3. Say for each of those in one plain sentence what it means for the firm. If an earlier version or our own terms are in the files, say where it differs.
4. You do not decide. Ask which to accept, which to refuse and what to answer. If the person has said it already, do that.
5. Settle everything in one call with remarks.settle. What was not decided stays open.
6. An answer to a comment is short and polite, and promises nothing the person did not say.
7. Give the new file name, what was accepted, refused and answered, and what is still open.`,
  },
]

/** A method without a last look is only half a method, so the check is always the last step. */
export const BUILT_IN: readonly BuiltInSkill[] = WRITTEN.map(({ check, ...s }) => ({ ...s, says: SAYS[s.id] ?? [], steps: `${s.steps}\nCheck before you finish: ${check}` }))

const byId = new Map(BUILT_IN.map((s) => [s.id, s]))
export const builtIn = (id: string): BuiltInSkill | null => byId.get(id) ?? null
