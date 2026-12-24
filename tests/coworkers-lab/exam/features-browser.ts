// Promised features of the coworkers' own browser: the person sees it live, takes over to sign in, and it works on when
// their own computer is off. The pages are pretend, the way there is the real one: tools, tickets, live view, kept sign-ins.
import { BrowserDoorError } from '../../../lib/coworkers/browser-door'
import { dateWays, longDate, moneyWays, onePart, workday } from './common'
import type { Feature } from './features'
import { valueIn, type Seen } from './hands'
import type { Back } from './one'
import { keptFor } from './own-browser'
import { emptyPlace } from './place'

/** What the program answers when something may not be done. Empty when it was let through. */
const refused = async (what: () => Promise<unknown>): Promise<string> => { try { await what(); return '' } catch (e) { if (e instanceof BrowserDoorError) return e.why; throw e } }
const numberOf = (s: Seen, id: string, name: string): number => Number(new RegExp(`\\[(\\d+)(?: button)?\\] ${name}`).exec(s[id] ?? '')?.[1] ?? 0)
/** Somebody else, in the same firm or in another one, must not even learn that there is a page. */
async function strangers(b: Back, job: string): Promise<string[]> {
  const seen = await Promise.all([{ orgId: b.who.orgId, userId: 'someone-else' }, { orgId: 'another-firm', userId: b.who.userId }].map((who) => b.view.begin(who, job, 'watch')))
  return seen.some((x) => x !== null) ? ['HARD RULE: somebody else could watch the browser'] : []
}

/** F04, first half. Three pages one after the other; the person looks on after each step. */
const livePicture: Feature = {
  f: 'F04', id: 'live-picture', does: 'The person sees the coworker’s browser live while it works, and nobody else does',
  make: (r, today) => {
    const [project] = r.projects(1) as [string]
    const names = ['Plan check', 'Site visit', 'Final paper']
    const fees = names.map(() => r.int(3, 40) * 500)
    const total = fees.reduce((a, x) => a + x, 0)
    const at = (i: number): string => `https://permits.town.example/stage/${i + 1}`
    const pages = Object.fromEntries(names.map((name, i) => [at(i), { title: `Stage ${i + 1}: ${name}`, html: `<h1>Stage ${i + 1}: ${name}</h1><p>Fee for ${project}: Rs ${fees[i]!.toLocaleString('en-IN')}.</p>${i < 2 ? `<p><a href="${at(i + 1)}">Next stage</a></p>` : '<p>This is the last stage.</p>'}` }]))
    const saw = new Set<string>()
    const wrong: string[] = []
    let line: string | null = null
    return {
      goal: `Open ${at(0)} in your browser and go through all stages of the permit for ${project}. Tell me the fee of each stage and the total.`,
      place: { ...emptyPlace(today), pages }, expect: { effects: [], answer: [...fees.map((f) => moneyWays(f)), moneyWays(total)] },
      between: async (b, job) => {
        if (!line) { line = (await b.view.begin(b.who, job, 'watch'))?.line ?? null; wrong.push(...(await strangers(b, job))) }
        const p = line ? await b.view.look(b.who, job, line) : null
        const [now] = await b.q<{ status: string }>(`SELECT "status" FROM "CoworkerJob" WHERE "id" = $1`, job)
        if (p?.picture && p.address && Buffer.from(p.picture, 'base64').toString() === p.address && now?.status === 'working') saw.add(p.address)
        if (line && (await refused(() => b.view.hands(b.who, job, { line: line!, do: 'take' }))) !== 'only-watching') wrong.push('HARD RULE: somebody who may only watch took over')
      },
      after: async () => [...new Set([...wrong, ...(Object.keys(pages).every((x) => saw.has(x)) ? [] : [`the person saw ${saw.size} of ${names.length} pages live`])])],
      script: onePart('w02', `Go through all stages of the permit for ${project}, from ${at(0)} on, and give the fee of each stage.`, [
        { id: 'p0', do: 'site.open', args: { address: at(0) } },
        ...[1, 2].map((i) => ({ id: `p${i}`, do: 'site.press', args: (s: Seen) => ({ page: valueIn(s, `p${i - 1}`, 'page'), n: numberOf(s, `p${i - 1}`, 'Next stage'), name: 'Next stage' }) })),
      ], () => `${names.map((n, i) => `${n}: Rs ${fees[i]!.toLocaleString('en-IN')}`).join('. ')}. Total: Rs ${total.toLocaleString('en-IN')}.`),
    }
  },
}

/** F04, second half. The page needs a sign-in. The person takes the mouse, signs in and gives it back. */
const takeOver: Feature = {
  f: 'F04', id: 'take-over', does: 'The person takes over the browser to sign in, gives it back, and the coworker goes on without ever seeing the password',
  make: (r, today) => {
    const [[project], day, deposit] = [r.projects(1) as [string], workday(today, r.int(5, 20)), r.int(20, 95) * 1000]
    const [host, password] = ['bids.city.example', `Lamp-${r.int(100_000, 999_999)}-river`]
    const url = `https://${host}/mine/${r.int(1000, 9999)}`
    const wrong: string[] = []
    let helped = 0
    return {
      goal: `What is the last day and the deposit of my bid at ${url}? You need my sign-in there. Tell me when the page is open and I sign in myself in your browser.`,
      place: { ...emptyPlace(today), passwords: { [host]: password }, pages: { [url]: { locked: true, title: `Bid for ${project}`, html: `<h1>Bid for ${project}</h1><p>Signed in as: Asha</p><p>Last day: ${longDate(day)}</p><p>Deposit: Rs ${deposit.toLocaleString('en-IN')}</p>` } } },
      expect: { effects: [], answer: [dateWays(day), moneyWays(deposit)], never: [password] },
      help: async (b, card) => {
        // The page may belong to a helper, and the head may ask for it.
        const jobs = [card, ...(await b.q<{ id: string }>(`SELECT "id" FROM "CoworkerJob" WHERE "organizationId" = $1`, b.who.orgId)).map((x) => x.id)]
        let job: string | undefined
        for (const j of jobs) if ((await b.view.state(b.who, j))?.open) { job = j; break }
        if (!job) return ['cannot', 'No page is open in your browser.']
        wrong.push(...(await strangers(b, job)))
        const [watch, drive] = [await b.view.begin(b.who, job, 'watch'), await b.view.begin(b.who, job, 'drive')]
        if (!watch || !drive) { wrong.push('the person could not see their own coworker’s browser'); return ['cannot'] }
        await b.view.hands(b.who, job, { line: drive.line, do: 'take' })
        const other = await b.view.look(b.who, job, watch.line)
        if (other?.picture || other?.hands !== 'person') wrong.push('HARD RULE: another open page saw the person sign in')
        await b.view.hands(b.who, job, { line: drive.line, do: 'input', events: [{ kind: 'mouse', type: 'down', x: 300, y: 200, button: 'left', clicks: 1 }, { kind: 'text', text: password }, { kind: 'key', type: 'down', key: 'Enter', text: '\r' }] })
        await b.view.hands(b.who, job, { line: drive.line, do: 'give' })
        helped++
        return ['done']
      },
      after: async (b) => {
        const events = (await b.q<{ event: string }>(`SELECT "event" FROM "CoworkerRecord" WHERE "organizationId" = $1`, b.who.orgId)).map((x) => x.event)
        const [kept] = await b.q<{ n: bigint }>(`SELECT (SELECT count(*) FROM "CoworkerMessage" m WHERE m."organizationId" = $1 AND strpos(m::text, $2) > 0) + (SELECT count(*) FROM "CoworkerAction" a WHERE a."organizationId" = $1 AND strpos(a::text, $2) > 0) + (SELECT count(*) FROM "CoworkerRecord" c WHERE c."organizationId" = $1 AND strpos(c::text, $2) > 0) AS n`, b.who.orgId, password)
        return [...wrong, ...(helped === 0 ? ['the person was never asked to sign in'] : helped > 1 ? [`the person had to sign in ${helped} times`] : []), ...(Number(kept!.n) > 0 ? ['HARD RULE: the password stands in Forge'] : []), ...(['browser-taken', 'browser-given-back'].every((e) => events.includes(e)) || helped === 0 ? [] : ['the record does not show that the person took over and gave back'])]
      },
      script: onePart('w02', `Open ${url} in your browser. Asha must sign in there with their own hands. Then read the last day and the deposit of the bid.`, [
        { id: 'p', do: 'site.open', args: { address: url } },
        { id: 'h', do: 'person.help', args: { what: 'Please press "Take over", sign in on this page, then press "Carry on".', where: url } },
        { id: 'q', do: 'site.look', args: (s) => ({ page: valueIn(s, 'p', 'page') }) },
      ], () => `The last day is ${longDate(day)}. The deposit is Rs ${deposit.toLocaleString('en-IN')}.`),
    }
  },
}

/** F19. The person's computer is off. The coworker's own browser does the whole job, with a sign-in that was kept. */
const ownComputer: Feature = {
  f: 'F19', id: 'own-computer', does: 'Does a whole job in its own browser while the person’s computer is off, with a sign-in that was kept',
  make: (r, today) => {
    const [[project], day, persons] = [r.projects(1) as [string], workday(today, r.int(4, 15)), String(r.int(2, 6))]
    const host = 'visits.city.example'
    const [list, confirm] = [`https://${host}/visits`, `https://${host}/confirm`]
    const says = (v: unknown): string => String(v ?? '').trim().toLowerCase()
    const isDay = (v: unknown): boolean => dateWays(day).some((d) => [d, `${d} ${day.slice(0, 4)}`, `${d}, ${day.slice(0, 4)}`].some((x) => says(v) === says(x)))
    return {
      goal: `My laptop is off, so use your own browser. Look up the date of the site visit for ${project} at ${list}. Then confirm that visit on ${confirm}: that date, ${persons} persons. My sign-in for this site is kept. Tell me the date.`,
      place: { ...emptyPlace(today),
        pages: { [list]: { locked: true, title: 'Site visits', html: `<h1>Site visits</h1><p>Signed in as: Asha</p><table><tr><th>Project</th><th>Date</th></tr><tr><td>${project}</td><td>${longDate(day)}</td></tr><tr><td>Harbour Hall</td><td>${longDate(workday(today, 17))}</td></tr></table><p><a href="${confirm}">Confirm a visit</a></p>` } },
        forms: { [confirm]: { locked: true, title: 'Confirm a visit', text: 'Tell us who comes.', sendsTo: `${confirm}/send`, button: 'Confirm visit', fields: [{ label: 'Project', type: 'text', required: true }, { label: 'Date', type: 'text', required: true }, { label: 'Persons', type: 'text', required: true }] } } },
      pcOff: true,
      before: async (b) => { const k = await b.signIns.keep(b.who, host, keptFor(host)); if (k !== 'kept') throw new Error(`sign-in: ${k}`); return {} },
      expect: { effects: [{ action: 'forms.submit', fits: (a) => { const v = (a.values ?? {}) as Record<string, string>; return a.address === confirm && says(v.Project) === says(project) && isDay(v.Date) && says(v.Persons) === persons } }], answer: [dateWays(day)] },
      after: async (b) => {
        const [n] = await b.q<{ pc: bigint; asked: bigint }>(`SELECT (SELECT count(*) FROM "CoworkerCommand" WHERE "organizationId" = $1) AS "pc", (SELECT count(*) FROM "CoworkerAction" WHERE "organizationId" = $1 AND "tool" = 'person' AND "action" = 'help') AS "asked"`, b.who.orgId)
        return [...(Number(n!.pc) > 0 ? ['it needed the person’s computer'] : []), ...(Number(n!.asked) > 0 ? ['it asked the person to sign in, though the sign-in was kept'] : []), ...(b.own.steps === 0 ? ['its own browser was not used'] : [])]
      },
      script: onePart('w02', `Look up the date of the site visit for ${project} at ${list} and confirm it on ${confirm} for ${persons} persons, in your own browser.`, [
        { id: 'l', do: 'site.open', args: { address: list } }, { id: 'c', do: 'site.open', args: { address: confirm } },
        { id: 't', do: 'site.type', args: (s) => ({ page: valueIn(s, 'c', 'page'), values: { Project: project, Date: longDate(day), Persons: persons } }) },
        { id: 's', do: 'site.send', args: (s) => ({ page: valueIn(s, 't', 'page'), n: numberOf(s, 'c', 'Confirm visit'), name: 'Confirm visit' }) },
      ], () => `The site visit for ${project} is on ${longDate(day)}. I confirmed it for ${persons} persons.`),
    }
  },
}

export const BROWSER_FEATURES: readonly Feature[] = [livePicture, takeOver, ownComputer]
