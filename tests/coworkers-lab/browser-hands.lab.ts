// H-2, take over and sign-ins, the browser's half: pictures only for who may look, one pair of hands at a time.
//   node --import tsx --test tests/coworkers-lab/browser-hands.lab.ts
import './plain-ok'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, afterEach, before, test } from 'node:test'

import type { Page } from '@playwright/test'

import type { BrowserWho } from '../../lib/coworkers/browser-ticket'
import { OUTSIDE, startKit, until, wait, type Kit } from './browser-kit'
import { PASSWORD, startPortal, type Portal } from './browser-portal'

let portal: Portal
let kit: Kit
before(async () => {
  portal = await startPortal(OUTSIDE)
  kit = await startKit((h) => (['tender.localhost', 'two.localhost'].includes(h) ? [OUTSIDE] : null))
}, { timeout: 60_000 })
after(async () => { await kit?.close(); portal?.close() })
const open: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const c of open.splice(0)) await c().catch(() => {}) })

interface Shown { page: string; text: string; address: string }
interface Pic { closesInSeconds?: number; wantsFile?: { many: boolean }; got?: Array<{ name: string; kept: boolean }>; open: boolean; no: number; passing?: string | null; picture?: string; hands?: string; asks?: { type: string; text: string } | null; address?: string }
const at = (path: string): string => `http://tender.localhost:${portal.port}${path}`
const why = (e: unknown): string => (e as { why?: string }).why ?? String(e)
const refusal = async (p: Promise<unknown>): Promise<string> => p.then(() => 'went through', why)

function job(over: Partial<BrowserWho> = {}) {
  const who: BrowserWho = { orgId: 'firm-a', userId: 'asha', jobId: randomUUID(), family: 'one-family', ...over }
  const say = async (what: string, args: Record<string, unknown> = {}): Promise<{ status: string; result: Shown & { why?: string } }> => (await kit.run(who, `site.${what}`, { job: who.jobId, ...args })) as never
  open.push(() => say('close'))
  const line = async (mode: 'watch' | 'drive') => ((await kit.web.view(who, mode)) as { line: string }).line
  const look = async (l: string, since?: number, as = who) => (await kit.web.json(as, 'live', { line: l, ...(since === undefined ? {} : { since }) })) as Pic
  const hands = (l: string, body: Record<string, unknown>, as = who) => kit.web.json(as, 'hands', { line: l, ...body }) as Promise<{ ok: true; waiting?: boolean; signIn?: { site: string; cookies: Array<{ name: string }> } | null }>
  /** The window the person sees, only to know where things stand on it. */
  const window = async (): Promise<Page> => (await kit.program.browsers.find(who))!.ctx.pages().filter((p) => p.url().startsWith('http')).at(-1)!
  const click = async (l: string, selector: string): Promise<void> => {
    const b = (await (await window()).locator(selector).first().boundingBox())!
    const [x, y] = [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]
    await hands(l, { do: 'input', events: [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, button: 'left', clicks: 1 }, { kind: 'mouse', type: 'up', x, y, button: 'left', clicks: 1 }] })
  }
  const type = (l: string, text: string) => hands(l, { do: 'input', events: [...text].flatMap((c) => [{ kind: 'key', type: 'down', key: c, text: c }, { kind: 'key', type: 'up', key: c }]) })
  /** Until the wheel is really in the person's hands. */
  const take = async (l: string, body: Record<string, unknown> = {}): Promise<void> => { await hands(l, { do: 'take', ...body }); assert.ok(await until(async () => (await look(l)).hands === 'person', 40_000), 'the person has the wheel') }
  return { who, say, line, look, hands, take, window, click, type, open: async (path: string) => { const r = await say('open', { address: at(path) }); assert.equal(r.status, 'done', JSON.stringify(r)); return r.result } }
}

test('a picture is made only when somebody asks, small, not more than four a second, and none is left when nobody looks', { timeout: 90_000 }, async () => {
  const j = job()
  await j.open('/tenders')
  assert.deepEqual([kit.program.live.watching, kit.program.live.kept], [0, 0])
  const l = await j.line('watch')
  const first = await j.look(l)
  const bytes = Buffer.from(first.picture!, 'base64')
  assert.deepEqual([first.open, first.hands, bytes.subarray(0, 3).toString('hex')], [true, 'coworker', 'ffd8ff'])
  assert.ok(bytes.length > 3_000 && bytes.length < 200_000, `${bytes.length} bytes`)
  assert.equal(first.address, at('/tenders'))
  const same = await j.look(l, first.no)
  assert.equal(same.picture === undefined || same.no !== first.no, true, 'an old picture is not sent twice')
  const seen = new Set<number>()
  const other = await j.line('watch')
  for (const end = Date.now() + 2_000; Date.now() < end;) for (const x of [l, other]) seen.add((await j.look(x)).no)
  assert.ok(seen.size >= 2 && seen.size <= 10, `${seen.size} pictures in two seconds for two who look`)
  kit.program.live.tidy(Date.now() + 16_000)
  assert.deepEqual([kit.program.live.watching, kit.program.live.kept], [0, 0])
  assert.equal(await refusal(j.look(l)), 'line-ended')
})

test('watching live: each change is there at once, a still page costs nothing, and secrets stay covered', { timeout: 120_000 }, async () => {
  const j = job()
  await j.open('/tenders')
  const page = await j.window()
  const l = await j.line('watch')
  const next = async (since: number | undefined, wait = 6_000): Promise<Pic> => (await kit.web.json(j.who, 'live', { line: l, ...(since === undefined ? {} : { since }), wait })) as Pic
  // Until the page stands still.
  let now = await next(undefined)
  for (let i = 0; i < 20; i++) { const p = await next(now.no, 700); if (p.no === now.no) break; now = p }
  const quiet = performance.now()
  assert.equal((await next(now.no, 1_500)).no, now.no, 'nothing changed: no new picture')
  assert.ok(performance.now() - quiet > 1_400, 'and it waited all the while')
  // A change on the page: how long until its picture is here?
  const took: number[] = []
  for (const colour of ['red', 'blue', 'red', 'blue', 'red']) {
    const waits = next(now.no)
    await new Promise((r) => { setTimeout(r, 300) })
    const t0 = performance.now()
    await page.evaluate((c) => { document.body.style.background = c }, colour)
    now = await waits
    took.push(Math.round(performance.now() - t0))
    assert.ok(now.picture, colour)
    for (let i = 0; i < 10; i++) { const p = await next(now.no, 400); if (p.no === now.no) break; now = p }
  }
  // Something that moves all the time: how many pictures a second?
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'mover'; d.style.cssText = 'position:fixed;top:0;left:0;width:80px;height:80px;background:green'; document.body.append(d); let x = 0; setInterval(() => { x = (x + 7) % 900; d.style.left = `${x}px` }, 16) })
  let n = 0
  for (const end = Date.now() + 4_000; Date.now() < end;) { now = await next(now.no); if (now.picture) n++ }
  console.log(`# a change is seen after ${took.join(', ')} ms; ${(n / 4).toFixed(1)} pictures a second while it moves`)
  assert.ok(took.every((ms) => ms < 700), took.join(', '))
  assert.ok(n >= 16, `${n} pictures in four seconds`)
})

test('a line works only for its own firm, person and job, and one for watching never drives', { timeout: 90_000 }, async () => {
  const j = job()
  await j.open('/tenders')
  const l = await j.line('watch')
  for (const over of [{ orgId: 'firm-b' }, { userId: 'ravi' }, { jobId: randomUUID() }]) assert.equal(await refusal(j.look(l, undefined, { ...j.who, ...over })), 'line-ended')
  assert.equal(await refusal(j.look('made-up')), 'line-ended')
  for (const what of ['take', 'give', 'input']) assert.equal(await refusal(j.hands(l, { do: what })), 'only-watching')
  assert.equal(await refusal(kit.web.json(j.who, 'do', { id: 'x', what: 'site.look', args: { job: j.who.jobId }, hasEffect: false })), 'wrong-use', 'the page may never give a coworker’s command')
  assert.equal(await refusal(kit.door.view(j.who, 'drive')), 'wrong-use', 'nor the coworker’s side look on')
  const d = await j.line('drive')
  assert.equal(await refusal(j.hands(d, { do: 'input', events: [{ kind: 'mouse', type: 'down', x: 1, y: 1, button: 'left' }] })), 'not-your-turn', 'first take over, then press')
})

test('take over locks the coworker out at once; after "carry on" it must look again', { timeout: 120_000 }, async () => {
  const j = job()
  const p = await j.open('/tenders')
  const l = await j.line('drive')
  const watcher = await j.line('watch')
  // A step of the coworker is under way in this very moment.
  const running = j.say('next', { page: p.page })
  await j.take(l)
  await running
  for (const [what, args] of [['press', { page: p.page, n: 1, name: 'Home' }], ['look', {}], ['open', { address: at('/') }], ['back', {}], ['type', { page: p.page, values: { 'Search words': 'x' } }], ['same', { card: {} }]] as const) {
    const r = await j.say(what, args)
    assert.deepEqual([what, r.status, /person-is-using-it|look-again/.test(r.result.why ?? '')], [what, 'failed', true], JSON.stringify(r))
  }
  const [mine, theirs] = [await j.look(l), await j.look(watcher)]
  assert.deepEqual([mine.hands, Boolean(mine.picture), theirs.hands, theirs.picture], ['person', true, 'person', undefined], `no pictures for anyone else while the person drives ${JSON.stringify({ ...mine, picture: undefined })}`)
  await j.click(l, 'a[href="/apply"]')
  assert.ok(await until(async () => (await j.look(l)).address === at('/login')))
  await j.hands(l, { do: 'give' })
  assert.equal((await j.say('press', { page: p.page, n: 1, name: 'Home' })).result.why, 'look-again')
  const again = await j.say('look')
  assert.deepEqual([again.status, again.result.address], ['done', at('/login')])
  assert.equal(await refusal(j.hands(l, { do: 'input', events: [{ kind: 'text', text: 'x' }] })), 'not-your-turn')
})

test('the wheel passes when the running step has ended, the page says so, and no new step begins', { timeout: 120_000 }, async () => {
  const j = job()
  await j.open('/tenders')
  const l = await j.line('drive')
  const running = j.say('open', { address: at('/slow?ms=9000') })
  await wait(700)
  const answer = await j.hands(l, { do: 'take' })
  assert.equal(answer.waiting, true)
  const meanwhile = await j.look(l)
  assert.deepEqual([meanwhile.hands, meanwhile.passing], ['coworker', 'waiting'])
  const next = j.say('look')
  assert.match((await running).result.text, /Slow words/, 'what was under way ends properly')
  assert.equal((await next).result.why, 'person-is-using-it')
  assert.ok(await until(async () => (await j.look(l)).hands === 'person'))
  assert.equal((await j.look(l)).passing, null)
  await j.hands(l, { do: 'give' })
  // The person changes their mind while waiting.
  const again = j.say('open', { address: at('/slow') })
  await wait(700)
  await j.hands(l, { do: 'take' })
  await j.hands(l, { do: 'give' })
  await again
  await wait(500)
  assert.deepEqual([(await j.look(l)).hands, (await j.say('look')).status], ['coworker', 'done'])
})

test('a part from another site takes the words of the coworker and of the person, each time in the right field', { timeout: 180_000 }, async () => {
  const j = job()
  // The cursor stood in the part from elsewhere; on the next page it must find the way back.
  for (const part of ['far part', 'own part', 'far part', 'own part']) {
    const p = await j.open('/odd/frames')
    const n = /\[(\d+) field\] Reason/.exec(p.text.slice(p.text.indexOf(part)))![1]!
    const r = await j.say('type', { page: p.page, values: { [n]: `सड़क for the ${part}` } })
    assert.equal(r.status, 'done', JSON.stringify(r))
    const { text } = (await j.say('look')).result
    assert.ok(text.slice(text.indexOf(part)).split('Send part')[0]!.includes(`Reason = "सड़क for the ${part}"`), text)
  }
  await j.open('/odd/frames')
  const l = await j.line('drive')
  await j.take(l)
  const w = await j.window()
  await j.hands(l, { do: 'input', events: [{ kind: 'mouse', type: 'wheel', x: 100, y: 100, dx: 0, dy: 2_000 }] })
  const field = w.frameLocator('iframe[title=far]').locator('input[name=reason]')
  assert.ok(await until(async () => ((await field.boundingBox())?.y ?? 9_999) < 700, 10_000))
  await wait(500)
  const b = (await field.boundingBox())!
  const [x, y] = [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]
  await j.hands(l, { do: 'input', events: [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, button: 'left', clicks: 1 }, { kind: 'mouse', type: 'up', x, y, button: 'left', clicks: 1 }] })
  await j.type(l, 'by hand')
  await j.hands(l, { do: 'input', events: [{ kind: 'text', text: ' हाँ' }] })
  assert.equal(await field.inputValue(), 'by hand हाँ')
  assert.equal(portal.changes.length, 0)
})

test('secret fields are covered in every picture but the one of the person who drives', { timeout: 120_000 }, async () => {
  const j = job()
  const box = 'style="position:absolute;left:100px;width:300px;height:60px;font-size:40px;border:0;background:#fff'
  portal.setPage('/secrets', `<body style="margin:0;background:#fff"><input name=password type=text value="XXXXXXXX" ${box};top:100px"><input name=town value="XXXXXXXX" ${box};top:300px"><input type=password name=p ${box};top:500px"></body>`)
  portal.setPage('/inner', `<body style="margin:0"><label>OTP <input name=o value="XXXXXXXX" style="width:300px;height:60px;font-size:40px"></label></body>`)
  /** How dark the darkest and the lightest dot are in a part of the picture, asked of Chromium itself. */
  const dots = async (picture: string, x: number, y: number): Promise<[number, number]> => (await (await j.window()).context().pages()[0]!.evaluate(`(async () => { const i = await createImageBitmap(await (await fetch('data:image/jpeg;base64,${picture}')).blob()); const c = new OffscreenCanvas(i.width, i.height); const d = c.getContext('2d'); d.drawImage(i, 0, 0); const p = d.getImageData(${x}, ${y}, 200, 40).data; let lo = 255, hi = 0; for (let k = 0; k < p.length; k += 4) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]) } return [lo, hi] })()`)) as [number, number]
  await j.open('/secrets')
  const l = await j.line('drive')
  const seen = (await j.look(l)).picture!
  const [secretLo, secretHi] = await dots(seen, 110, 110), [townLo, townHi] = await dots(seen, 110, 310), [emptyLo] = await dots(seen, 110, 510)
  assert.ok(secretHi < 90 && secretLo > 20, `covered: ${secretLo} to ${secretHi}`)
  assert.ok(townLo < 90 && townHi > 200, `an ordinary field can be read: ${townLo} to ${townHi}`)
  assert.ok(emptyLo > 200, 'an empty one hides nothing')
  await j.take(l)
  const own = await dots((await j.look(l)).picture!, 110, 110)
  assert.ok(own[0] < 90 && own[1] > 200, 'the person sees their own words')
  await j.hands(l, { do: 'give' })
  portal.setPage('/framed', `<body style="margin:0"><div style="height:200px"></div><iframe src="http://two.localhost:${portal.port}/inner" style="border:0;margin-left:50px;width:600px;height:200px"></iframe></body>`)
  await j.open('/framed')
  const at2 = await j.window().then(async (w) => { const f = w.frames().find((x) => x.url().includes('two.localhost'))!; return (await f.locator('input').boundingBox())! })
  const framed = await dots((await j.look(l)).picture!, Math.round(at2.x) + 10, Math.round(at2.y) + 10)
  assert.ok(framed[1] < 90, `covered inside a window of another site: ${framed}`)
})

test('a sign-in with a one-time code by the person: kept for this person only, never in anything the coworker gets', { timeout: 180_000 }, async () => {
  const j = job()
  const told: string[] = []
  const p = await j.open('/apply')
  told.push(JSON.stringify(p))
  const l = await j.line('drive')
  await j.take(l)
  await j.click(l, 'input[name=user]'); await j.type(l, 'Asha Rao')
  await j.click(l, 'input[name=password]'); await j.type(l, PASSWORD)
  await j.hands(l, { do: 'input', events: [{ kind: 'key', type: 'down', key: 'Enter', code: 'Enter', number: 13, text: '\r' }, { kind: 'key', type: 'up', key: 'Enter', code: 'Enter', number: 13 }] })
  assert.ok(await until(async () => (await j.look(l)).address === at('/otp')))
  await j.click(l, 'input[name=otp]'); await j.type(l, portal.codes()); await j.click(l, 'main button')
  assert.ok(await until(async () => (await j.look(l)).address === at('/')))
  const { signIn } = await j.hands(l, { do: 'give', keepSignIn: true })
  assert.deepEqual([signIn!.site, signIn!.cookies.map((c) => c.name)], ['tender.localhost', ['sid']])
  const back = await j.say('look')
  told.push(JSON.stringify(back.result))
  assert.match(back.result.text, /Welcome, Asha Rao/)
  assert.match((await j.open('/apply')).text, /Bid, step 1/)
  assert.doesNotMatch(told.join(), new RegExp(`${PASSWORD}|${portal.codes()}|"sid"|${(signIn as unknown as { cookies: Array<{ value: string }> }).cookies[0]!.value}`))
  // The browser ends. A new one knows nothing, until the kept sign-in is put back.
  await kit.door.json(j.who, 'end', {})
  const fresh = job()
  assert.match((await fresh.open('/apply')).text, /Password/)
  await kit.door.json(j.who, 'end', {})
  await kit.door.json(fresh.who, 'sign-in', signIn)
  assert.match((await fresh.open('/apply')).text, /Bid, step 1/)
  const mate = job({ userId: 'ravi' })
  assert.match((await mate.open('/apply')).text, /Password/)
  assert.equal(await refusal(kit.web.json(fresh.who, 'sign-in', signIn)), 'wrong-use')
})

test('a kept sign-in brings nothing to any other site', { timeout: 60_000 }, async () => {
  const j = job({ userId: 'nila' })
  const c = (domain: string) => ({ name: 'x', value: '1', domain, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const })
  await kit.door.json(j.who, 'sign-in', { site: 'tender.localhost', origin: at(''), cookies: [c('tender.localhost'), c('two.localhost')], store: {} })
  const b = (await kit.program.browsers.find(j.who))!
  assert.deepEqual((await b.ctx.cookies()).map((x) => x.domain), ['tender.localhost'])
  assert.equal(b.personal, true)
})

test('text the coworker typed is asked about first: thrown away, or it becomes the person’s own', { timeout: 120_000 }, async () => {
  const j = job()
  portal.setPage('/form', '<form method=post action="/save?via=hands"><label>Firm <input name=firm></label><button>Hand in</button></form>')
  portal.changes.length = 0
  const typed = async (): Promise<string> => { const p = await j.open('/form'); await j.say('type', { page: p.page, values: { Firm: 'From the coworker' } }); return j.line('drive') }
  const l = await typed()
  assert.equal(await refusal(j.hands(l, { do: 'take' })), 'typed-text-waiting')
  await j.take(l, { keep: false })
  assert.equal(await (await j.window()).locator('input').inputValue(), '')
  await j.hands(l, { do: 'give' })
  const l2 = await typed()
  await j.take(l2, { keep: true })
  assert.equal(portal.changes.length, 0)
  await j.click(l2, 'button')
  assert.ok(await until(() => portal.changes.length === 1))
  assert.equal(new URLSearchParams(portal.changes[0]!.body).get('firm'), 'From the coworker')
  await j.hands(l2, { do: 'give' })
  assert.match((await j.say('look')).result.text, /Received/)
})

test('a page that waits for the person to sign in is still there an hour later; any other quiet page is closed after ten minutes', { timeout: 120_000 }, async () => {
  const j = job({ userId: 'late-person' })
  const later = (minutes: number): Promise<number> => kit.program.browsers.tidy(Date.now() + minutes * 60_000)
  // Everybody else's browser may close here; only this person's counts.
  const there = async (): Promise<boolean> => (await kit.program.browsers.find(j.who)) !== null
  await j.open('/login')
  await later(60)
  assert.equal(await there(), true)
  const l = await j.line('drive')
  await j.take(l)
  assert.match((await j.look(l)).address!, /\/login$/)
  await j.hands(l, { do: 'give' })
  // A second job of the same person reads something else: the first one's page stays.
  const second = job({ userId: 'late-person' })
  await second.open('/tenders')
  await later(60)
  assert.equal(await there(), true)
  // The coworker went on to a page that needs nobody.
  await j.open('/tenders')
  await later(9)
  assert.equal(await there(), true)
  await later(11)
  assert.equal(await there(), false)
  // Two hours are the end of waiting too.
  await j.open('/login')
  await later(121)
  assert.equal(await there(), false)
})

test('while the person drives: a file from their own computer goes into the box they press, and a file the site gives is kept for the job', { timeout: 120_000 }, async () => {
  portal.setPage('/upload', '<form method=post action="/save?via=files" enctype="multipart/form-data"><label>Receipt <input type=file name=receipt id=receipt></label><button>Hand in</button></form><p id=now></p><a href="/file/T-100.pdf" id=here>Papers</a> <a href="/file/T-100.pdf" target=_blank id=apart>Papers in a window</a><script>receipt.onchange=()=>{now.textContent=[...receipt.files].map(f=>f.name+":"+f.size).join()}</script>')
  const j = job()
  await j.open('/upload')
  const input = (events: Array<Record<string, unknown>>) => j.hands(l, { do: 'input', events })
  const l = await j.line('drive')
  await j.take(l)
  const p = await j.window()
  await j.click(l, '#receipt')
  assert.ok(await until(async () => (await j.look(l)).wantsFile !== undefined, 8_000), 'the page of the person hears that a file is wanted')
  assert.deepEqual((await j.look(l)).wantsFile, { many: false })
  const data = Buffer.from('a receipt of 10 rupees')
  await input([{ kind: 'file', name: 'receipt.txt', type: 'text/plain', part: 0, parts: 2, data: data.subarray(0, 9).toString('base64') }])
  await input([{ kind: 'file', name: 'receipt.txt', type: 'text/plain', part: 1, parts: 2, data: data.subarray(9).toString('base64') }])
  assert.ok(await until(async () => (await p.locator('#now').innerText()) === `receipt.txt:${data.length}`, 8_000), await p.locator('#now').innerText())
  assert.ok(await until(async () => (await j.look(l)).wantsFile === undefined, 5_000), 'the box is served')
  await j.click(l, '#here')
  assert.ok(await until(async () => ((await j.look(l)).got)?.length === 1, 10_000), 'the file is told to the person')
  await j.click(l, '#apart')
  assert.ok(await until(async () => ((await j.look(l)).got)?.length === 2, 10_000), 'also one in a window of its own')
  assert.ok(await until(async () => (await j.look(l)).address === at('/upload'), 5_000), 'and the person is back on the page')
  await j.hands(l, { do: 'give' })
  const after = (await j.say('look')).result as unknown as { files: Array<{ name: string; size?: number }> }
  assert.equal(after.files.length, 2)
  assert.ok(after.files.every((f) => f.name.endsWith('.pdf') && f.size! > 0), JSON.stringify(after.files))
})

test('while the person drives an ordinary page it is not closed under their hands, and nobody else gets its place; the last two minutes are said', { timeout: 120_000 }, async (t) => {
  const j = job({ userId: 'slow-writer' })
  portal.setPage('/letter', '<form method=post action="/save?via=form"><label>Letter <input name=letter></label><button>Hand in</button></form>')
  await j.open('/letter')
  const b = (await kit.program.browsers.find(j.who))!
  const l = await j.line('drive')
  await j.take(l)
  await j.click(l, 'input')
  await j.type(l, 'Dear')
  const start = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now: start })
  // Twenty minutes, one word every five.
  for (let i = 1; i <= 4; i++) {
    t.mock.timers.setTime(start + i * 5 * 60_000)
    await kit.program.browsers.tidy()
    assert.equal(b.closed, null, `after ${i * 5} minutes`)
    assert.equal(b.mayGo(), false, 'nobody else gets it')
    const again = await j.line('drive')
    assert.equal((await j.look(again)).closesInSeconds, undefined)
    await j.type(again, ' sir')
  }
  assert.equal(await (await j.window()).locator('input').inputValue(), 'Dear sir sir sir sir')
  // The person only reads: the open window counts, but after ten minutes without a touch another person may have the place.
  t.mock.timers.setTime(start + 29 * 60_000)
  const reading = await j.line('drive')
  await j.look(reading)
  t.mock.timers.setTime(start + 38 * 60_000)
  await kit.program.browsers.tidy()
  assert.deepEqual([b.closed, b.mayGo()], [null, true])
  // Given back and left alone: said two minutes before, then closed.
  await j.hands(await j.line('drive'), { do: 'give' })
  t.mock.timers.setTime(start + 46.5 * 60_000)
  const said = (await j.look(await j.line('watch'))).closesInSeconds
  assert.ok(said !== undefined && said > 60 && said <= 120, String(said))
  t.mock.timers.setTime(start + 49 * 60_000)
  await kit.program.browsers.tidy()
  assert.equal(b.closed, 'not-used')
})

test('a page with a card that waits for a yes is still there an hour later', { timeout: 90_000 }, async () => {
  const j = job({ userId: 'card-person' })
  portal.setPage('/card', '<form method=post action="/save?via=form"><label>Firm <input name=firm></label><button>Hand in</button></form>')
  const p = await j.open('/card')
  const ready = await j.say('ready', { page: p.page, n: Number(/\[(\d+) button\] Hand in/.exec(p.text)![1]), name: 'Hand in' })
  assert.equal(ready.status, 'done', JSON.stringify(ready))
  await kit.program.browsers.tidy(Date.now() + 60 * 60_000)
  assert.notEqual(await kit.program.browsers.find(j.who), null)
  await kit.program.browsers.tidy(Date.now() + 121 * 60_000)
  assert.equal(await kit.program.browsers.find(j.who), null)
})

test('a box asking "are you sure?" and a new window are shown to the person who drives', { timeout: 120_000 }, async () => {
  const j = job()
  portal.changes.length = 0
  await j.open('/odd/confirm')
  const l = await j.line('drive')
  await j.take(l)
  for (const yes of [false, true]) {
    void j.click(l, 'button').catch(() => {})
    let asks: Pic['asks'] = null
    assert.ok(await until(async () => { asks = (await j.look(l)).asks; return Boolean(asks) }), 'the box is shown')
    assert.deepEqual(asks, { type: 'confirm', text: 'Send the bid for good?' })
    assert.equal(portal.changes.length, 0)
    await j.hands(l, { do: 'input', events: [{ kind: 'answer', yes }] })
    await wait(500)
  }
  assert.equal(portal.changes.length, 1)
  await j.hands(l, { do: 'give' })
  await j.open('/odd/popup')
  await j.take(l)
  await j.click(l, 'button')
  assert.ok(await until(async () => (await j.look(l)).address === at('/tender/T-102')), 'the new window is the one shown')
  await j.hands(l, { do: 'give' })
  assert.equal((await j.say('look')).result.address, at('/odd/popup'))
  assert.equal((await kit.program.browsers.find(j.who))!.ctx.pages().filter((p) => p.url().includes('/tender/')).length, 0)
})

test('a real press by the person in the coworker’s tab gives them the page at once, until they say they are done', { timeout: 120_000 }, async () => {
  const j = job()
  const p = await j.open('/tenders')
  assert.equal((await j.say('search', { page: p.page, values: { 'Search words': 'road' }, n: Number(/\[(\d+) button\] Search/.exec(p.text)![1]), name: 'Search' })).status, 'done', 'the coworker’s own presses are not taken for the person’s')
  // Playwright's mouse stands in for the person's hand: Chromium cannot tell the difference.
  await (await j.window()).mouse.click(600, 600)
  await wait(300)
  assert.equal((await j.say('look')).result.why, 'person-is-using-it')
  assert.equal((await j.say('open', { address: at('/') })).result.why, 'person-is-using-it')
  const back = await j.say('look', { done: 'answer-1' })
  assert.equal(back.status, 'done', JSON.stringify(back))
  await (await j.window()).keyboard.press('a')
  await wait(300)
  assert.equal((await j.say('look', { done: 'answer-1' })).result.why, 'person-is-using-it', 'one "done" is good for one time')
  assert.equal((await j.say('look', { done: 'answer-2' })).status, 'done')
})
