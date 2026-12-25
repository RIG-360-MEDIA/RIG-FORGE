// Breaks one part of the browser add-on at a time (only in the test's own copy) and checks that a test notices.
//   node scripts/coworkers/guard-breaks.mjs [words in the name]
import { spawn } from 'node:child_process'

const G = 'guard.js'
const Q = 'requests.js'
const R = 'rules.js'
const OWN = 'tests/coworkers-lab/own-yes.lab.ts'
const LAB = 'tests/coworkers-lab/guard.lab.ts'
/** [name, test file, add-on file, from, to] */
const BREAKS = [
  ['never: rules missing', OWN, R, '    ...neverRules(tabId),\n', ''],
  ['never: attempt not shown', OWN, R, "never('neverShown', { requestDomains, regexFilter: '^https?://.*',", "never('neverShown', { requestDomains, regexFilter: '^nothing',"],
  ['never: small requests get through', OWN, R, "never('never', { requestDomains, resourceTypes: ALL_TYPES }),", "never('never', { requestDomains, resourceTypes: ['font'] }),"],
  ['never: permission pages', OWN, R, "never('neverPath', { regexFilter: PERMISSION_PATH,", "never('neverPath', { regexFilter: '^nothing',"],
  ['never: an approved action may go there', OWN, R, 'const NEVER_PRIORITY = { block: 30, redirect: 35 }', 'const NEVER_PRIORITY = { block: 11, redirect: 16 }'],
  ['never: forbidden tab can be shared', OWN, G, "  if (isNever(url)) throw new Error('this page cannot be used')\n", ''],
  ['changes not stopped', LAB, R, "    rule(tabId, 'changes', { tabIds: [tabId], resourceTypes: ALL_TYPES, requestMethods: CHANGING_METHODS }),\n    rule(tabId, 'changesShown', { tabIds: [tabId], regexFilter: '^https?://.*', resourceTypes: SHOWN_TYPES, requestMethods: CHANGING_METHODS }, TO_DEAD_END),\n", ''],
  ['typing does not seal', LAB, G, "  await rules({ removeRuleIds: ids.seal(tabId), addRules: sealRules(tabId, t.hosts) })\n  t.state = 'sealed'", "  t.state = 'sealed'"],
  ['other tabs and helpers not sealed', LAB, R, "    rule(tabId, 'siteEverything', { initiatorDomains: hosts, resourceTypes: ALL_TYPES }),\n", ''],
  ['sites of frames forgotten', LAB, G, "  for (const frame of (await chrome.webNavigation.getAllFrames({ tabId })) ?? []) addHost(hosts, frame.url)\n", ''],
  ['video calls left on', LAB, G, "source: NO_CALLS,", "source: '',"],
  ['rules end when the tab closes', LAB, G, "  if (t.state === 'free' || t.state === 'hands') void clear(tabId)\n  else ", '  void clear(tabId)\n  if (false) '],
  ['content not compared after a yes', LAB, G, 'if (changed.length > 0) {', 'if (false) {'],
  ['page not read again after a yes', LAB, G, "if (approved.form !== null && JSON.stringify(await readForm(tabId)) !== JSON.stringify(approved.form))", 'if (false)'],
  ['one yes, many requests', LAB, G, "if (r && !r.used && !a.turned", 'if (r && !a.turned'],
  ['covered button pressed', LAB, G, "  if (b.covered) throw new Error('something is covering it')\n", ''],
  ['lost guard does not lock', LAB, G, "void lock(source.tabId, `debugger-${reason}`)", 'void 0'],
  ['restart does not lock', LAB, G, "    await lock(g.tabId, 'add-on-restarted')\n", ''],
  ['repeated fields: only the last is compared', LAB, Q, "return [...new URLSearchParams(body)]", "return [...Object.entries(Object.fromEntries(new URLSearchParams(body)))]"],
  ['content that cannot be read passes', LAB, Q, "if (!a || !b || a.length !== b.length) return ['(content)']", "if (!a || !b) return []\n  if (a.length !== b.length) return ['(content)']"],
  ['quiet frame starts its own helper', LAB, G, "if (p.resourceType === 'Document') await noteHost(tabId, a.url)", ''],
  ['early connections left on', LAB, G, '  await earlyConnections(false)\n', ''],
]
const only = process.argv.slice(2).join(' ')

/** Stops at the first failed test: one is enough to know the break was noticed. */
function run(test, spoil) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=tap', test], { env: { ...process.env, COWORKERS_LAB_BREAK: JSON.stringify(spoil) } })
    let out = ''
    const timer = setTimeout(() => p.kill(), 1_200_000)
    const add = (d) => {
      out += d
      // The browser closes itself when its test process ends.
      if (/^not ok \d+ - .*\n[\s\S]*?\n  \.\.\./m.test(out)) p.kill()
    }
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    p.on('close', () => { clearTimeout(timer); resolve(out) })
  })
}

let missed = 0
for (const [name, test, file, from, to] of BREAKS.filter((b) => b[0].includes(only))) {
  const out = await run(test, [file, from, to])
  const first = /^not ok \d+ - (.*)$/m.exec(out)?.[1]
  // A break that stops the add-on from starting, or fails the unguarded test, proves nothing about the tests.
  const bad = /nothing to break|hookFailed/.test(out) || /^(without the guard|unguarded)/.test(first ?? '') || !first && !/^# fail 0$/m.test(out)
  if (bad || !first) missed += 1
  console.log(`${bad ? 'BAD BREAK' : first ? 'caught' : 'MISSED'}  ${name}${first ? `  (${first.slice(0, 100)})` : ''}`)
}
console.log(`${missed} not caught`)
process.exit(missed ? 1 : 0)
