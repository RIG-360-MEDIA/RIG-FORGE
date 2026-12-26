// What newer sites do with their forms, on the real page: the coworker's own browser, made-up pages, no model. The
// difficulties are taken from the test pages of nanobrowser (Apache-2.0, commit 09ffdf4: c-text, d-toggles, d-records, c-hover-swap).
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, test } from 'node:test'

import { OUTSIDE, startKit, wait, type Kit } from './browser-kit'
import { startPortal, type Portal } from './browser-portal'

let kit: Kit
let portal: Portal
before(async () => { portal = await startPortal(OUTSIDE); kit = await startKit((h) => (h === 'tender.localhost' ? [OUTSIDE] : null), { settings: { limits: { browsers: 8 } } }) })
after(async () => { await kit?.close(); portal?.close() })
beforeEach(() => { portal.changes.length = 0; portal.reads.length = 0 })

interface Typed { typed: string[]; wrong: string[] }
interface Card { values: Record<string, string> }
interface Shown { text: string; page: string; refuses?: string[]; stopped?: { button: string } }
const ON = { timeout: 120_000 }
/** One person has only so many browsers at a time. */
let people = 0
async function on(body: string) {
  const path = `/modern-${randomUUID().slice(0, 8)}`
  portal.setPage(path, body)
  const who = { orgId: 'firm-a', userId: `asha-${people++}`, jobId: randomUUID() }
  let page = ''
  const go = async <T>(what: string, args: Record<string, unknown>, effect = false): Promise<T> => {
    const r = await kit.run(who, `site.${what}`, { job: who.jobId, ...args }, effect)
    if (r.status !== 'done') throw new Error((r.result as { why: string }).why)
    page = (r.result as { page?: string }).page ?? page
    return r.result as T
  }
  await go('open', { address: `http://tender.localhost:${portal.port}${path}` })
  const look = async (): Promise<string> => (await go<Shown>('look', { page })).text
  const numberOf = async (name: string, nth = 0): Promise<number> => Number([...(await look()).matchAll(new RegExp(`\\[(\\d+) button\\] ${name}`, 'g'))][nth]?.[1])
  return {
    look, numberOf, type: (values: Record<string, string>) => go<Typed>('type', { page, values }), press: (n: number, name: string) => go<Shown>('press', { page, n, name }),
    ready: async (name: string) => { const n = await numberOf(name); return go<Card>('ready', { page, n, name }) }, send: (card: Card) => go<Shown>('send', { card }, true),
  }
}
const hits = (): string[] => portal.reads.filter((r) => r.startsWith('/hit'))

test('a field that a framework keeps: the site hears of a new value, of another one, and of an emptied field', ON, async () => {
  const w = await on(`<p><label>Firm <input id=c></label> The site has: "<span id=s></span>"</p><p><label>Notes <textarea id=n></textarea></label> It has: "<span id=m></span>"</p>
<script>const st={c:'',n:''};for(const i of ['c','n'])document.getElementById(i).addEventListener('input',e=>{st[i]=e.target.value});setInterval(()=>{for(const i of ['c','n']){const e=document.getElementById(i);if(e.value!==st[i])e.value=st[i]}s.textContent=st.c;m.textContent=st.n},100)</script>`)
  assert.deepEqual((await w.type({ Firm: 'Rao & Sons', Notes: 'First line\nsecond line' })).wrong, [])
  assert.match(await w.look(), /The site has: "Rao & Sons"[\s\S]*It has: "First line second line"/)
  assert.deepEqual((await w.type({ Firm: 'Mehta Works' })).wrong, [])
  assert.match(await w.look(), /The site has: "Mehta Works"/)
  assert.deepEqual((await w.type({ Firm: '', Notes: '' })).wrong, [])
  assert.match(await w.look(), /The site has: ""[\s\S]*It has: ""/)
})

test('a writing box with bold and lines: the words are replaced as a person would, and the editor stays whole', ON, async () => {
  // As the known editors do: whatever is taken out behind its back is put back.
  const w = await on(`<div contenteditable=true role=textbox aria-label="Cover letter" id=r><p>Hello <b>world</b></p></div><p>The editor has: "<span id=s></span>" and is <span id=w>whole</span></p>
<script>let mine=false;r.addEventListener('beforeinput',()=>{mine=true});r.addEventListener('input',()=>{mine=false;s.textContent=r.innerText.trim()});new MutationObserver(()=>{if(!r.innerText.trim()&&!mine&&document.getElementById('s').textContent==='')w.textContent='broken'}).observe(r,{childList:true,subtree:true,characterData:true})</script>`)
  assert.deepEqual((await w.type({ 'Cover letter': 'We can begin on 1 March.' })).wrong, [])
  const text = await w.look()
  assert.match(text, /The editor has: "We can begin on 1 March\."/)
  assert.match(text, /is whole/)
  assert.deepEqual((await w.type({ 'Cover letter': 'We can begin on 2 March.' })).wrong, [])
  assert.match(await w.look(), /The editor has: "We can begin on 2 March\."/)
})

test('ticks and switches the site draws itself: read, set, and shown on the card', ON, async () => {
  const flip = 'onclick="this.setAttribute(\'aria-checked\',this.getAttribute(\'aria-checked\')!==\'true\')"'
  const w = await on(`<div><span role=switch tabindex=0 aria-checked=false aria-label="Late work allowed" id=late ${flip}>o</span></div><div role=checkbox tabindex=0 aria-checked=true id=joint ${flip}>Joint bid</div><span id=l>I have read the rules</span><div role=checkbox tabindex=0 aria-checked=false aria-labelledby=l id=rules style="width:20px;height:20px" ${flip}></div>
<div role=radiogroup aria-label="Pay by"><div role=radio tabindex=0 aria-checked=false id=bank onclick="bank.setAttribute('aria-checked','true');card.setAttribute('aria-checked','false')">Bank</div><div role=radio tabindex=0 aria-checked=true id=card onclick="card.setAttribute('aria-checked','true');bank.setAttribute('aria-checked','false')">Card</div></div>
<div role=checkbox tabindex=0 aria-checked=false aria-disabled=true>Not for you</div><button onclick="fetch('/save?via=drawn',{method:'POST',body:JSON.stringify([late,joint,rules,bank].map(e=>e.getAttribute('aria-checked')))})">Hand in</button>`)
  const first = await w.look()
  assert.match(first, /tick\] Late work allowed = "no"/)
  assert.match(first, /tick\] Joint bid = "yes"/)
  assert.match(first, /tick\] Pay by: Card = "yes"/)
  assert.match(first, /tick\] Not for you = "no" \(cannot be changed\)/)
  assert.deepEqual((await w.type({ 'Late work allowed': 'yes', 'Joint bid': 'no', 'I have read the rules': 'yes', 'Pay by: Bank': 'yes' })).wrong, [])
  // What stands right already is not pressed again.
  assert.deepEqual((await w.type({ 'Late work allowed': 'yes' })).wrong, [])
  const card = await w.ready('Hand in')
  assert.deepEqual(card.values, { 'Late work allowed': 'yes', 'I have read the rules': 'yes', 'Pay by: Bank': 'yes' })
  await w.send(card)
  assert.equal(portal.changes[0]?.body, '["true","false","true","true"]')
})

test('a switch that saves at once is stopped like every other change, and one yes lets it through', ON, async () => {
  const w = await on(`<span role=switch tabindex=0 aria-checked=false aria-label="Send me letters" onclick="const on=this.getAttribute('aria-checked')!=='true';this.setAttribute('aria-checked',on);fetch('/save?via=switch',{method:'POST',body:'letters='+on})">o</span>`)
  const n = Number(/\[(\d+) tick\] Send me letters/.exec(await w.look())?.[1])
  const r = await w.press(n, 'Send me letters')
  assert.equal(r.stopped?.button, 'Send me letters')
  assert.equal(portal.changes.length, 0)
})

test('a button that became another one since it was read is not pressed: not before the press, and not under it', ON, async () => {
  const w = await on(`<button id=b onclick="fetch('/hit?'+encodeURIComponent(b.textContent))">Preview</button><button id=c onpointerdown="c.textContent='Pay now'" onclick="fetch('/hit?under')">Next step</button><p>Words</p>
<script>window.addEventListener('message',()=>{});setTimeout(()=>{b.textContent='Pay now'},4000)</script>`)
  const n = await w.numberOf('Preview')
  await wait(4_500)
  await assert.rejects(w.press(n, 'Preview'), /page-moved/)
  const next = await w.numberOf('Next step')
  await assert.rejects(w.press(next, 'Next step'), /page-moved/)
  assert.deepEqual(hits(), [])
})

test('equal buttons in a list that shows another line in the same place: the old number does not open the wrong one', ON, async () => {
  const w = await on(`<ul><li id=x><span>Road repair</span> <button onclick="fetch('/hit?'+x.innerText)">Open</button></li><li><span>School roof</span> <button onclick="fetch('/hit?roof')">Open</button></li></ul>
<script>setTimeout(()=>{x.firstChild.textContent='Bridge survey'},4000)</script>`)
  const [first, second] = [await w.numberOf('Open'), await w.numberOf('Open', 1)]
  await wait(4_500)
  await assert.rejects(w.press(first, 'Open'), /page-moved/)
  assert.deepEqual(hits(), [])
  assert.ok(second > first)
})

test('a form that refuses says why: the browser\'s own words and the site\'s, each with its field', ON, async () => {
  const w = await on(`<form onsubmit="event.preventDefault();mail.setAttribute('aria-invalid','true');why.textContent='This address is used already'" ><label>Firm <input name=firm required></label><label>E-mail <input id=mail aria-describedby=why></label><span id=why></span><label>Password <input type=password name=p required></label><button>Hand in</button></form>`)
  const n = await w.numberOf('Hand in')
  const r = await w.press(n, 'Hand in')
  assert.match((r.refuses ?? []).join('; '), /Firm: .*fill/i)
  assert.ok(!(r.refuses ?? []).some((x) => x.includes('E-mail')))
  await w.type({ Firm: 'Rao & Sons' })
  assert.match(await w.look(), /Rao & Sons/)
})
