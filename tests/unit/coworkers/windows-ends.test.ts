// Long work on the PC ends when its link ends. The helper is compiled and run only on Windows (tests/coworkers-lab/windows);
// what can be said from its text is checked here on every run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (f: string): string => readFileSync(`coworkers/windows/${f}`, 'utf8').replace(/\r\n/g, '\n')
const helper = read('Helper.cs')
const work = read('Work.cs')
/** One method, from its first line to the brace that closes it. */
const method = (text: string, head: string): string => {
  const from = text.indexOf(`  ${head}`)
  assert.ok(from >= 0, head)
  return text.slice(from, text.indexOf('\n  }\n', from))
}
const inOrder = (text: string, ...parts: string[]): void => {
  let at = -1
  for (const p of parts) { const n = text.indexOf(p, at + 1); assert.ok(n > at, `missing, or in another order: ${p}`); at = n }
}

test('forgetting the link ends all long work, before anything that could fail, and keeps how far it was', () => {
  inOrder(method(helper, 'public void Forget(string why) {'), 's.link = null;', 'left = why + work.StopAll();', '.Delete();', 'finally { Save(); }')
  const all = method(work, 'public string StopAll() {')
  inOrder(all, 'lock (gate)', 'var all = All();', 'foreach (var f in all) f.stop = true;', 'So far: " + x.done + " of " + x.of')
})

test('work in its first seconds counts too, also for the Stop of one job', () => {
  assert.match(work, /HowFar\[\] All\(\) \{ return live\.Values\.Concat\(new\[\] \{ first \}\)/)
  assert.match(work, /public void Stop\(string job\) \{ lock \(gate\) foreach \(var f in All\(\)\) if \(f\.job == job\) f\.stop = true; \}/)
  const perform = method(helper, 'object Perform(')
  inOrder(perform, 'new HowFar { job = job }', 'if (s.link != l) throw new Refused("stopped-by-person");', 'PcFiles.Carry(', 'if (slow) work.first = far;', 't.Start();', 'work.Begin(', 'work.first = null;', 'work.first = null;')
})

test('a refused question ends it: the link is forgotten after a second no, and without an answer the work stops as well', () => {
  const run = method(helper, 'public void Run() {')
  inOrder(run, 'if (e is Refused401) {', 'var known = Known(l);', 'if (known == false) { Forget("This PC was removed in Forge."); onStatus("Removed in Forge"); return; }', 'if (known == null) work.StopAll();')
  assert.match(helper, /catch \(Refused401\) \{ return false; \} catch \{ return null; \}/)
})

test('the window: Disconnect goes the same way, and what is left to say is shown where the PC is connected anew', () => {
  assert.match(helper, /Press_\("Disconnect", \(\) => \{ link\.Forget\("This PC is no longer connected\."\); Fill\(\); \}\);/)
  assert.match(method(helper, 'void Join() {'), /if \(link\.left != ""\) Say\(link\.left\);/)
  // Between two files the stop is asked for, so the file in hand is always finished.
  inOrder(read('Files.cs'), 'far.At(i, all.Length);', 'if (far.stop) { no(i + 1, "stopped-by-person"); continue; }', 'one(all[i])')
})
