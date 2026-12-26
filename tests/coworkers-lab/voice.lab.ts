// Voice (F22): real spoken sound through the real speech program and Forge's own caller. Needs Windows voices, ffmpeg and
// faster-whisper. The voices are the PC's own Indian English ones, not people: this proves the way it works, not every accent.
import './plain-ok'
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'

import { hear, hearPart } from '../../lib/coworkers/speech'
import { Turns } from '../../lib/coworkers/voice-turns'

const ROOT = path.resolve(process.env.COWORKERS_LAB_TMP ?? path.join(process.cwd(), 'node_modules', '.cache'))
const KEY = randomBytes(24).toString('hex')
const PORT = 11689
const place = { url: `http://127.0.0.1:${PORT}`, key: KEY }
/** Sentence, then the words that must be right for the job to be right. Numbers may come back as figures or words. */
const SAID: Array<[string, string[]]> = [
  ['Please find the setback rules for a residential plot in Hyderabad.', ['setback', 'residential', 'plot', 'hyderabad']],
  ['Send the revised floor plan to the client by Friday evening.', ['revised', 'floor plan', 'client', 'friday']],
  ['Open the proposal for the school project and make it shorter.', ['proposal', 'school', 'shorter']],
  ['Compare the two quotations and tell me which one is cheaper.', ['compare', 'quotations|quotation', 'cheaper']],
  ['Remind me every Monday at ten to check the pending drawings.', ['remind', 'monday', 'ten|10', 'pending', 'drawings']],
  ['Make an Excel sheet of all the doors and windows.', ['excel', 'doors', 'windows']],
  ['Fill in the building permit form but do not submit it.', ['fill', 'building permit', 'form', 'not|don t', 'submit']],
  ['What does this error on my screen mean?', ['error', 'screen', 'mean']],
  ['Draft a polite email about the late payment of the second invoice.', ['draft', 'polite', 'email|e mail', 'payment', 'second', 'invoice']],
  ['Find three suppliers of toughened glass near Pune.', ['three|3', 'suppliers', 'toughened', 'glass', 'pune']],
  ['Do not delete anything from the site photos folder.', ['not|don t', 'delete', 'site photos', 'folder']],
  ['How much floor area is allowed on a four hundred square metre plot?', ['floor area', 'allowed', 'four hundred|400', 'square met|sq']],
  ['Summarise the meeting notes and list who has to do what.', ['summarise|summarize', 'meeting notes', 'list']],
  ['Book a site visit with the contractor on the fifteenth of January.', ['site visit', 'contractor', 'fifteenth|15', 'january']],
  ['Check whether the fire staircase width follows the code.', ['fire', 'staircase|stair case', 'width', 'code']],
  ['Turn this Word document into a PDF with page numbers.', ['word', 'document', 'pdf', 'page numbers']],
  ['Which tasks are late on the hospital project?', ['tasks', 'late', 'hospital', 'project']],
  ['Save this as a skill so that you can repeat it next month.', ['save', 'skill', 'repeat', 'next month']],
  ['Move the presentation to Wednesday and tell the whole team.', ['presentation', 'wednesday', 'team']],
  ['Look for new government tenders for school buildings in Telangana.', ['government', 'tenders|tender', 'school', 'telangana']],
]
/** Names nobody has: they are only here to be heard. They are spoken after the sentences above. */
const NAMES = ['Kothari', 'Bhattacharya', 'Deshmukh', 'Srinivasan', 'Venkatesh', 'Gokhale', 'Mehrotra', 'Vaishnavi', 'Mukherjee', 'Rathore']
const CALLS = NAMES.map((n, i) => ['Please send the drawing to NAME today.', 'NAME asked for the revised estimate.', 'Book a site visit with NAME on Monday.'][i % 3]!.replace('NAME', n))
const VOICES = ['Heera', 'Ravi']
let dir: string
let server: ChildProcess

const ff = (...args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])
/** What a browser's recorder makes: Opus in WebM. */
const webm = (from: string, to: string, extra: string[] = []) => ff('-i', from, ...extra, '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', to)

before(async () => {
  mkdirSync(ROOT, { recursive: true })
  dir = mkdtempSync(path.join(ROOT, 'voice-'))
  writeFileSync(path.join(dir, 'say.json'), JSON.stringify([...SAID.map(([t]) => t), ...CALLS]))
  writeFileSync(path.join(dir, 'say.ps1'), `param($dir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.DataReader,Windows.Storage.Streams,ContentType=WindowsRuntime]
$m = [System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | select -First 1
function Wait-Op($op, $type) { $t = $m.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
$lines = Get-Content "$dir/say.json" -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($name in '${VOICES.join("','")}') {
  $s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $s.Voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ? { $_.DisplayName -like "*$name*" } | select -First 1
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $st = Wait-Op ($s.SynthesizeTextToStreamAsync($lines[$i])) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $in = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st)
    $out = [IO.File]::Create("$dir/$name-$i.wav"); $in.CopyTo($out); $out.Close()
  }
}
`)
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'say.ps1'), dir], { stdio: ['ignore', 'inherit', 'inherit'] })
  server = spawn('python', ['coworkers/speech/serve.py'], { env: { ...process.env, FORGE_SPEECH_KEY: KEY, FORGE_SPEECH_PORT: String(PORT), HF_HUB_OFFLINE: '1' }, stdio: ['ignore', 'ignore', 'inherit'] })
  for (let i = 0; ; i++) {
    if (await fetch(`${place.url}/ready`).then((r) => r.ok, () => false)) break
    assert.ok(i < 180 && server.exitCode === null, 'the speech program did not start')
    await new Promise((r) => setTimeout(r, 1000))
  }
})
after(() => { server?.kill(); if (dir?.startsWith(ROOT)) rmSync(dir, { recursive: true, force: true }) })

const plain = (t: string) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`
const say = async (file: string) => hear(place, readFileSync(file))

for (const [kind, extra] of [
  ['a quiet room', []],
  ['a noisy room', ['-filter_complex', 'anoisesrc=color=pink:amplitude=0.06:sample_rate=16000[n];[0:a]aresample=16000,loudnorm=I=-20[v];[v][n]amix=inputs=2:duration=first:normalize=0']],
] as Array<[string, string[]]>) {
  test(`at least 9 of 10 key words are right in ${kind}`, async (t) => {
    const missed: string[] = []
    let all = 0
    const times: number[] = []
    for (const v of VOICES) for (const [i, [, words]] of SAID.entries()) {
      const file = path.join(dir, `${v}-${i}-${extra.length}.webm`)
      webm(path.join(dir, `${v}-${i}.wav`), file, extra)
      const from = Date.now()
      const r = await say(file)
      times.push(Date.now() - from)
      const got = r.ok ? plain(r.text) : ''
      all += words.length
      for (const w of words) if (!w.split('|').some((x) => got.includes(` ${x}`))) missed.push(`${v} "${w}" in:${got}`)
    }
    times.sort((a, b) => a - b)
    t.diagnostic(`${kind}: ${all - missed.length} of ${all} key words; middle wait ${times[times.length >> 1]} ms, longest ${times.at(-1)} ms`)
    for (const m of missed) t.diagnostic(m)
    assert.ok(all >= 120 && (all - missed.length) / all >= 0.9, missed.join('\n'))
  })
}

/** How loud it is in every 20 ms, as the page's ear tells it. */
const levels = (file: string, filter: string): number[] => {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-filter_complex', filter, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], { maxBuffer: 64 * 1024 * 1024 })
  const wave = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length >> 2) * 4))
  return Array.from({ length: Math.floor(wave.length / 320) }, (_, i) => Math.sqrt(wave.subarray(i * 320, (i + 1) * 320).reduce((s, x) => s + x * x, 0) / 320))
}
for (const [room, fan, from] of [['a quiet room', 0.002, 0], ['a fan all the time', 0.12, 0], ['a fan that starts in the middle of the sentence', 0.12, 5]] as const) {
  test(`whose turn it is, with real sentences: one turn for each in ${room}`, (t) => {
    const wrong: string[] = []
    const waits: number[] = []
    for (const v of VOICES) for (const i of SAID.keys()) {
      // Four seconds of the room, the sentence, eight seconds of the room.
      const all = levels(path.join(dir, `${v}-${i}.wav`), `[0:a]aresample=16000,loudnorm=I=-22,aresample=16000,adelay=4000,apad=pad_dur=8[v];anoisesrc=color=pink:amplitude=${fan}:sample_rate=16000[n0];[n0]volume=enable='lt(t,${from})':volume=0.02[n];[v][n]amix=inputs=2:duration=first:normalize=0`)
      const quiet = levels(path.join(dir, `${v}-${i}.wav`), '[0:a]aresample=16000,loudnorm=I=-22,aresample=16000')
      const last = 4000 + 20 * quiet.reduce((at, x, n) => (x > 0.02 ? n : at), 0)
      const first = 4000 + 20 * quiet.findIndex((x) => x > 0.02)
      const turns = new Turns()
      const got = all.flatMap((level, n) => { const r = turns.frame(level, 20); return r ? [[r, n * 20] as const] : [] })
      const ended = got.find(([r]) => r === 'ended')
      // A room that is loud from the start may count as a voice until it is known. That is thrown away before anybody speaks.
      const talk = got[1]?.[0] === 'noise' && got[1][1] < first ? got.slice(2) : got
      if (talk.map(([r]) => r).join() !== 'began,ended' || talk[0]![1] > first + 500 || ended![1] < last - 200) wrong.push(`${v} "${SAID[i]![0]}": ${JSON.stringify(got)}, first word at ${first}, last at ${last}`)
      if (ended) waits.push(ended[1] - last)
    }
    waits.sort((a, b) => a - b)
    t.diagnostic(`${room}: ${SAID.length * VOICES.length - wrong.length} of ${SAID.length * VOICES.length} are one whole turn; it is over ${waits[waits.length >> 1]} ms after the last word, at most ${waits.at(-1)}`)
    for (const w of wrong) t.diagnostic(w)
    assert.ok(wrong.length <= 2, wrong.join('\n'))
  })
}

// Written on 23 December 2026 and not run yet: it needs the speech model on a PC with these voices.
test('names: with the list at least 9 of 10 are right, and no other word is another one because of it', async (t) => {
  const wrong: string[] = []
  for (const v of VOICES) for (const [i, name] of NAMES.entries()) {
    const file = path.join(dir, `${v}-name-${i}.webm`)
    webm(path.join(dir, `${v}-${SAID.length + i}.wav`), file)
    const r = await hear(place, readFileSync(file), undefined, NAMES)
    const got = r.ok ? plain(r.text) : ''
    if (!got.includes(` ${name.toLowerCase()}`)) wrong.push(`${v} "${name}" in:${got}`)
    for (const o of NAMES) assert.ok(o === name || !got.includes(` ${o.toLowerCase()}`), `another name: ${got}`)
  }
  for (const m of wrong) t.diagnostic(m)
  assert.ok(1 - wrong.length / (NAMES.length * VOICES.length) >= 0.9, wrong.join('\n'))
  const other: string[] = []
  for (const v of VOICES) for (const i of SAID.keys()) {
    const file = path.join(dir, `${v}-plain-${i}.webm`)
    webm(path.join(dir, `${v}-${i}.wav`), file)
    const [without, withNames] = [await say(file), await hear(place, readFileSync(file), undefined, NAMES)]
    const heard = withNames.ok ? plain(withNames.text) : ''
    for (const n of NAMES) if (heard.includes(` ${n.toLowerCase()}`)) other.push(`${n} in:${heard} (without: ${without.ok ? without.text : without.why})`)
  }
  assert.deepEqual(other, [])
})

test('a long recording: part by part to its end, every sentence once', async (t) => {
  const list = path.join(dir, 'all.txt')
  writeFileSync(list, SAID.map((_, i) => `file '${VOICES[0]}-${i}.wav'`).join('\n'))
  const long = path.join(dir, 'meeting.webm')
  ff('-f', 'concat', '-safe', '0', '-i', list, '-af', 'apad=pad_dur=60', '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', long)
  const sound = readFileSync(long)
  let text = ''
  let parts = 0
  for (let from = 0; ; parts++) {
    assert.ok(parts < 10)
    const p = await hearPart(place, sound, from)
    assert.ok(p.ok, JSON.stringify(p))
    if (!p.ok) return
    text += ` ${p.lines.map((l) => l.text).join(' ')}`
    if (p.to >= p.of - 0.5) break
    from = p.to
  }
  const all = SAID.flatMap(([, words]) => words)
  assert.ok(parts >= 1 && all.filter((w) => w.split('|').some((x) => plain(text).includes(` ${x}`))).length / all.length >= 0.9, text)
  t.diagnostic(`a long recording in ${parts + 1} parts:${plain(text)}`)
  // One word can be misheard, a whole sentence cannot be missing; and one at the edge of two parts stands there once.
  const times = (w: string): number => Math.max(...w.split('|').map((x) => plain(text).split(` ${x}`).length - 1))
  const said = (w: string): number => all.filter((o) => o === w).length
  for (const [sentence, words] of SAID) {
    assert.ok(words.some((w) => times(w) > 0), `missing: ${sentence}`)
    assert.ok(words.some((w) => times(w) <= said(w)), `twice: ${sentence}`)
  }
})

test('silence and plain noise give no made-up words', async () => {
  for (const [i, src] of ['anullsrc=r=16000:cl=mono', 'anoisesrc=color=pink:amplitude=0.05:sample_rate=16000', 'anoisesrc=color=brown:amplitude=0.3:sample_rate=16000'].entries()) {
    const file = path.join(dir, `none-${i}.webm`)
    ff('-f', 'lavfi', '-t', '6', '-i', src, '-c:a', 'libopus', file)
    assert.deepEqual(await say(file), { ok: false, why: 'no-words' }, src)
  }
})

test('broken sound, a very long one, a wrong key and too many at once are refused, and it keeps working', async () => {
  assert.deepEqual(await hear(place, Buffer.from('this is not sound')), { ok: false, why: 'speech-not-working' })
  const long = path.join(dir, 'long.webm')
  ff('-f', 'lavfi', '-t', '7200', '-i', 'anullsrc=r=16000:cl=mono', '-c:a', 'libopus', '-b:a', '6k', long)
  const from = Date.now()
  assert.deepEqual(await say(long), { ok: false, why: 'speech-not-working' })
  assert.ok(Date.now() - from < 15_000, 'a two-hour file is dropped early')
  assert.deepEqual(await hear({ ...place, key: 'x'.repeat(48) }, Buffer.from('x')), { ok: false, why: 'speech-not-working' })
  assert.equal((await fetch(`${place.url}/hear`, { method: 'POST', body: 'x' })).status, 401)
  const clip = path.join(dir, 'one.webm')
  webm(path.join(dir, `${VOICES[0]}-0.wav`), clip)
  const one = readFileSync(clip)
  const many = await Promise.all(Array.from({ length: 9 }, () => hear(place, one)))
  const good = many.filter((r) => r.ok).length
  assert.ok(good >= 4 && good <= 8 && many.every((r) => r.ok || r.why === 'speech-busy'), JSON.stringify(many))
  assert.ok((await hear(place, one)).ok)
})
