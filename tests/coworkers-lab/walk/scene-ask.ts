// D: questions, things only the person can do, and the plan before the work. E: the team at work.
import assert from 'node:assert/strict'

import { attach } from './scene-start'
import { at, drawing } from './scene-work'
import type { Scene } from './walker'

const STEPS = { steps: [{ what: 'Measure the stairs', check: 'each flight has a width' }, { what: 'Compare them with the rule' }], needsYes: ['send the letter'] }

export const ASK: Scene = {
  id: 'D', title: 'Questions, help and the plan', who: 'asha', needs: 'QuestionCard.tsx',
  plays: () => [
    { key: 'Dogwood', answer: (a) => {
      if (a.did('person.ask') === 0) return { use: [['person.ask', { questions: [{ question: 'Which stairs do you mean?', choices: [{ choice: 'The front stairs', means: 'They are 1.2 m wide', best: true }, { choice: 'The back stairs' }] }], why: 'The rule is not the same for both.' }]] }
      if (a.did('person.ask') === 1) return { use: [['person.ask', { questions: [{ question: 'How many people use them?' }] }]] }
      if (a.did('person.ask') === 2) return { use: [['person.ask', { questions: [{ question: 'Old or new house?', choices: ['Old', 'New'] }, { question: 'Which floor?' }] }]] }
      if (a.did('person.help') === 0) return { use: [['person.help', { what: 'Sign in at the city page and leave it open.', where: 'city.example' }]] }
      if (a.did('person.help') === 1) return { use: [['person.help', { what: 'Type the code that came to your phone.' }]] }
      return `Heard: ${['The front stairs', 'about 40', 'New', 'the second', 'It is the new page', 'cannot do this now'].filter((w) => a.all.includes(w)).length} of 6.`
    } },
    { key: 'Damson', answer: (a) => {
      const n = a.did('plan.set')
      if (n === 0) return { use: [['plan.set', STEPS]] }
      if (n === 1 && /Leave out the letter/.test(a.all)) return { use: [['plan.set', { ...STEPS, needsYes: [] }]] }
      if (/Do step 1 of the plan again/.test(a.all) && a.did('plan.tick') === 2) return { use: [['plan.tick', { step: 1, state: 'done', note: 'measured twice' }]] }
      if (a.did('plan.tick') === 0) return { use: [['plan.tick', { step: 1, state: 'done', note: '1.2 m' }], ['plan.tick', { step: 2, state: 'done' }]] }
      return 'The stairs are wide enough.'
    } },
    { key: 'Dewberry', answer: (a) => (a.did('files.read') === 0 ? { use: [['files.read', { file: 'f2', from: 0 }]] } : a.did('person.ask') === 0 ? { use: [['person.ask', { questions: [{ question: 'Is this the right side?', show: 'f1', choices: [{ choice: 'Yes, this one', show: 'f2:1-2' }, 'No'] }] }]] } : 'Then I know the side.') },
    { key: 'Dahlia', answer: (a) => (a.did('person.ask') === 0 ? { use: [['person.ask', { questions: [{ question: 'Which gate?', choices: ['North', 'South'] }] }]] } : 'Then I know the gate.') },
  ],
  lines: [
    { n: 'D1', way: 'A card "Has a question"', act: 'Press one of the answers', must: 'The answer stands in the talk and the coworker goes on with it; it is never a yes', fresh: true, go: async (s) => {
      await s.begin('Check the stairs of Dogwood', 'Bylaws')
      const q = s.part('Has a question')
      await q.getByText('The rule is not the same for both.').waitFor()
      await q.getByText('Recommended').waitFor()
      assert.equal(await q.getByRole('button', { name: /^(?:Do it|Send it|Save it)$/ }).count(), 0)
      await s.button(/^The front stairs/, q).click()
      await s.talk.getByText('The front stairs').first().waitFor()
      await q.getByText('How many people use them?').waitFor()
    } },
    { n: 'D2', way: 'A card "Has a question"', act: 'Write an own answer and send it', must: 'Exactly these words reach the coworker', go: async (s) => {
      const q = s.part('Has a question')
      await q.getByLabel('Your own answer').fill('about 40')
      await s.button('Send this answer', q).click()
      await q.getByText('Old or new house?').waitFor()
    } },
    { n: 'D3', way: 'A card with several questions', act: 'Answer each, press "Answer"', must: 'All answers go together', go: async (s) => {
      const q = s.part('Has a question')
      await s.button('New', q).click()
      await q.getByLabel('Your own answer to question 2').fill('the second')
      await s.button('Answer', q).click()
      await s.part('Needs you').getByText('Sign in at the city page').waitFor()
    } },
    { n: 'D4', way: 'A card "Needs you"', act: 'Do it, add a word, press "I did it"', must: 'The coworker goes on and knows the word', go: async (s) => {
      const h = s.part('Needs you')
      await h.getByText('Where: city.example').waitFor()
      await h.getByLabel('Add a word (optional)').fill('It is the new page')
      await s.button('I did it', h).click()
      await h.getByText('Type the code that came to your phone.').waitFor()
    } },
    { n: 'D5', way: 'A card "Needs you"', act: 'Press "I can’t"', must: 'The coworker goes on without it; every answer of this talk has reached it', go: async (s) => { await s.button(/^I can.t$/, s.part('Needs you')).click(); await s.talk.getByText('Heard: 6 of 6.').waitFor() } },
    { n: 'D6', way: 'New job with "Plan first"', act: 'Send it and read the plan', must: 'The steps, how each is checked, what it will still ask; no work has begun', fresh: true, go: async (s) => {
      await s.open()
      await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Bylaws' }).click()
      await s.button('Show me the plan first').click()
      await s.box.fill('Look at the stairs of Damson')
      await s.button('Send message').click()
      const p = s.part('Wants you to see the plan')
      await p.getByText('Done when: each flight has a width').waitFor()
      await p.getByText('Will still ask you before: send the letter').waitFor()
    } },
    { n: 'D7', way: 'The plan card', act: 'Press "Change something", "Back", again, write it, press "Send the change"', must: 'A new plan comes that follows it', go: async (s) => {
      const p = s.part('Wants you to see the plan')
      await s.button('Change something', p).click()
      await s.button('Back', p).click()
      await s.button('Change something', p).click()
      await p.getByLabel('What should be different?').fill('Leave out the letter')
      await s.button('Send the change', p).click()
      await p.getByText('Will still ask you before').waitFor({ state: 'detached' })
      await s.button('Go ahead', p).waitFor()
    } },
    { n: 'D8', way: 'The plan card', act: 'Press "Go ahead"', must: 'The work begins, each finished step gets its tick', go: async (s) => {
      await s.button('Go ahead', s.part('Wants you to see the plan')).click()
      await s.talk.getByText('The stairs are wide enough.').waitFor()
      await s.talk.getByText('2 of 2 done').waitFor()
    } },
    { n: 'D9', way: 'The plan in the talk', act: 'Open it and press "Do this step again" at a step', must: 'The coworker is told exactly which step', fresh: true, go: async (s) => {
      await at(s, 'Damson')
      const again = s.button('Do step 1 again')
      if (!(await again.isVisible())) await s.talk.locator('summary').filter({ hasText: 'Plan' }).first().click()
      await again.click()
      await s.talk.getByText('Do step 1 of the plan again: Measure the stairs').waitFor()
      await s.until('it is done again', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerAction" WHERE "jobId" = $1 AND "tool" = 'plan' AND "action" = 'tick' AND "args"->>'note' = 'measured twice'`, (await s.job('Damson')).id)).length === 1)
    } },
    { n: 'D10', way: 'The list at the left, "Needs you"', act: 'Open it and answer there', must: 'Every waiting card of every job, and an answer works there too', fresh: true, go: async (s) => {
      await s.begin('Find the gate of Dahlia', 'Bylaws')
      await s.part('Has a question').waitFor()
      await s.button('New job').click()
      await s.page.getByRole('navigation', { name: 'Jobs' }).getByRole('button', { name: /^Needs you/ }).click()
      const list = s.part('What needs you')
      await s.button('North', list).click()
      await list.getByText('Nothing waits for you.').waitFor()
    } },
    { n: 'D11', way: 'A card in "Needs you"', act: 'Press the job it belongs to', must: 'That talk opens', fresh: true, go: async (s) => {
      await s.begin('Find the other gate of Dahlia', 'Bylaws')
      await s.part('Has a question').waitFor()
      await s.open(s.page, `?needs=${(await s.job('other gate')).id}`)
      await s.button('Find the other gate of Dahlia', s.part('What needs you')).click()
      await s.talk.getByText('Find the other gate of Dahlia').first().waitFor()
    } },
    { n: 'D13', needs: 'Preview.tsx', way: 'A question about a picture or a file', act: 'Press the small picture, close it, press the few lines of the file', must: 'What it asks about stands with it; the whole of it opens', fresh: true, go: async (s) => {
      await s.open()
      await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Bylaws' }).click()
      await attach(s, 'side.png', drawing())
      await s.page.getByText(/^Picture · /).waitFor()
      await attach(s, 'sides.txt', 'North side: brick.\nSouth side: glass.\n')
      await s.page.getByText('Text · 1 KB').waitFor()
      await s.box.fill('Find the right side of Dewberry')
      await s.button('Send message').click()
      const q = s.part('Has a question')
      for (const [name, seen] of [['side.png', null], ['sides.txt', 'South side: glass.']] as const) {
        if (seen) await q.getByText(seen).waitFor()
        await s.button(`Open ${name}`, q).click()
        const d = s.page.getByRole('dialog', { name })
        await d.waitFor()
        await s.button('Close', d).click()
        await d.waitFor({ state: 'detached' })
      }
      await s.button(/^Yes, this one/, q).click()
      await s.talk.getByText('Then I know the side.').waitFor()
    } },
    { n: 'D12', fresh: true, way: 'A long talk with a card further down', act: 'Press the pill at the bottom', must: 'The card comes into sight', go: async (s) => {
      await at(s, 'other gate')
      await s.page.setViewportSize({ width: 390, height: 420 })
      const pill = s.button('Has a question')
      await s.talk.getByText('Find the other gate of Dahlia').first().scrollIntoViewIfNeeded()
      await s.page.evaluate(`(() => { const b = document.querySelector('[id^="card-"]'); let p = b.parentElement; while (p && p.scrollHeight <= p.clientHeight + 4) p = p.parentElement; const pad = document.createElement('div'); pad.style.height = '900px'; b.parentElement.before(pad); p && (p.scrollTop = 0) })()`)
      await pill.click()
      await pill.waitFor({ state: 'detached' })
      await s.page.setViewportSize({ width: 1280, height: 900 })
    } },
  ],
}

export const TEAM: Scene = {
  id: 'E', title: 'The team at work', who: 'asha', needs: 'Team.tsx',
  plays: () => [
    { key: 'Elder Row', toHelper: 'Yes, only the open ones.', answer: async (a) => {
      if (a.who === 'w06') {
        if (a.did('team.question') === 0) return { use: [['team.question', { question: 'Only open tasks?', myGuess: 'all of them' }]] }
        if (a.did('tasks.list') === 0) return { use: [['tasks.list', { project: null, status: null, person: null }]] }
        await a.held('e-helper')
        return 'Late: Send drawings.'
      }
      return a.did('team.ask') === 0 ? { use: [['team.ask', { coworker: 'w06', task: 'Find what is late for Elder Row.', doneWhen: ['each late task is named'] }]] } : 'One thing is late: Send drawings.'
    } },
    { key: 'Elm Gate', answer: async (a) => {
      if (a.who === 'w06') { await a.held('e-never'); return 'Nothing.' }
      return a.did('team.ask') === 0 ? { use: [['team.ask', { coworker: 'w06', task: 'Look at the tasks of Elm Gate.' }]] } : 'I went on without Projects.'
    } },
  ],
  lines: [
    { n: 'E1', way: 'A job where Head asks a colleague', act: 'Look at the team', must: 'Who was asked, and what it does now', fresh: true, go: async (s) => { await s.begin('What is late at Elder Row?', 'Head'); await s.part('The team').getByRole('button', { name: /Projects/ }).waitFor({ timeout: 60_000 }) } },
    { n: 'E2', way: 'The team', act: 'Open one coworker', must: 'Its task, what it asked and what it was told, its steps', go: async (s) => {
      const t = s.part('The team')
      await s.button(/Projects/, t).click()
      await t.getByText('Only open tasks?').waitFor()
      await t.getByText('Yes, only the open ones.').waitFor({ timeout: 60_000 })
      await t.getByText('Looked at the tasks').waitFor({ timeout: 60_000 })
    } },
    { n: 'E3', way: 'The team, one coworker', act: 'Wait for it', must: 'What came back from it, and the answer of the one that leads', go: async (s) => {
      s.app.model.release('e-helper')
      await s.part('The team').getByText('Late: Send drawings.').waitFor({ timeout: 60_000 })
      await s.talk.getByText('One thing is late: Send drawings.').waitFor({ timeout: 60_000 })
      await s.part('The team').getByText('Finished').first().waitFor()
    } },
    { n: 'E4', way: 'The team, one coworker that works', act: 'Press "Stop Projects"', must: 'Only that one stops, the job goes on without it', fresh: true, go: async (s) => {
      await s.begin('Look at the tasks of Elm Gate', 'Head')
      const t = s.part('The team')
      await s.button(/^(?!Stop).*Projects/, t).click({ timeout: 60_000 })
      await s.button('Stop Projects', t).click()
      await s.talk.getByText('I went on without Projects.').waitFor({ timeout: 60_000 })
      await s.until('only the helper is stopped', async () => { const j = await s.q<{ top: boolean; status: string }>(`SELECT ("parentJobId" IS NULL) AS "top", "status" FROM "CoworkerJob" WHERE "organizationId" = $1 AND ("goal" LIKE '%Elm Gate%')`, s.firm); return j.some((x) => x.top && x.status === 'done') && j.some((x) => !x.top && x.status === 'stopped') })
    } },
  ],
}
