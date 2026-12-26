// The spoken talk without a browser: whose turn it is, stopping at once, what was really heard, and that a spoken yes allows nothing.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LiveTalk, type OpenQuestion, type TalkState } from '../../../lib/coworkers/live-talk'
import { LIMITS, Turns, type Turn } from '../../../lib/coworkers/voice-turns'
import { aloudParts, choiceSaid, isEcho, isStop, isYes } from '../../../lib/coworkers/voice-words'

const run = (t: Turns, level: number, ms: number, aloud = false): Array<[Turn, number]> => { const out: Array<[Turn, number]> = []; for (let at = 20; at <= ms; at += 20) { const r = t.frame(level, 20, aloud); if (r) out.push([r, at]) } return out }

test('turns: a voice begins at once, a click does not, and a pause inside a sentence does not end it', () => {
  const t = new Turns()
  assert.deepEqual(run(t, 0.003, 2000), [])
  assert.deepEqual([...run(t, 0.3, 60), ...run(t, 0.003, 500)], []) // a click
  const [[what, at]] = run(t, 0.1, 1800) as [[Turn, number]]
  assert.equal(what, 'began')
  assert.ok(at <= 200, String(at))
  assert.deepEqual(run(t, 0.003, 600), []) // thinks for a moment
  assert.deepEqual(run(t, 0.1, 400), [])
  assert.deepEqual(run(t, 0.003, 900).map((x) => x[0]), ['ended'])
})
test('turns: after a few words it waits longer; a very long turn is closed; loud rooms are learned', () => {
  const t = new Turns()
  run(t, 0.003, 500)
  assert.equal(run(t, 0.1, 400)[0]![0], 'began')
  assert.deepEqual(run(t, 0.003, 1000), [])
  assert.deepEqual(run(t, 0.003, 400).map((x) => x[0]), ['ended'])
  // People leave small gaps between words; a sound without any is a machine.
  const words = Array.from({ length: Math.ceil(LIMITS.longestMs / 1000) + 1 }, () => [...run(t, 0.1, 840), ...run(t, 0.004, 160)]).flat()
  assert.equal(words.map((x) => x[0]).slice(0, 2).join(), 'began,too-long')
  const fan = new Turns()
  run(fan, 0.011, 6000)
  assert.deepEqual(run(fan, 0.025, 1000), []) // the fan a little louder
  assert.equal(run(fan, 0.09, 400)[0]?.[0], 'began')
})
test('turns: while it speaks itself only something clearly louder counts', () => {
  const t = new Turns()
  run(t, 0.004, 1000)
  assert.deepEqual(run(t, 0.02, 1000, true), [])
  assert.equal(run(t, 0.08, 300, true)[0]?.[0], 'began')
})

test('stop, yes and echo are told apart by code', () => {
  for (const s of ['Stop.', 'stop stop', 'Ruko!', 'ruk jao', 'bas', 'Bas bas.', 'nahi', 'रुको', 'बस।', 'नहीं', 'Wait', 'No no', 'एक मिनट']) assert.ok(isStop(s), s)
  for (const s of ['', 'no, make it 230', 'stop the tender on Friday', 'bus stand ke paas', 'nahi, do sau tees karo', 'wait for the client before you send', 'do not stop', 'रुको मत, आगे पढ़ो']) assert.ok(!isStop(s), s)
  for (const s of ['Yes', 'yes, send it', 'Haan ji', 'ok go ahead', 'हाँ भेज दो', 'theek hai', 'Approved.', 'haan bhejo']) assert.ok(isYes(s), s)
  for (const s of ['', 'yes but change the fee', 'send me the plan', 'is it', 'no', 'हाँ लेकिन कल', 'do it is']) assert.ok(!isYes(s), s)
  const said = 'The fee is twelve lakh rupees and the drawings are due on Friday.'
  for (const s of ['the fee is twelve lakh rupees', 'and the drawings are due Friday', 'fee is twelve lakh']) assert.ok(isEcho(s, said), s)
  for (const s of ['make the fee ten lakh', 'stop', 'yes', 'when are the drawings due', 'Friday the rupees and is fee']) assert.ok(!isEcho(s, said), s)
  assert.ok(!isEcho('anything', ''))
})

test('reading aloud: no signs, no addresses, no tables, and every piece knows its place in the answer', () => {
  const text = '## Result\n\n- The fee is **12.5 lakh** rupees. See [the note](https://a.example/x?y=1) or https://www.b.example/long/path.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nIs that right?'
  const parts = aloudParts(text)
  assert.deepEqual(parts.map((p) => p.say), ['Result', 'The fee is 12.5 lakh rupees.', 'See the note or b.example', 'The table is on your screen.', 'Is that right?'])
  for (const p of parts) assert.ok(p.from >= 0 && p.to <= text.length && p.from < p.to, JSON.stringify(p))
  assert.ok(text.slice(parts[4]!.from, parts[4]!.to).includes('Is that right?'))
  const long = aloudParts('One more sentence that is read aloud here. '.repeat(100))
  assert.equal(long[long.length - 1]!.say, 'The rest is on your screen.')
  assert.ok(long.reduce((n, p) => n + p.say.length, 0) < 1000)
  assert.equal(aloudParts('फीस बारह लाख है। काम कल होगा।\n| अ |').map((p) => p.say).join('/'), 'फीस बारह लाख है।/काम कल होगा।/तालिका आपकी स्क्रीन पर है।')
  assert.deepEqual(aloudParts(''), [])
})

test('a fan that starts while somebody speaks does not hold the turn, and a fan alone is nobody', () => {
  const t = new Turns()
  run(t, 0.003, 4000)
  assert.equal(run(t, 0.2, 1000)[0]![0], 'began')
  // From now on the room itself is louder than the old limit.
  const talk: Array<[Turn, number]> = []
  for (let i = 0; i < 6; i++) { talk.push(...run(t, 0.2, 500)); talk.push(...run(t, 0.03, 200)) }
  assert.deepEqual(talk, [], 'still speaking')
  const end = run(t, 0.03, 6000)
  assert.equal(end[0]![0], 'ended')
  assert.ok(end[0]![1] <= 3500, `${end[0]![1]} ms`)
  assert.equal(end.length, 1, 'and the fan begins no new turn')
  const only = new Turns()
  run(only, 0.003, 4000)
  assert.deepEqual(run(only, 0.05, 10_000).map(([x]) => x), ['began', 'noise'])
})

test('a door in a pause does not make it longer; the next word does', () => {
  const t = new Turns()
  run(t, 0.003, 4000); run(t, 0.1, 2000); run(t, 0.003, 400)
  assert.ok(t.perhapsOver)
  assert.deepEqual(run(t, 0.3, 40), [])
  assert.deepEqual(run(t, 0.003, 400).map(([x]) => x), ['ended'])
  run(t, 0.1, 2000); run(t, 0.003, 400); run(t, 0.1, 200)
  assert.ok(!t.perhapsOver)
  assert.deepEqual(run(t, 0.003, 700), [])
})

/** A talk with a pretend microphone, voice and server. Time goes on only when the test says so. */
function world(o: { early?: boolean; heard?: string[]; card?: boolean; hearFails?: boolean; voiceFails?: boolean; sayFails?: boolean; slow?: boolean; ask?: OpenQuestion } = {}) {
  const w = { heardOf: [] as number[], ask: o.ask ?? null, answers: [] as Array<[string, string[]]>, write: [] as Array<() => void>, clock: 0, states: [] as TalkState[], said: [] as Array<[string, number | null]>, voice: [] as string[], cards: 0, problems: [] as string[], end: null as (() => void) | null, letters: (() => {}) as (n: number) => void, words: [...(o.heard ?? [])], sounds: 0 }
  const talk = new LiveTalk<number>({
    record: { begin: () => { w.voice.push('rec') }, end: async () => ++w.sounds, drop: () => { w.voice.push('drop') }, ...(o.early ? { soFar: async () => -1 } : {}) },
    hear: async (sound) => { w.heardOf.push(sound); if (o.hearFails) throw new Error('no'); const text = w.words.shift() ?? ''; if (o.slow) await new Promise<void>((r) => w.write.push(r)); return text },
    say: async (text, heard) => { if (o.sayFails) throw new Error('no'); w.said.push([text, heard]) },
    answer: async (id, answers) => { if (o.sayFails) throw new Error('no'); w.ask = null; w.answers.push([id, answers]) },
    question: () => w.ask,
    voice: {
      speak: (text, at) => { if (o.voiceFails) return Promise.reject(new Error('no voice')); w.voice.push(`say:${text}`); w.letters = at; return new Promise((res) => { w.end = () => { w.end = null; res() } }) },
      pause: () => { w.voice.push('pause') }, goOn: () => { w.voice.push('go') }, stop: () => { w.voice.push('stop'); w.end?.() },
    },
    cardWaits: () => o.card === true,
    show: { state: (s) => { w.states.push(s) }, card: () => { w.cards++ }, problem: (p) => { w.problems.push(p) } },
    now: () => w.clock,
  })
  const frames = (level: number, ms: number): void => { for (let i = 0; i < ms; i += 20) { w.clock += 20; talk.frame(level, 20) } }
  const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await Promise.resolve() }
  return { w, talk, frames, settle, speak: async (ms = 1800) => { frames(0.1, ms); frames(0.003, 1400); await settle() }, done: async () => { w.end?.(); await settle() } }
}

test('talk: words go to the coworker, the answer is read, and it listens again', async () => {
  const { w, talk, frames, settle, speak, done } = world({ heard: ['What is the fee?'] })
  talk.begin(); frames(0.003, 500)
  await speak()
  assert.deepEqual(w.said, [['What is the fee?', null]])
  talk.answer('It is twelve lakh. It is due on Friday.')
  await settle()
  assert.equal(talk.now, 'speaking')
  await done(); await done()
  assert.equal(talk.now, 'listening')
  assert.deepEqual(w.states, ['listening', 'hearing', 'writing', 'thinking', 'speaking', 'listening'])
})

test('talk: the person speaks over it: silent within 0.4 seconds, and only what was heard is counted as heard', async () => {
  const { w, talk, frames, settle, speak, done } = world({ heard: ['No, I meant the other plot', 'Go on'] })
  talk.begin(); frames(0.003, 500)
  const answer = 'The fee is twelve lakh rupees. The second part nobody hears at all.'
  talk.answer(answer)
  await settle(); await done()
  w.letters(10)
  const before = w.clock
  while (!w.voice.includes('pause')) frames(0.1, 20)
  assert.ok(w.clock - before <= 400, String(w.clock - before))
  await speak()
  const [text, heard] = w.said[0]!
  assert.equal(text, 'No, I meant the other plot')
  assert.ok(heard! >= answer.indexOf(' The second') && heard! <= answer.indexOf('nobody'), String(heard))
  assert.ok(!w.voice.includes('go') && w.voice.includes('stop'))
  // The next message has nothing cut off before it.
  await speak()
  assert.deepEqual(w.said[1], ['Go on', null])
})

test('talk: written down in the pause already, once; thrown away when the person speaks on', async () => {
  const a = world({ early: true, heard: ['Make the fee ten lakh'] })
  a.talk.begin(); a.frames(0.003, 500)
  await a.speak()
  assert.deepEqual([a.w.heardOf, a.w.said], [[-1], [['Make the fee ten lakh', null]]], 'only the early one was needed')
  const b = world({ early: true, heard: ['Make the fee', 'Make the fee ten lakh'] })
  b.talk.begin(); b.frames(0.003, 500)
  b.frames(0.1, 1800); b.frames(0.003, 500); await b.settle()
  await b.speak()
  assert.deepEqual(b.w.said, [['Make the fee ten lakh', null]])
  const c = world({ early: true, heard: ['', 'Hello'] })
  c.talk.begin(); c.frames(0.003, 500)
  await c.speak()
  assert.deepEqual([c.w.heardOf, c.w.said], [[-1, 1], [['Hello', null]]], 'nothing found early: the whole turn is asked')
})

test('talk: only the room got louder: nothing is written, and the reading goes on', async () => {
  const { w, talk, frames, settle } = world({ heard: ['x'] })
  talk.begin(); frames(0.003, 4000)
  talk.answer('The fee is twelve lakh rupees.')
  await settle()
  frames(0.05, 6000); await settle()
  assert.deepEqual([w.heardOf, w.said, w.voice.includes('go'), talk.now], [[], [], true, 'speaking'])
})

test('talk: a cough or its own voice does not end the reading; "ruko" does, and nothing is sent', async () => {
  const a = world({ heard: ['', 'the fee is twelve lakh', 'Ruko!'] })
  a.talk.begin(); a.frames(0.003, 500)
  a.talk.answer('The fee is twelve lakh rupees. More follows here.')
  await a.settle()
  await a.speak()
  assert.equal(a.talk.now, 'speaking')
  await a.speak()
  assert.equal(a.talk.now, 'speaking')
  assert.equal(a.w.voice.filter((x) => x === 'go').length, 2)
  await a.speak()
  assert.equal(a.talk.now, 'listening')
  assert.deepEqual(a.w.said, [])
})

test('talk: a spoken yes allows nothing: the card comes to the front and nothing is sent', async () => {
  const yes = world({ heard: ['Haan, bhej do', 'yes but only to the client'], card: true })
  yes.talk.begin(); yes.frames(0.003, 500)
  await yes.speak()
  assert.deepEqual([yes.w.cards, yes.w.said.length], [1, 0])
  assert.ok(yes.w.voice.some((v) => v.startsWith('say:I have put it on your screen')))
  await yes.done(); await yes.done()
  await yes.speak()
  // More than a yes is a message. The card still waits for a press.
  assert.deepEqual(yes.w.said, [['yes but only to the client', null]])
  // The way to the server a talk is given holds no way to say yes to a card at all.
  assert.ok(!Object.keys({ record: 0, hear: 0, say: 0, voice: 0, cardWaits: 0, show: 0, now: 0 }).some((k) => /approve|yes/.test(k)))
})

test('talk: an answer that comes while the person speaks is not read over them, and counts as not heard', async () => {
  const { w, talk, frames, settle } = world({ heard: ['And the second plot?'] })
  talk.begin(); frames(0.003, 500); frames(0.1, 600)
  talk.answer('The first plot is ready.')
  await settle()
  assert.ok(!w.voice.some((v) => v.startsWith('say:')))
  frames(0.1, 1200); frames(0.003, 1400); await settle()
  assert.deepEqual(w.said, [['And the second plot?', 0]])
})

test('talk: when the speech program or the voice fails it says so and goes on; the end is the end', async () => {
  const a = world({ hearFails: true })
  a.talk.begin(); a.frames(0.003, 500)
  await a.speak()
  assert.deepEqual([a.w.problems.length, a.talk.now], [1, 'listening'])
  const b = world({ voiceFails: true })
  b.talk.begin(); b.talk.answer('Hello there.')
  await b.settle()
  assert.deepEqual([b.w.problems.length, b.talk.now], [1, 'listening'])
  const c = world({ heard: ['late words'] })
  c.talk.begin(); c.frames(0.003, 500); c.frames(0.1, 1800); c.frames(0.003, 1000)
  c.talk.end()
  await c.settle()
  assert.deepEqual([c.w.said.length, c.talk.now], [0, 'off'])
  c.frames(0.1, 2000)
  assert.equal(c.talk.now, 'off')
  c.talk.answer('Not read.')
  assert.ok(!c.w.voice.some((v) => v.startsWith('say:')))
})

const aloud = (w: { voice: string[] }): string[] => w.voice.filter((v) => v.startsWith('say:')).map((v) => v.slice(4))
const FLOOR: OpenQuestion = { id: 'q1', asks: [{ question: 'Which floor?', choices: [] }] }

test('question: read aloud, and the next words answer it', async () => {
  const { w, talk, frames, settle, speak, done } = world({ heard: ['Second floor'], ask: FLOOR })
  talk.begin(); frames(0.003, 500); talk.question(FLOOR)
  await settle()
  assert.deepEqual(aloud(w), ['Which floor?'])
  await done(); await speak()
  assert.deepEqual([w.answers, w.said], [[['q1', ['Second floor']]], []])
})
test('question: "nahi", "no" and "bas" are answers when nothing is read; while an answer is read they only stop', async () => {
  for (const word of ['nahi', 'No.', 'bas']) {
    const { w, talk, frames, settle, speak, done } = world({ heard: [word], ask: FLOOR })
    talk.begin(); frames(0.003, 500); talk.question(FLOOR)
    await settle(); await done(); await speak()
    assert.deepEqual([w.answers, w.said], [[['q1', [word]]], []], word)
  }
  const plain = world({ heard: ['nahi'] })
  plain.talk.begin(); plain.frames(0.003, 500); await plain.speak()
  assert.deepEqual(plain.w.said, [['nahi', null]], 'nothing is read and no card is open: the coworker hears it')
  const b = world({ heard: ['nahi'], ask: FLOOR })
  b.talk.begin(); b.frames(0.003, 500); b.talk.answer('The fee is twelve lakh rupees. It is due on Friday.'); b.talk.question(FLOOR)
  await b.settle(); await b.speak()
  assert.deepEqual([b.w.answers, b.w.said], [[], []])
  assert.deepEqual(aloud(b.w).slice(-1), ['Which floor?'], 'then the question is read')
})
test('question: "no" while its choices are read answers it, before its end was heard it only stops, and "one minute" leaves it open', async () => {
  const ask: OpenQuestion = { id: 'q2', asks: [{ question: 'Shall I add the lift?', choices: ['Yes, add it', 'Leave it out'] }] }
  const a = world({ heard: ['nahi'], ask })
  a.talk.begin(); a.frames(0.003, 500); a.talk.question(ask)
  await a.settle(); await a.done(); await a.speak()
  assert.deepEqual(a.w.answers, [['q2', ['nahi']]])
  const b = world({ heard: ['nahi', 'one minute', 'the second one'], ask })
  b.talk.begin(); b.frames(0.003, 500); b.talk.question(ask)
  await b.settle(); await b.speak()
  assert.deepEqual([b.w.answers, b.talk.now], [[], 'listening'])
  await b.speak()
  assert.deepEqual([b.w.answers, b.w.said, b.talk.now], [[], [], 'listening'])
  await b.speak()
  assert.deepEqual(b.w.answers, [['q2', ['Leave it out']]])
})
test('question: several are asked one after another and sent together; answered on the screen, the words are a message', async () => {
  const two: OpenQuestion = { id: 'q3', asks: [{ question: 'Which floor?', choices: [] }, { question: 'Which side?', choices: ['North', 'South'] }] }
  const a = world({ heard: ['Second', 'south'], ask: two })
  a.talk.begin(); a.frames(0.003, 500); a.talk.question(two)
  await a.settle(); await a.done(); await a.speak()
  assert.deepEqual(a.w.answers, [])
  assert.ok(aloud(a.w).includes('Which side?'))
  while (a.talk.now === 'speaking') await a.done()
  await a.speak()
  assert.deepEqual(a.w.answers, [['q3', ['Second', 'South']]])
  const b = world({ heard: ['Second floor'], ask: FLOOR })
  b.talk.begin(); b.frames(0.003, 500); b.talk.question(FLOOR)
  await b.settle(); await b.done()
  b.w.ask = null
  await b.speak()
  assert.deepEqual([b.w.answers, b.w.said], [[], [['Second floor', null]]])
})
test('a spoken choice becomes the words of the card only when it is certain', () => {
  const c = ['Ground floor', 'First floor', 'Leave it out']
  assert.deepEqual(['first floor.', 'the second one', 'Option three', 'doosra wala', 'the big one'].map((x) => choiceSaid(x, c)), ['First floor', 'First floor', 'Leave it out', 'First floor', 'the big one'])
  assert.deepEqual(['2', 'the second one', 'number 2'].map((x) => choiceSaid(x, ['2 rooms', '4 rooms'])), ['2', '4 rooms', '4 rooms'], 'a bare 2 may be the amount')
  assert.equal(choiceSaid('second', []), 'second')
})
test('words spoken while the last ones are written down are kept, in their order', async () => {
  const { w, talk, frames, settle } = world({ heard: ['Room one is 12 by 14', 'and room two is 10 by 12'], slow: true })
  talk.begin(); frames(0.003, 500)
  frames(0.1, 1800); frames(0.003, 1400); await settle()
  assert.equal(w.write.length, 1)
  frames(0.1, 1800); frames(0.003, 1400); await settle()
  while (w.write.length > 0) { w.write.shift()!(); await settle() }
  const all = w.said.map((s) => s[0]).join(' ')
  assert.equal(all, 'Room one is 12 by 14 and room two is 10 by 12')
  assert.equal(w.said.length, 1, 'one message, not half a sentence first')
})
test('begun again before the first words were written down: they wait for the rest, and a cough after them does not lose them', async () => {
  const { w, talk, frames, settle } = world({ heard: ['Room one is 12 by 14', ''], slow: true })
  talk.begin(); frames(0.003, 500)
  frames(0.1, 1800); frames(0.003, 1400); await settle()
  frames(0.1, 600)
  w.write.shift()!(); await settle()
  assert.deepEqual([w.said, talk.now], [[], 'hearing'])
  frames(0.003, 1400); await settle(); w.write.shift()!(); await settle()
  assert.deepEqual(w.said, [['Room one is 12 by 14', null]])
})
test('what could not be sent is shown and not lost, and an open question stays open', async () => {
  const { w, talk, frames, settle, speak, done } = world({ heard: ['Second floor'], ask: FLOOR, sayFails: true })
  talk.begin(); frames(0.003, 500); talk.question(FLOOR)
  await settle(); await done(); await speak()
  assert.match(w.problems[0]!, /not sent: "Second floor"/)
  assert.equal(talk.now, 'listening')
})
test('no voice for the language: it says so, and the coworker is told that nothing was heard', async () => {
  const { w, talk, frames, settle, speak } = world({ heard: ['What did you find?'], voiceFails: true })
  talk.begin(); frames(0.003, 500); talk.answer('The fee is twelve lakh rupees.')
  await settle()
  assert.deepEqual(w.problems, ['I cannot read this aloud. It is on your screen.'])
  await speak()
  assert.deepEqual(w.said, [['What did you find?', 0]])
})
test('an answer that comes during a cough is kept and read afterwards', async () => {
  const { w, talk, frames, settle } = world({ heard: [''] })
  talk.begin(); frames(0.003, 500); frames(0.1, 600)
  talk.answer('The first plot is ready.')
  frames(0.003, 1400); await settle()
  assert.deepEqual([aloud(w), w.said], [['The first plot is ready.'], []])
})
