// The firm's own Windows programs on the PC. The helper is compiled and run only on Windows (tests/coworkers-lab/windows);
// what can be said from its text is checked here on every run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (f: string): string => readFileSync(`coworkers/windows/${f}`, 'utf8')
const helper = read('Helper.cs')

test('a command is measured by the list signed into it, never by what was only told', () => {
  assert.match(helper, /c\.TryGetValue\("programs", out allowed\);\s+var rules = Rules\(Firm\.From\(allowed\)\);/)
  // Without a list of its own a command gets an empty one, not the one that was told.
  assert.match(helper, /if \(all == null \|\| list is string\) return new FirmProgram\[0\];/)
  assert.equal((helper.match(/new Guard\(/g) ?? []).length, 1)
  assert.match(helper, /new Guard\(rules\)\)?\.Carry/)
})

test('ticked here, allowed there, and signed by the one the admin named: all three, each time', () => {
  assert.match(helper, /s\.ticked\.Where\(x => list\.Any\(y => Firm\.Same\(x, y\)\) && Firm\.Wrong\(x\) == null\)/)
  assert.match(helper, /a\.id == b\.id && a\.path == b\.path && a\.signer == b\.signer && a\.drawn == b\.drawn/)
  assert.match(helper, /Never\.Is\(p\.path\) \|\| !Guard\.AdminOnly\(p\.path\)/)
  assert.match(helper, /by == null \? "no valid signature" : by != p\.signer/)
})

test('Windows checks the whole file before its name is read; the shortcut of the tests is not in the real one', () => {
  const signed = read('Signed.cs')
  assert.match(signed, /if \(Holds\(f\.FullName\)\) by = /)
  assert.match(signed, /WinVerifyTrust\(new IntPtr\(-1\), ref how, ref data\) == 0/)
  assert.equal(signed.replace(/#if LAB[^]*?#endif/g, '').includes('.signer'), false)
})
