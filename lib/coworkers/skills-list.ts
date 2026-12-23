/** The skills everyone starts with (K01 to K20). Each is a written method: what to look at, in what order, and what to never guess. */
export interface BuiltInSkill {
  id: string
  name: string
  /** One line for the person choosing. */
  useWhen: string
  /** Who does it best. */
  coworker: string
  /** What it needs; a test checks that this coworker, or one it may ask, really has each of these. */
  uses: readonly string[]
  steps: string
}

const NEVER = 'Never fill a gap with a guess: write "missing" and list it at the end.'

export const BUILT_IN: readonly BuiltInSkill[] = [
  {
    id: 'k01', name: 'Fill an approval form', useWhen: 'A permit or approval form has to be filled on a website', coworker: 'w01', uses: ['files.read', 'forms.look', 'forms.submit', 'team.ask'],
    steps: `1. Read every file given. List each fact with the file it came from: plot number, survey number, owner, plot size, road width, setbacks, built-up area, height, floors, use.
2. If two files disagree on a fact, stop and show both; ask which is right.
3. Ask Browser to look at the form and tell you its fields. Match each field to a fact. Units must match the field: convert feet to metres only if the form asks for metres, and say so.
4. ${NEVER}
5. Show the person a table: field, value, which file. Wait for them to say it is right.
6. Then ask Browser to fill and send it. The person sees the filled form and gives the last yes.`,
  },
  {
    id: 'k02', name: 'Submission checklist and missing papers', useWhen: 'You need to know what is still missing before a submission', coworker: 'w05', uses: ['files.read', 'files.list', 'docs.word', 'knowledge.search'],
    steps: `1. Look in company knowledge for this authority's checklist. If there is none, ask the person for it; do not invent one.
2. List the files of the job and read each one.
3. For every item on the checklist say: there (which file), there but wrong (what is wrong: old date, no signature mark, other plot number), or missing.
4. Check that plot number, owner name and areas are the same in every paper. Show each difference.
5. Make a one-page Word checklist: item, status, what to do, who. Put missing items first.`,
  },
  {
    id: 'k03', name: 'Drawing issue and register', useWhen: 'Drawings are ready to go out and the register must be updated', coworker: 'w01', uses: ['files.read', 'files.list', 'docs.excel', 'team.ask', 'mail.send'],
    steps: `1. List the drawings: number, title, revision, date, from the file names and title blocks. If a name and its title block disagree, show it and stop for an answer.
2. Compare with the last register. Every revision must be newer than the last one issued. Show any that go backwards or skip one.
3. Make the new register in Excel: number, title, revision, date, issued to, purpose. Keep all old rows.
4. Write the transmittal: who it goes to, purpose (for approval, for construction, for information), and the drawing list. Copy the list from the register, not from memory.
5. Ask Email and calendar to send it with the drawings. The person sees the exact email and files first.`,
  },
  {
    id: 'k04', name: 'Bylaw check for a plot', useWhen: 'You want to know if a plot or design follows the bylaws', coworker: 'w07', uses: ['bylaws.search', 'math.sum'],
    steps: `1. You need: authority, plot size, road width, use, height or floors. Ask for all missing ones in one question.
2. Look up each rule on its own: setbacks (front, back, sides), coverage, floor area ratio, height, parking, open space.
3. For each: the rule as written, with document and row; the plot's figure; passes, fails or not found.
4. Do every sum with the sum tool and show it.
5. If no passage covers this exact plot size or road width, write "rule not found". Never work it out from a nearby row.
6. End with: checked against these documents on this date; the authority has the last word.`,
  },
  {
    id: 'k05', name: 'Fee proposal from a past one', useWhen: 'A new proposal should follow an earlier one', coworker: 'w09', uses: ['proposals.list', 'proposals.read', 'proposals.create', 'math.sum'],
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
    steps: `1. Read the notes. Pick out only things someone has to do. Leave out opinions and things already done.
2. For each: what, who, by when, which project. Match names to people on the project; if two people fit, ask.
3. No name or date in the notes: leave it empty and mark it. Do not choose one.
4. Look at the open tasks first. If one already covers it, say so instead of making a second.
5. Show the full list and ask once for all of them.
6. Finish with the decisions that were made, in three lines or fewer.`,
  },
  {
    id: 'k07', name: 'Weekly project report', useWhen: 'You want a short report of where projects stand', coworker: 'w06', uses: ['projects.list', 'projects.get', 'tasks.list', 'math.sum'],
    steps: `1. For each project: tasks finished this week, late now, due next week, and tickets still open.
2. Late means the due date has passed and it is not done. Give days late and who has it.
3. Start with what needs a decision. Then late work, longest first. Then what went well.
4. At most eight lines for each project. Every number must come from Forge today.
5. A project where nothing happened gets one line saying so.`,
  },
  {
    id: 'k08', name: 'Late-task follow-up', useWhen: 'People should be reminded about late work', coworker: 'w06', uses: ['tasks.list', 'chats.send'],
    steps: `1. List late tasks: task, project, who, days late. Leave out tasks on hold.
2. Put one person's tasks in one message. Never write to someone twice for the same day.
3. Kind and short: what is late, since when, and one question: when will it be done, or what is stopping it?
4. Do not blame, and do not mention other people's late work.
5. Show every message before it is sent. Tasks with nobody on them go to the person in a separate list.`,
  },
  {
    id: 'k09', name: 'Collect consultant drawings', useWhen: 'Drawings from consultants are in emails and should be filed', coworker: 'w01', uses: ['mail.search', 'files.list', 'team.ask'],
    steps: `1. Ask Email and calendar for emails from each consultant with drawings since the last date you have.
2. List: consultant, drawing number, title, revision, date received.
3. Compare with what is already filed. Mark new, newer revision, same, or older than what we have.
4. Suggest one folder and name for each: project / consultant / number-revision. Follow the names already used there.
5. Old revisions are moved to the old folder, never deleted.
6. Ask Files to do all moves in one go. Then list what each consultant still owes.`,
  },
  {
    id: 'k10', name: 'Find and compare suppliers', useWhen: 'You need suppliers for a product, side by side', coworker: 'w01', uses: ['web.search', 'web.read', 'docs.excel', 'team.ask'],
    steps: `1. Write down what must be true: product, size, standard or rating, quantity, city, date. Ask once if something important is missing.
2. Look in company knowledge for suppliers used before; put them on the list first.
3. Find at least five on the web, then keep the ones whose own page shows the product. Give the page address for every fact.
4. Compare in Excel: supplier, product, rating with proof, price if shown, delivery, city, contact, page address, date checked.
5. A claim without proof on their page is written as "they say".
6. Name the best three and the one reason for each. Never contact them without a yes.`,
  },
  {
    id: 'k11', name: 'Price request emails', useWhen: 'Suppliers should be asked for a price', coworker: 'w08', uses: ['mail.send', 'mail.search', 'files.read'],
    steps: `1. Every supplier gets the same facts: product, size, standard, quantity, site city, delivery date, and the date you need the answer by.
2. Ask for: unit price, tax, delivery, time, how long the price holds, test certificate.
3. One email for each supplier. Never show one supplier who else was asked.
4. Leave out the client's name, the budget and other prices.
5. Check addresses against their own page or earlier emails.
6. Show every email for a yes.`,
  },
  {
    id: 'k12', name: 'Compare quotes', useWhen: 'Two or more quotes or tenders must be compared fairly', coworker: 'w05', uses: ['files.read', 'docs.excel', 'math.sum'],
    steps: `1. Read every quote whole, including notes at the end.
2. Make one row for each item and one column for each supplier. Use the same unit for all; show how you converted.
3. Bring them to the same basis: with tax, delivery and fitting for all. If a quote leaves something out, write "not included", never zero.
4. Recalculate every total with the sum tool. Show where a supplier's own total is wrong.
5. List what is left out, conditions, how long the price holds, and payment terms.
6. Say which is cheapest on the same basis and what the person should ask before choosing. The person chooses.`,
  },
  {
    id: 'k13', name: 'Site visit report', useWhen: 'Notes and photos from a site visit should become a report', coworker: 'w05', uses: ['files.read', 'docs.word'],
    steps: `1. Read the notes and list the photos. Use the photo names and the notes to match them; say which photos you could not match.
2. Order: date, who was there, weather if noted, what was done, problems, what was decided, what is next.
3. Every problem gets: where, what, how serious in the notes' own words, who must act, by when.
4. Write only what is in the notes. Never describe a photo you cannot see, and never judge safety yourself.
5. Make it in Word. Problems come before progress.`,
  },
  {
    id: 'k14', name: 'Client update letter', useWhen: 'A client should hear how their project is going', coworker: 'w05', uses: ['files.read', 'docs.word', 'memory.recall'],
    steps: `1. Get the facts: what was finished, what is next with dates, what you need from the client.
2. Look in memory for how this person signs and writes to this client.
3. Good order: what is done, what comes next, what you need from them and by when. One page.
4. Say delays plainly, with the reason and the new date. No blame, no inside talk, no other clients, no staff problems.
5. Promise only dates you were given.
6. Make it in Word with the letterhead. The person reads it before it goes.`,
  },
  {
    id: 'k15', name: 'Payment reminder', useWhen: 'A payment is due or late', coworker: 'w06', uses: ['payments.view', 'math.sum'],
    steps: `1. Look up what is due: stage, amount, due date, days late, what was already paid. Only admins can see this; if you cannot, say so and stop.
2. Check that the stage it is for is really finished.
3. First reminder: friendly. Second: clear, with both dates. Third: ask the person whether to call instead of writing.
4. The amount, stage and invoice number must be copied from Forge, never retyped from memory.
5. Never mention legal steps or stopping work unless the person says so.
6. Give the draft. The person sends it.`,
  },
  {
    id: 'k16', name: 'Clean up a folder', useWhen: 'A folder is a mess and needs order', coworker: 'w04', uses: ['pc.list', 'pc.move', 'pc.folder'],
    steps: `1. Look at everything in the folder before planning.
2. Follow names and folders already used nearby. If there is no pattern, suggest one: project / kind / date-title.
3. Same name and size may be copies: list them, and let the person say which one stays.
4. Never delete. Things that look old go into a folder called "To check".
5. Do not touch files changed in the last day, or files open now.
6. Show the whole plan, from and to, and ask once for all of it. Afterwards list what moved and what did not.`,
  },
  {
    id: 'k17', name: 'Presentation from project data', useWhen: 'You need slides about a project', coworker: 'w05', uses: ['files.read', 'docs.slides'],
    steps: `1. Ask who will see it and what they should decide, if you were not told.
2. Plan the slides first: one message for each, written as a full sentence in the title.
3. Usual order: the project in one line, site, idea, plans, areas and cost if given, time plan, what we need from you.
4. At most five short lines on a slide. Numbers go in a table.
5. Every figure comes from the files. ${NEVER}
6. Leave marked spaces where a drawing or picture belongs and list which ones to add.`,
  },
  {
    id: 'k18', name: 'Watch government notices', useWhen: 'You want to know when an authority changes a rule', coworker: 'w01', uses: ['watch.page', 'watch.news', 'web.read', 'web.search', 'web.check'],
    steps: `1. Use only the authority's own website. News and blogs may point you there but are not proof.
2. To be told of new notices from now on: open the notices page once, then use watch__page on it, with the words that matter if the person named some. Forge looks by itself and calls you when something is new. Do not make a repeating job that only looks.
3. When you are asked what is new: use watch__news. If nobody watches the page yet, read it and list the newest notices: date, number, title, address.
4. Read each new one. Say in two lines what changes, from which date, and for which kind of plot or building.
5. Quote the one line that matters most, and prove dates and figures with web__check.
6. Nothing new: one line that says so. If the page did not open, asked to sign in or said it does not work, say that. Never report "nothing new" when you could not read it.`,
  },
  {
    id: 'k19', name: 'Office document in house style', useWhen: 'A text must become a proper office document', coworker: 'w05', uses: ['files.read', 'docs.word', 'docs.pdf', 'knowledge.search'],
    steps: `1. Look in company knowledge for the house style: letterhead, fonts, numbering, how dates and money are written.
2. Read an earlier document of the same kind, if one is given, and copy its order.
3. Do not change what the text says. List anything unclear or wrong instead of fixing it silently.
4. Headings, numbered points, one date form, one money form, all names spelt the same.
5. Make the Word file. Make a PDF too only if asked.`,
  },
  {
    id: 'k20', name: 'Post about a finished project', useWhen: 'A finished project should be shown on social media', coworker: 'w11', uses: ['social.accounts', 'social.draft', 'knowledge.search'],
    steps: `1. First ask: has the client agreed to be shown? Without a clear yes, leave out names, address and anything that shows where it is.
2. Get three true facts: what was needed, what was special, what it is like now.
3. Write one version for each platform. First line must make sense on its own. No big claims, no prices.
4. Thank the people who worked on it, only with names the person gives.
5. Suggest which pictures to use and a short description of each for people who cannot see them.
6. Save drafts. Publishing always needs a yes with the exact text and pictures.`,
  },
]

const byId = new Map(BUILT_IN.map((s) => [s.id, s]))
export const builtIn = (id: string): BuiltInSkill | null => byId.get(id) ?? null
