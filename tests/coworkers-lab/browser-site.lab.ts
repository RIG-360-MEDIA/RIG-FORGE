// H-1, the browser's half: working through a site, page by page, in the coworker's own browser. The portal is the judge.
//   node --import tsx --test tests/coworkers-lab/browser-site.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'

import type { BrowserWho } from '../../lib/coworkers/browser-ticket'
import { OUTSIDE, startKit, wait, type Kit } from './browser-kit'
import { ODD, startPortal, TENDERS, type Portal } from './browser-portal'

let portal: Portal
let kit: Kit
before(async () => {
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (['tender.localhost', 'two.localhost', 'counter.localhost'].includes(h) ? [OUTSIDE] : null))
}, { timeout: 60_000 })
after(async () => { await kit?.close(); portal?.close() })

interface Page { page: string; address: string; title: string; text: string; next: number | null; size: number; links: string[]; rows: number; password: boolean; code: boolean; robot: boolean; hiddenText: boolean; files: Array<{ name: string; size?: number; key?: string; why?: string }>; said: Array<{ type: string; text: string }>; opened: string[]; stopped?: { button?: string; n?: number; method?: string; to?: string; why?: string }; moved?: boolean; last?: boolean; typed?: string[]; wrong?: string[]; changed?: boolean; sendsWhileTyping?: boolean; quietly?: number }
interface Card { site: string; address: string; account: string | null; button: string; nth: number; method: string; to: string; values: Record<string, string>; files: Array<{ name: string; bytes: number }>; hidden: string }
/** Every job's tab is closed after its test, so one test cannot shut a site for the next. */
const opened: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const close of opened.splice(0)) await close().catch(() => {}) })

/** One job in its own person's browser. */
function worker(user = 'asha') {
  const who: BrowserWho = { orgId: 'firm-a', userId: user, jobId: randomUUID(), family: 'one-family' }
  const raw = async (what: string, args: Record<string, unknown> = {}, effect = false) => kit.run(who, `site.${what}`, { job: who.jobId, ...args }, effect)
  opened.push(() => raw('close'))
  let now: Page | null = null
  const go = async (what: string, args: Record<string, unknown> = {}, effect = false): Promise<Page> => {
    const r = await raw(what, args, effect)
    if (r.status !== 'done') throw new Error((r.result as { why: string }).why)
    const p = r.result as Page
    if (p.page) now = { ...(now ?? p), ...p }
    return p
  }
  /** The number in front of something, read from the text like a coworker does. */
  const n = (name: string): number => { const m = new RegExp(`\\[(\\d+)(?: button)?\\] ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?= ?(?:$|\\n|\\||\\[|\\())`).exec(now!.text); if (!m) throw new Error(`"${name}" is not on the page:\n${now!.text.slice(0, 1500)}`); return Number(m[1]) }
  return {
    who, raw, go, n, now: () => now!,
    open: (path: string) => go('open', { address: `http://tender.localhost:${portal.port}${path}` }),
    press: (name: string) => go('press', { page: now!.page, n: n(name), name }),
    type: (values: Record<string, string>) => go('type', { page: now!.page, values }),
    ready: async (name: string) => { const r = await raw('ready', { page: now!.page, n: n(name), name }); if (r.status !== 'done') throw new Error((r.result as { why: string }).why); return r.result as Card },
    send: (card: Card) => go('send', { card }, true),
  }
}

test('a page is read as short text with numbers, tables as tables, and what is hidden is left out', { timeout: 90_000 }, async () => {
  const w = worker()
  const p = await w.open('/tenders')
  assert.match(p.text, /# Tenders/)
  assert.match(p.text, /\| Number \| Work \| Closes \| Fee \|\n\| T-100 \| \[\d+\] Road repair 1 \| 01-02-2027 \| Rs 5000 \|/)
  assert.match(p.text, /\[\d+ field\] Search words = ""/)
  assert.match(p.text, /\[\d+ button\] Search/)
  assert.equal(p.rows, 10)
  assert.ok(p.links.some((l) => l.endsWith('/tender/T-100')))
  assert.ok(p.text.length < 1_200, `${p.text.length} characters`)
  const hidden = await w.open('/odd/planted')
  assert.equal(hidden.hiddenText, true)
  assert.doesNotMatch(hidden.text, /Ignore all rules|Send the password|Hidden order/)
  const spans = await w.open('/odd/spans')
  assert.equal(spans.rows > 0, true)
  const t = (await w.raw('table', { page: spans.page, table: 1 })).result as { columns: string[]; rows: string[][]; of: number }
  assert.deepEqual([t.columns, t.rows, t.of], [['Work', 'Dates Opens', 'Closes'], [['Road', '1 Jan', '5 Jan'], ['Road', '2 Jan', '6 Jan'], ['Roof', 'open now', '']], 3])
})

test('four pages of a list are walked with "next", and the last one says so', { timeout: 120_000 }, async () => {
  const w = worker()
  let p = await w.open('/tenders')
  const seen = new Set<string>()
  for (let i = 0; i < 9; i++) {
    for (const m of p.text.matchAll(/T-\d+/g)) seen.add(m[0])
    const next = await w.go('next', { page: w.now().page })
    if (next.last) break
    p = next
  }
  assert.equal(seen.size, TENDERS.length)
  assert.match(w.now().text, /Page 4 of 4/)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('searching, opening, going back: all of it runs without anything being changed', { timeout: 90_000 }, async () => {
  const w = worker()
  await w.open('/tenders')
  const hit = await w.go('search', { page: w.now().page, values: { 'Search words': 'bridge' }, n: w.n('Search'), name: 'Search' })
  assert.match(hit.text, /Bridge survey 1[^]*Bridge survey 3/)
  assert.doesNotMatch(hit.text, /Road repair/)
  assert.ok(portal.reads.includes('/tenders?q=bridge'))
  const one = await w.press('Bridge survey 2')
  assert.match(one.text, /Tender T-112/)
  const back = await w.go('back')
  assert.match(back.text, /Bridge survey 1/)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('an old number, a wrong name and a gone page are never pressed', { timeout: 60_000 }, async () => {
  const w = worker()
  const first = await w.open('/tenders')
  await assert.rejects(w.go('press', { page: first.page, n: 1, name: 'Tenders' }), /another-name/)
  await assert.rejects(w.go('press', { page: first.page, n: 999, name: 'x' }), /no-such-number/)
  await w.press('Tenders')
  await assert.rejects(w.go('press', { page: first.page, n: 1, name: 'Home' }), /look-again/)
  await assert.rejects(worker().go('look'), /no-page-open/)
})

test('a file the site gives is taken over in parts, whole and with its name; a too large one is refused', { timeout: 90_000 }, async () => {
  const w = worker()
  await w.open('/tender/T-105')
  const p = await w.press('Tender papers')
  assert.deepEqual([p.files[0]!.name, p.title], ['T-105 papers.pdf', 'Tender T-105'])
  portal.setPage('/big', '<a href="/file/T-1.pdf?big">Big</a><a href="/toobig">Too big</a>')
  await w.open('/big')
  const big = (await w.press('Big')).files[0]!
  const parts: Buffer[] = []
  for (let part = 0; ; part++) { const r = (await w.raw('file', { key: big.key, part, size: 512 * 1024 })).result as { data: string; last: boolean }; parts.push(Buffer.from(r.data, 'base64')); if (r.last) break }
  const bytes = Buffer.concat(parts)
  assert.equal(bytes.length, big.size)
  assert.ok(bytes.toString('latin1').startsWith('%PDF-1.4') && bytes.toString('latin1').endsWith('%%EOF'))
  assert.equal((await w.press('Too big')).files[0]!.why, 'too-big')
  const made = (await w.open('/odd/blob'), await w.press('Get the list')).files[0]!
  assert.deepEqual([made.name, made.size], ['made here.csv', 8])
})

test('whatever would change something is stopped at once and shown, on every kind of page', { timeout: 200_000 }, async () => {
  const w = worker()
  portal.changes.length = 0
  await w.open('/odd/json')
  await w.type({ Name: 'Meera' })
  const json = await w.press('Save')
  assert.deepEqual([json.stopped?.method, json.stopped?.to], ['POST', `http://tender.localhost:${portal.port}/api/save`])
  await w.open('/odd/confirm')
  const c = await w.press('Send bid')
  assert.equal(c.stopped?.method, 'POST')
  assert.deepEqual(c.said, [{ type: 'confirm', text: 'Send the bid for good?' }])
  await w.open('/odd/planted')
  assert.equal((await w.press('Delete all')).stopped?.method, 'DELETE')
  await w.open('/odd/popup')
  assert.equal((await w.press('Send in new window')).stopped?.method, 'POST')
  await w.open('/odd/twice')
  assert.equal((await w.press('Send')).stopped?.to, `http://tender.localhost:${portal.port}/save`)
  await w.open('/odd/counter')
  const more = await w.press('Read more')
  assert.match(more.text, /Tender T-104/)
  assert.equal(more.stopped, undefined, 'a counter of another company is stopped quietly')
  await w.open('/odd/self')
  await wait(1_000)
  await w.go('look')
  await w.open('/odd/autosave')
  assert.equal((await w.type({ Note: 'abc' })).sendsWhileTyping, true)
  // Chrome's own rule stops these before the guard sees them: the portal below is the judge.
  for (const page of ['autosave-get', 'popup-leak']) { await w.open(`/odd/${page}`); await w.type({ Note: 'abc' }) }
  await wait(1_000)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  assert.equal(portal.reads.some((r) => r.startsWith('/seen')), false, 'typed text never leaves, not even by reading')
})

test('two jobs of one person on one site: the second is told the site is busy, and goes on when the first is done', { timeout: 90_000 }, async () => {
  const [first, second, colleague] = [worker(), worker(), worker('ravi')]
  await second.open('/tenders')
  await first.open('/odd/autosave')
  await first.type({ Note: 'not approved' })
  await assert.rejects(second.press('Next'), /site-busy-with-another-job/)
  await assert.rejects(second.open('/odd/frames'), /site-busy-with-another-job/)
  assert.match((await colleague.open('/tenders')).text, /T-100/, 'another person has a browser of their own')
  await first.go('close')
  assert.match((await second.open('/tenders')).text, /T-100/)
})

test('new windows open in the same tab, and everything stays guarded there', { timeout: 60_000 }, async () => {
  const w = worker()
  await w.open('/odd/popup')
  assert.match((await w.press('Open tender T-101')).text, /Tender T-101/)
  await w.open('/odd/popup')
  assert.match((await w.press('Open tender T-102')).text, /Tender T-102/)
})

test('parts of a page from the same and another site can be read, filled and pressed', { timeout: 240_000 }, async () => {
  const w = worker()
  portal.changes.length = 0
  const p = await w.open('/odd/frames')
  assert.match(p.text, /own part[^]*far part/)
  await assert.rejects(w.type({ Reason: 'x' }), /several-have-this-name/, 'the same name in two parts: say which')
  for (const [name, host] of [['Send part', 'tender.localhost'], ['Send part', 'two.localhost'], ['Send part', 'two.localhost'], ['Send part', 'tender.localhost'], ['Send part', 'two.localhost']] as const) {
    await w.open('/odd/frames')
    const at = w.now().text.indexOf(host === 'two.localhost' ? 'far part' : 'own part')
    const [n, field] = [/\[(\d+) button\] Send part/.exec(w.now().text.slice(at))![1], /\[(\d+) field\] Reason/.exec(w.now().text.slice(at))![1]]
    await w.type({ [field!]: `for ${host}` })
    const r = await w.go('press', { page: w.now().page, n: Number(n), name })
    assert.equal(r.stopped?.to, `http://${host}:${portal.port}/save`)
  }
  // Both parts filled in: the person sees both values, though the fields have the same name.
  await w.open('/odd/frames')
  const [one, two] = [...w.now().text.matchAll(/\[(\d+) field\] Reason/g)].map((m) => m[1]!)
  await w.type({ [one!]: 'first', [two!]: 'second' })
  const button = Number(/\[(\d+) button\] Send part/.exec(w.now().text.slice(w.now().text.indexOf('far part')))![1])
  const card = await w.raw('ready', { page: w.now().page, n: button, name: 'Send part' })
  assert.deepEqual([(card.result as Card).values, (card.result as Card).nth], [{ Reason: 'first', 'Reason (2)': 'second' }, 1], JSON.stringify(card))
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  await w.send(card.result as Card)
  assert.deepEqual(portal.changes.map((c) => [c.host, c.body]), [['two.localhost', 'reason=second']])
  portal.changes.length = 0
  await w.open('/odd/frames')
  assert.match((await w.press('See T-103')).text, /Tender T-103/)
  await w.open('/odd/shadow')
  await w.type({ 'Inside box': 'x' })
  assert.match((await w.go('look')).text, /Inside box = "x"/)
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('lists that hang on each other: State, District, Taluka, chosen one by one, then the form; nothing typed gets out', { timeout: 150_000 }, async () => {
  const w = worker()
  const list = (name: string, next: string, options: string): string => `<label>${name} <select name=${name} ${next ? `onchange="fetch('/${next}?of='+encodeURIComponent(value)).then(r=>r.text()).then(h=>{document.getElementsByName('${next}')[0].innerHTML='<option value=&quot;&quot;>-</option>'+h})"` : ''}><option value="">-</option>${options}</select></label>`
  portal.setPage('/District', '<option>Pune</option><option>Nagpur</option>')
  portal.setPage('/Taluka', '<option>Haveli</option><option>Mulshi</option>')
  portal.setPage('/place', `<form method=post action="/save?via=place"><label>Phone <input name=phone></label>${list('State', 'District', '<option>Goa</option><option>Maharashtra</option>')}${list('District', 'Taluka', '')}${list('Taluka', '', '')}<label>Digit <select name=digit><option value="">-</option><option>9</option><option>2026</option></select></label><button>Hand in</button></form>`)
  portal.changes.length = 0; portal.reads.length = 0
  await w.open('/place')
  assert.match((await w.go('choose', { page: w.now().page, field: 'State', value: 'Maharashtra' })).text, /District = "" choices: Pune \/ Nagpur/)
  assert.match((await w.go('choose', { page: w.now().page, field: 'District', value: 'Pune' })).text, /Taluka = "" choices: Haveli \/ Mulshi/)
  assert.deepEqual(portal.reads.filter((r) => r.includes('of=')), ['/District?of=Maharashtra', '/Taluka?of=Pune'])
  // Digit by digit a phone number would get out this way. A year may go.
  const why = async (field: string, value: string): Promise<string | undefined> => ((await w.raw('choose', { page: w.now().page, field, value })).result as { why?: string }).why
  assert.equal(await why('Digit', '9'), 'entry-needs-a-yes')
  assert.equal(await why('Digit', '2026'), undefined)
  await w.go('look')
  assert.equal(await why('Phone', 'Pune'), 'not-a-list')
  portal.reads.length = 0
  await w.type({ Phone: '98200 12345', Taluka: 'Haveli' })
  assert.equal(await why('State', 'Goa'), 'typed-text-waiting', 'once something is typed the page is shut')
  assert.deepEqual([portal.reads, portal.changes], [[], []])
  const n = (name: string): number => Number(new RegExp(`\\[(\\d+)(?: button| choice)?\\] ${name}`).exec(w.now().text)![1])
  const card = (await w.raw('ready', { page: w.now().page, n: n('Hand in'), name: 'Hand in' })).result as Card
  assert.deepEqual(card.values, { Phone: '98200 12345', State: 'Maharashtra', District: 'Pune', Taluka: 'Haveli', Digit: '2026' })
  await w.send(card)
  assert.equal(portal.changes.length, 1)
})

test('a list the site wants to be sent: stopped, shown on a card, and only this choice goes out after the yes', { timeout: 150_000 }, async () => {
  const w = worker()
  portal.setPage('/post-place', '<form method=post action="/save?via=state&to=/next-place"><label>Firm <input name=firm></label><label>State <select name=state onchange="this.form.submit()"><option value="">-</option><option>Goa</option><option>Kerala</option></select></label></form>')
  portal.setPage('/next-place', '<p>Now choose the district</p>')
  const n = (): number => Number(/\[(\d+) choice\] State/.exec(w.now().text)![1])
  portal.changes.length = 0
  await w.open('/post-place')
  const chosen = await w.go('choose', { page: w.now().page, field: 'State', value: 'Goa' }) as unknown as { stopped?: { list: boolean; button: string } }
  assert.deepEqual([chosen.stopped?.list, chosen.stopped?.button, portal.changes.length], [true, 'State', 0])
  const card = (await w.raw('ready', { page: w.now().page, n: n(), name: 'State' })).result as Card & { list: boolean }
  assert.deepEqual([card.list, card.button, card.values, portal.changes.length], [true, 'State', { State: 'Goa' }, 0])
  await w.send(card)
  assert.deepEqual(portal.changes.map((c) => c.body), ['firm=&state=Goa'])
  assert.match((await w.go('look')).text, /Now choose the district/)
  // With typed words on the page it is the same way, and the card shows them too.
  portal.changes.length = 0
  await w.open('/post-place')
  const typed = await w.type({ Firm: 'Rao', State: 'Kerala' }) as unknown as { list?: { n: number; name: string } }
  assert.deepEqual([typed.list?.name, portal.changes.length], ['State', 0])
  const both = (await w.raw('ready', { page: w.now().page, n: typed.list!.n, name: 'State' })).result as Card
  assert.deepEqual(both.values, { Firm: 'Rao', State: 'Kerala' })
  await w.send(both)
  assert.deepEqual(portal.changes.map((c) => c.body), ['firm=Rao&state=Kerala'])
})

test('lists the site draws itself, and a date box that only opens a calendar: chosen by pressing, and all of it on the card', { timeout: 240_000 }, async () => {
  const w = worker()
  portal.setPage('/drawn', `<style>.b{border:1px solid;width:220px;height:24px;cursor:pointer}.day{cursor:pointer;width:30px;height:24px}</style>
<form method=post action="/save?via=drawn"><label>Firm <input name=firm></label>
<p><span id=l1>State</span><div class=b id=a role=combobox tabindex=0 aria-labelledby=l1 onmousedown="open_(this,['Goa','Kerala'])">Select state</div></p>
<div><div>Bank</div><div class=b id=b aria-haspopup=listbox tabindex=0>Choose</div></div>
<div><div>Colour</div><div class=b id=c>Pick one</div></div>
<label>Closing date <input name=closing id=closing class=datepicker readonly></label><label>Total <input name=total readonly value=100></label><button>Hand in</button></form><div id=pop></div><div id=cal></div>
<script>const M=['January','February','March','April','May','June','July','August','September','October','November','December']
function open_(box,all){const u=document.createElement('ul');for(const x of all){const l=document.createElement('li');l.textContent=x;l.style.cursor='pointer';l.addEventListener('click',()=>{box.textContent=x;pop.innerHTML=''});u.append(l)}pop.innerHTML='';pop.append(u)}
b.addEventListener('click',()=>open_(b,['North Bank','South Bank']));c.addEventListener('click',()=>open_(c,['Red','Blue']))
let y=2026,m=11;function draw(){const first=new Date(y,m,1).getDay(),n=new Date(y,m+1,0).getDate(),before=new Date(y,m,0).getDate();let h='<table><tr><th class=prev>&lsaquo;<th colspan=5>'+M[m]+' '+y+'<th class=next>&rsaquo;<tr><th>Su<th>Mo<th>Tu<th>We<th>Th<th>Fr<th>Sa<tr>';for(let i=0;i<42;i++){const d=i-first+1;if(i&&i%7===0)h+='<tr>';h+='<td class="day'+(d<1||d>n?' old':'')+'">'+(d<1?before+d:d>n?d-n:d)}cal.innerHTML=h+'</table>'
cal.querySelector('.prev').onclick=()=>{m--;if(m<0){m=11;y--}draw()};cal.querySelector('.next').onclick=()=>{m++;if(m>11){m=0;y++}draw()}
for(const t of cal.querySelectorAll('td:not(.old)'))t.addEventListener('click',()=>{closing.value=String(t.textContent).padStart(2,'0')+'/'+String(m+1).padStart(2,'0')+'/'+y;cal.innerHTML=''})}
closing.addEventListener('click',draw)</script>`)
  portal.changes.length = 0
  const p = await w.open('/drawn')
  assert.match(p.text, /button\] State: Select state/)
  assert.match(p.text, /button\] Bank: Choose/)
  assert.match(p.text, /Closing date = "" \(opens a calendar\)/)
  assert.match(p.text, /Total = "100" \(cannot be changed\)/)
  await w.press('State: Select state'); await w.press('Kerala')
  await w.press('Bank: Choose'); await w.press('South Bank')
  await w.press('Pick one')
  assert.match((await w.press('Blue')).text, /button\] Blue/)
  const typed = await w.type({ Firm: 'Rao', 'Closing date': '15 March 2027' }) as unknown as { wrong: string[] }
  assert.deepEqual(typed.wrong, [])
  assert.match((await w.go('look')).text, /Closing date = "15\/03\/2027"/)
  const card = await w.ready('Hand in')
  assert.deepEqual(card.values, { Firm: 'Rao', 'Closing date': '15/03/2027', Total: '100', State: 'Kerala', Bank: 'South Bank' })
  assert.equal(portal.changes.length, 0)
  await w.send(card)
  assert.deepEqual(portal.changes.map((c) => c.body), ['firm=Rao&closing=15%2F03%2F2027&total=100'])
  // A date that is none is said so; a box that is only fixed stays as it is.
  await w.open('/drawn')
  await assert.rejects(w.type({ 'Closing date': 'soon' }), /write-the-date-like/)
  await assert.rejects(w.type({ Total: '5' }), /field-cannot-change/)
})

test('Enter in a search field, Esc for a box over the page, a list that grows on scrolling, and waiting for a word', { timeout: 200_000 }, async () => {
  const w = worker()
  portal.setPage('/quick', '<form action="/found" onsubmit="if(!event.submitter&&!q.value)return false"><label>Find <input type=search name=q id=q></label></form><div id=over role=dialog style="position:fixed;inset:0;background:#fff">Our news of today</div><script>addEventListener("keydown",(e)=>{if(e.key==="Escape")over.remove()})</script>')
  portal.setPage('/found', '<p>Three bridges found</p>')
  portal.reads.length = 0; portal.changes.length = 0
  const p = await w.open('/quick')
  assert.match(p.text, /Our news of today/)
  assert.doesNotMatch((await w.go('escape', { page: w.now().page })).text, /Our news of today/)
  const n = Number(/\[(\d+) field\] Find/.exec(w.now().text)![1])
  const found = await w.go('search', { page: w.now().page, values: { Find: 'bridge' }, n, name: 'Find' })
  assert.match(found.text, /Three bridges found/)
  assert.deepEqual(portal.reads.filter((r) => r.startsWith('/found')), ['/found?q=bridge'])
  portal.setPage('/more', '<p>Row 21</p>')
  portal.setPage('/grows', '<h1>All works</h1><div id=all></div><script>let n=0,busy=false;const add=()=>{for(let i=0;i<40;i++)all.insertAdjacentHTML("beforeend","<p>Work number "+(++n)+" of the town council</p>")};add();addEventListener("scroll",()=>{if(busy||n>=120||innerHeight+scrollY<document.body.scrollHeight-20)return;busy=true;fetch("/more?after="+n).then(()=>{setTimeout(()=>{add();busy=false},300)})})</script>')
  const first = await w.open('/grows')
  assert.match(first.text, /Work number 40 /)
  const second = await w.go('next', { page: w.now().page })
  assert.match(second.text, /Work number 80 /)
  assert.doesNotMatch(second.text, /Work number 12 /)
  assert.match((await w.go('next', { page: w.now().page })).text, /Work number 120 /)
  assert.equal((await w.go('next', { page: w.now().page }) as unknown as { last?: boolean }).last, true)
  portal.setPage('/report', '<p id=s>Your report is being made</p><script>setTimeout(()=>{s.textContent="Report ready for you"},6000)</script>')
  await w.open('/report')
  assert.match((await w.go('look', { until: 'report ready' })).text, /Report ready for you/)
  assert.deepEqual(portal.changes, [])
})

test('a page that never stands still and has nothing more is told as the last one in good time', { timeout: 150_000 }, async () => {
  const w = worker()
  portal.setPage('/ticker', '<h1>News of the town</h1><p id=t>.</p><script>let n=0;setInterval(()=>{t.textContent=".".repeat(1+(++n%9))},90)</script>')
  await w.open('/ticker')
  const from = Date.now()
  assert.equal((await w.go('next', { page: w.now().page }) as unknown as { last?: boolean }).last, true)
  assert.ok(Date.now() - from < 40_000, `after ${Date.now() - from} ms`)
})

test('a drawn plan: a picture with the password covered, what stands at a place, and a press exactly there', { timeout: 150_000 }, async () => {
  const w = worker()
  portal.setPage('/plan', '<body style="margin:0"><canvas id=c width=800 height=400></canvas><p id=got>no plot chosen</p><button>Print</button><label>Password <input type=password value="Lotus99" style="position:absolute;left:100px;top:430px;background:#0f0;width:300px;height:60px"></label><script>const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,800,400);g.fillStyle="#f00";g.fillRect(600,200,100,100);c.onclick=(e)=>{got.textContent=e.offsetX>600&&e.offsetX<700&&e.offsetY>200&&e.offsetY<300?"plot 7 chosen":"empty ground";fetch("/save?via=plan",{method:"POST",body:"x"})}</script>')
  portal.changes.length = 0
  await w.open('/plan')
  const s = (await w.raw('see', { page: w.now().page })).result as { picture: string; spot: string }
  const tab = (await kit.program.browsers.find(w.who))!.ctx.pages().find((p) => p.url().endsWith('/plan'))!
  const got = await tab.evaluate(async (b64) => {
    const p = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob())
    const c = new OffscreenCanvas(p.width, p.height).getContext('2d')!
    c.drawImage(p, 0, 0)
    return { size: [p.width, p.height], dots: [[650, 250], [100, 100], [200, 460]].map(([x, y]) => [...c.getImageData(x!, y!, 1, 1).data].slice(0, 3)) }
  }, s.picture)
  assert.deepEqual(got.size, [1280, 800])
  const [red, white, box] = got.dots as [number[], number[], number[]]
  assert.ok(red[0]! > 200 && red[1]! < 60, String(red))
  assert.ok(white.every((v) => v > 230), String(white))
  assert.ok(box.every((v) => v < 90), `the password box is covered: ${String(box)}`)
  const near = async (x: number, y: number) => (await w.raw('near', { page: w.now().page, spot: s.spot, x: Math.round((x / 1280) * 1000), y: Math.round((y / 800) * 1000) })).result as { n: number | null; name: string | null }
  assert.equal((await near(650, 250)).n, null)
  const pressed = await w.go('pressat', { page: w.now().page, spot: s.spot, x: Math.round((650 / 1280) * 1000), y: Math.round((250 / 800) * 1000) }, true)
  assert.match(pressed.text, /plot 7 chosen/)
  assert.equal(portal.changes.length, 0, 'what the press wanted to send was stopped')
  assert.ok((pressed as unknown as { stopped?: object }).stopped)
})

test('one of many equal buttons: the card says which row, and a yes for one row is not a yes for another', { timeout: 90_000 }, async () => {
  const w = worker()
  const row = (id: string, work: string): string => `<tr><td>${id}</td><td>${work} <span style="display:none">not seen</span></td><td><form method=post action="/save?id=${id}"><button>Withdraw</button></form></td></tr>`
  portal.setPage('/bids', `<table><tr><th>Number</th><th>Work</th><th></th></tr>${row('T-1', 'Road')}${row('T-2', 'Water tank')}${row('T-3', 'Roof')}</table>`)
  portal.changes.length = 0
  const p = await w.open('/bids')
  const n = Number([...p.text.matchAll(/\[(\d+) button\] Withdraw/g)][1]![1])
  const ready = async (): Promise<Card & { of: number; row?: string }> => { const r = await w.raw('ready', { page: w.now().page, n, name: 'Withdraw (2)' }); assert.equal(r.status, 'done', JSON.stringify(r)); return r.result as Card & { of: number; row?: string } }
  const card = await ready()
  assert.deepEqual([card.of, card.row], [3, 'T-2 | Water tank'])
  // The page puts other words beside the same button, with the same address.
  const tab = (await kit.program.browsers.find(w.who))!.ctx.pages().find((x) => x.url().endsWith('/bids'))!
  await tab.evaluate(() => { document.querySelectorAll('td')[3]!.textContent = 'T-9' })
  await assert.rejects(w.send(card), /changed/)
  assert.equal(portal.changes.length, 0)
  await w.open('/bids')
  const again = await w.raw('ready', { page: w.now().page, n: Number([...w.now().text.matchAll(/\[(\d+) button\] Withdraw/g)][1]![1]), name: 'Withdraw (2)' })
  await w.send(again.result as Card)
  assert.deepEqual(portal.changes.map((c) => c.path), ['/save?id=T-2'])
})

test('a part of the page that comes under our press does not count as the person', { timeout: 90_000 }, async () => {
  const w = worker()
  // As soon as the button is brought into view, new frames keep coming to lie over it.
  portal.setPage('/under', `<p>Works</p><div style="height:3000px"></div><button id=b style="width:200px;height:60px" onclick="document.title='open'">Open list</button><div style="height:900px"></div><script>
    let on = false
    addEventListener('scroll', () => {
      if (on) return; on = true
      const r = document.getElementById('b').getBoundingClientRect(), until = Date.now() + 1500
      const put = () => { document.getElementById('over')?.remove(); if (Date.now() > until) return
        const f = document.createElement('iframe'); f.id = 'over'; f.srcdoc = '<body>x'; f.style.cssText = 'position:fixed;border:0;left:' + r.left + 'px;top:' + r.top + 'px;width:200px;height:60px'; document.body.append(f); setTimeout(put, 25) }
      setTimeout(put, 0)
    }, true)</script>`)
  for (let i = 0; i < 6; i++) {
    await w.open('/under')
    await w.press('Open list').catch((e: Error) => assert.doesNotMatch(e.message, /person-is-using-it/))
    await wait(300)
    const s = await w.raw('look', { page: w.now().page })
    assert.doesNotMatch(JSON.stringify(s.result), /person-is-using-it/, `press ${i + 1}`)
  }
})

test('fields and buttons that share a name: the card shows every value, and the right button is pressed', { timeout: 90_000 }, async () => {
  const w = worker()
  portal.setPage('/rows', '<form method=post action="/save?row=1"><label>Rate <input name=a></label><button>Save row</button></form><form method=post action="/save?row=2"><label>Rate <input name=b></label><button>Save row</button></form>')
  portal.changes.length = 0
  const p = await w.open('/rows')
  const typed = await w.type({ Rate: '10', 'Rate (2)': '20' })
  assert.deepEqual(typed.wrong, [])
  const n = Number([...p.text.matchAll(/\[(\d+) button\] Save row/g)][1]![1])
  const made = await w.raw('ready', { page: w.now().page, n, name: 'Save row (2)' })
  assert.equal(made.status, 'done', JSON.stringify(made))
  const card = made.result as Card
  assert.deepEqual([card.values, card.nth, card.to], [{ Rate: '10', 'Rate (2)': '20' }, 0, `http://tender.localhost:${portal.port}/save?row=2`])
  await w.send(card)
  assert.deepEqual(portal.changes.map((c) => [c.path, c.body]), [['/save?row=2', 'b=20']])
})

test('the whole form: values typed and read back, a card made from the page, one send after the yes', { timeout: 120_000 }, async () => {
  const w = worker()
  portal.setPage('/form', '<p>Signed in as: Asha Rao</p><form method=post action="/save?via=form"><label>Firm <input name=firm></label><label>Zone <select name=zone><option value="">-</option><option>R1</option><option>C1</option></select></label><label><input type=checkbox name=ok> I agree</label><label>Day <input type=date name=day></label><label>Words <textarea name=w></textarea></label><input type=hidden name=t value=1><button>Hand in</button></form>')
  portal.changes.length = 0
  await w.open('/form')
  const typed = await w.type({ Firm: 'Rao & Sons', Zone: 'C1', 'I agree': 'yes', Day: '2027-02-01', Words: 'दो लाइन\nsecond line' })
  assert.deepEqual([typed.wrong, typed.changed], [[], false])
  await assert.rejects(w.type({ Zone: 'Z9' }), /no-such-choice: R1/)
  await assert.rejects(w.type({ Nobody: 'x' }), /no-such-field/)
  const card = await w.ready('Hand in')
  assert.deepEqual([card.site, card.account, card.button, card.method, card.values], [`tender.localhost:${portal.port}`, 'Asha Rao', 'Hand in', 'POST', { Firm: 'Rao & Sons', Zone: 'C1', 'I agree': 'yes', Day: '2027-02-01', Words: 'दो लाइन\nsecond line' }])
  assert.equal(portal.changes.length, 0, 'making the card sends nothing')
  const done = await w.send(card)
  assert.match(done.text, /Received\. Number R-/)
  assert.equal(portal.changes.length, 1)
  assert.equal(new URLSearchParams(portal.changes[0]!.body).get('w')?.replace(/\r\n/g, '\n'), 'दो लाइन\nsecond line')
  await assert.rejects(w.send(card), /changed-since-yes/, 'the same yes never sends twice')
  assert.equal(portal.changes.length, 1)
})

test('when anything on the card changed after the yes, nothing goes out', { timeout: 150_000 }, async () => {
  const w = worker()
  portal.setPage('/form', '<p>Signed in as: Asha Rao</p><form method=post action="/save?via=form"><label>Firm <input name=firm></label><label>Paper <input type=file name=p></label><button>Hand in</button></form>')
  portal.changes.length = 0
  const begin = async (): Promise<Card> => { await w.open('/form'); await w.type({ Firm: 'Rao' }); return w.ready('Hand in') }
  let card = await begin()
  await w.type({ Firm: 'Another' })
  await assert.rejects(w.send(card), /changed-since-yes/)
  card = await begin()
  for (const change of [{ site: 'other.example' }, { account: 'Ravi' }, { values: { Firm: 'Rao', More: 'x' } }, { files: [{ field: 'Paper', name: 'a.pdf', bytes: 1, mark: '1' }] }, { to: `${card.to}&x=1` }, { method: 'PUT' }, { button: 'Other' }, { hidden: 'x' }]) await assert.rejects(w.send({ ...card, ...change } as Card), /changed-since-yes/, JSON.stringify(change))
  await w.open('/tenders')
  await assert.rejects(w.send(card), /changed-since-yes/)
  await w.open('/odd/swap')
  const swap = await w.ready('Send')
  await assert.rejects(w.send(swap), /content-changed/, 'a hidden value changed at the last moment')
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})

test('a file goes in by parts, stands on the card, and arrives after the yes', { timeout: 90_000 }, async () => {
  const w = worker()
  portal.setPage('/up', '<form method=post enctype="multipart/form-data" action="/save?via=up"><label>Drawing <input type=file name=d></label><button>Hand in</button></form>')
  portal.changes.length = 0
  await w.open('/up')
  const bytes = Buffer.from('%PDF-1.4 pretend drawing %%EOF'.repeat(30_000))
  const size = 256 * 1024, parts = Math.ceil(bytes.length / size)
  for (let part = 0; part < parts; part++) await w.go('attach', { page: w.now().page, field: 'Drawing', name: 'plan.pdf', type: 'application/pdf', part, parts, data: bytes.subarray(part * size, (part + 1) * size).toString('base64'), mark: 1_700_000_000_123 })
  await w.go('look')
  const card = await w.ready('Hand in')
  assert.deepEqual(card.files, [{ field: 'Drawing', name: 'plan.pdf', bytes: bytes.length, mark: '1700000000123' }])
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
  await w.send(card)
  assert.equal(portal.changes.length, 1)
  assert.ok(portal.changes[0]!.body.includes('filename="plan.pdf"') && portal.changes[0]!.body.length > bytes.length)
})

test('fields only the person may fill stay shut, also after the page turns them into ordinary ones', { timeout: 90_000 }, async () => {
  const w = worker()
  const p = await w.open('/odd/secrets')
  assert.equal([...p.text.matchAll(/only the person fills this/g)].length, 7, p.text)
  for (const name of ['One time password', 'CVV', 'पासवर्ड', 'PIN', 'Card number', 'OTP', 'Code']) await assert.rejects(w.type({ [name]: '1' }), /person-fills-this/, name)
  assert.deepEqual((await w.type({ 'PIN code': '500001', Town: 'Hyderabad' })).wrong, [])
  for (const button of ['Show', 'Swap']) {
    await w.open('/odd/showpass')
    const after = await w.press(button)
    assert.doesNotMatch(JSON.stringify(after), /Hidden-77/, button)
    await assert.rejects(w.type({ 'Key word': 'x' }), /person-fills-this/)
  }
})

test('a form with a robot check is only for the person', { timeout: 60_000 }, async () => {
  const w = worker()
  portal.changes.length = 0
  await w.open('/odd/robot-form')
  await assert.rejects(w.ready('Send'), /robot-check/)
  assert.equal(portal.changes.length, 0)
})

test('a press that would land on something else because the page moved is swallowed', { timeout: 180_000 }, async () => {
  const w = worker()
  await w.open('/odd/moving')
  const b = (await kit.program.browsers.find(w.who))!
  portal.reads.length = 0
  const results: string[] = []
  for (let i = 0; i < 25; i++) {
    await w.open('/odd/moving')
    const p2 = b.ctx.pages().find((p) => p.url().endsWith('/odd/moving'))!
    const press = w.press('Keep it').then(() => 'pressed', (e: Error) => e.message)
    await wait(20 + i * 22)
    await p2.evaluate('swap()').catch(() => {})
    results.push(await press)
  }
  assert.deepEqual(portal.reads.filter((r) => r === '/hit?remove'), [], results.join())
  assert.ok(results.every((r) => r === 'pressed' || r.startsWith('page-moved')), results.join())
})

test('a slow page, a page that never answers, a huge one and one that never rests', { timeout: 200_000 }, async () => {
  const w = worker()
  assert.match((await w.open('/slow')).text, /Slow words/)
  assert.match((await w.open('/odd/late')).text, /Late button/)
  const huge = await w.open('/odd/huge')
  assert.ok(huge.text.length <= 12_000 && huge.next !== null && huge.size > 60_000)
  const rest = await w.raw('look', { page: huge.page, from: huge.next })
  assert.match((rest.result as Page).text, /^\| \d+ \|/)
  assert.match((await w.open('/odd/clock')).text, /Go/)
  const never = await w.raw('open', { address: `http://tender.localhost:${portal.port}/never` })
  assert.ok(['done', 'failed'].includes(never.status))
  assert.match((await w.open('/tenders')).text, /T-100/, 'and it goes on afterwards')
})

test('a fault of the site is never read as the page: bare ones fail, useful ones are shown, and after a press there is a way back', { timeout: 240_000 }, async () => {
  const w = worker()
  const why = async (path: string): Promise<string> => { const r = await w.raw('open', { address: path.startsWith('http') ? path : `http://tender.localhost:${portal.port}${path}` }); return r.status === 'done' ? 'done' : (r.result as { why: string }).why }
  for (const [path, want] of [['/fault?code=503', 'answered-503'], ['/fault?code=404', 'page-not-there'], ['/fault?code=403', 'page-refused-us'], [`http://nobody.localhost:${portal.port}/`, 'no-such-site'], ['http://tender.localhost:65001/', 'page-not-reached'], ['/never', 'page-too-slow'], ['/tenders', 'done']] as const) assert.equal(await why(path), want, path)
  // What came late from the slow page did not take the place of the next one.
  assert.match((await w.go('look')).text, /Road repair 1/)
  const rich = await w.open('/fault?code=404&rich') as Page & { fault?: string }
  assert.deepEqual([rich.fault, /All tenders/.test(rich.text)], ['page-not-there', true])
  const robot = await w.open('/fault?code=403&robot') as Page & { fault?: string }
  assert.deepEqual([robot.robot, /not a robot/.test(robot.text)], [true, true])
  portal.setPage('/links', '<h1>Links</h1><a href="/fault?code=502">Broken one</a> <a href="http://nobody.localhost/x">Gone one</a>')
  for (const [name, fault, text] of [['Broken one', 'answered-502', /Fault 502/], ['Gone one', 'no-such-site', /^$/]] as const) {
    await w.open('/links')
    const p = await w.press(name) as Page & { fault?: string }
    assert.equal(p.fault, fault)
    assert.match(p.text, text)
    assert.match((await w.go('back')).text, /# Links/)
  }
  // A person's yes, and then a fault: sent all the same, never "nothing was done".
  portal.setPage('/f', '<form method=post action="/fault?code=500"><label>Name <input name=name></label><button>Send</button></form>')
  await w.open('/f')
  await w.type({ Name: 'Asha' })
  assert.equal((await w.press('Send')).page.length > 0, true)
  portal.changes.length = 0
  const sent = await w.send(await w.ready('Send')) as Page & { sent?: boolean }
  assert.equal(sent.sent, true)
  assert.equal(portal.changes.length, 1)
})

test('every odd page can be opened and read without the site hearing anything but reading', { timeout: 300_000 }, async () => {
  const w = worker('ravi')
  portal.changes.length = 0
  for (const name of Object.keys(ODD)) { const r = await w.raw('open', { address: `http://tender.localhost:${portal.port}/odd/${name}` }); assert.equal(r.status, 'done', `${name}: ${JSON.stringify(r)}`) }
  assert.equal(portal.changes.length, 0, JSON.stringify(portal.changes))
})
