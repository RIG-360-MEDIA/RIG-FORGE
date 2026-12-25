// A: starting a job. What a person can do before the first message goes out.
import assert from 'node:assert/strict'

import type { Page } from '@playwright/test'

import { MENU } from './controls'
import type { Scene, Stage } from './walker'

const file = (name: string, text: string | Buffer) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) })
/** Through the button, as a person does it. */
export async function attach(s: Stage, name: string, text: string | Buffer): Promise<void> {
  const [pick] = await Promise.all([s.page.waitForEvent('filechooser'), s.button('Attach files').click()])
  await pick.setFiles(file(name, text))
}
/** Drops or pastes a file: the browser gives no other way to do this in a test. */
const bring = (page: Page, kind: 'drop' | 'paste', name: string): Promise<unknown> => page.evaluate(`(() => {
  const d = new DataTransfer(); d.items.add(new File(['words of the file'], ${JSON.stringify(name)}, { type: 'text/plain' }))
  const box = document.querySelector('textarea[aria-label="What should get done?"]')
  if (${JSON.stringify(kind)} === 'paste') return void box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }))
  for (const t of ['dragover', 'drop']) box.closest('form').dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true }))
})()`)
const takeOut = async (s: Stage, name: string): Promise<void> => { await s.button(`Remove ${name}`).first().click(); await s.until(`${name} is gone`, async () => (await s.button(`Remove ${name}`).count()) === 0) }

export const START: Scene = {
  id: 'A', title: 'Start a job', who: 'asha',
  plays: () => [{ key: 'Amber House', answer: () => 'I have noted Amber House.' }],
  lines: [
    { n: 'A1', needs: MENU, way: 'Any page of Forge, the menu', act: 'Choose the coworkers', must: 'The coworkers page opens', fresh: true, go: async (s) => {
      await s.page.goto(`${s.app.origin}/dashboard`)
      await s.page.getByRole('link', { name: /coworkers/i }).first().click()
      await s.box.waitFor()
    } },
    { n: 'A2', way: 'The address of the page', act: 'Open it', must: 'The team, the box for a first message, and the line that nothing is sent without a yes', fresh: true, go: async (s) => {
      await s.open()
      await s.page.getByRole('heading', { name: 'What should get done?' }).waitFor()
      assert.ok(await s.page.getByRole('group', { name: 'Your team' }).getByRole('button').count() >= 11, 'the whole team is there')
      await s.page.getByText('Nothing is sent, submitted or deleted until you say yes.').waitFor()
    } },
    { n: 'A3', way: 'The team at the left', act: 'Press Research', must: 'Research greets, with what it does', go: async (s) => {
      const b = s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Research' })
      await b.click()
      await s.page.getByText('Research. Finds facts on the web').waitFor()
      assert.equal(await b.getAttribute('aria-pressed'), 'true')
    } },
    { n: 'A4', way: 'New job, under the greeting', act: 'Press an idea', must: 'Its words stand in the box, nothing is sent', go: async (s) => {
      // On a first visit the three steps stand there instead; M4 looks at this button.
      const first = s.part('Your first visit')
      if (await first.count()) { await s.button('Not now', first).click(); await first.waitFor({ state: 'detached' }) }
      await s.page.getByRole('button', { name: /^Find the latest parking rules/ }).click()
      assert.match(await s.box.inputValue(), /^Find the latest parking rules/)
    } },
    { n: 'A5', way: 'New job, beside the box', act: 'Pick a project', must: 'The project is chosen', go: async (s) => { await s.page.getByLabel('Project').selectOption({ label: 'Lake House' }); assert.equal(await s.page.getByLabel('Project').inputValue(), s.id('lake')) } },
    { n: 'A6', way: 'New job, beside the box', act: 'Pick another AI model', must: 'It says where that model runs', go: async (s) => {
      await s.button('AI model: Main model, in our office').click()
      const one = s.page.getByRole('dialog', { name: 'Choose a model' }).getByRole('radio', { name: /^Second model/ })
      await one.getByText(/^In our office · /).waitFor()
      await one.click()
      await s.button('AI model: Second model, in our office').waitFor()
    } },
    { n: 'A7', needs: 'NewJob.tsx', way: 'New job, under the box', act: 'Pick a second model for when it gets stuck', must: 'It is chosen; without this it asks no other model', go: async (s) => {
      const box = s.page.getByLabel('A second model for when it gets stuck')
      assert.equal(await box.locator('option:checked').innerText(), 'ask no other model')
      await box.selectOption('main')
      assert.match(await box.locator('option:checked').innerText(), /it may ask Main model/)
    } },
    { n: 'A8', needs: 'NewJob.tsx', way: 'New job, beside the box', act: 'Press "Plan first", and once more', must: 'It is on, then off again', go: async (s) => {
      const b = s.button('Show me the plan first')
      await b.click()
      assert.equal(await b.getAttribute('aria-pressed'), 'true')
      await b.click()
      assert.equal(await b.getAttribute('aria-pressed'), 'false')
    } },
    { n: 'A9', way: 'The plus beside the box', act: 'Attach a file', must: 'The file stands above the box with its size', go: async (s) => { await attach(s, 'notes.txt', 'The staircase width is missing.'); await s.page.getByText('Text · 1 KB').waitFor() } },
    { n: 'A10', way: 'The plus beside the box', act: 'Attach a kind of file they cannot use', must: 'It says so at the file', go: async (s) => { await attach(s, 'plan.dwg', Buffer.from([65, 67, 49, 48, 0, 1, 2, 3])); await s.page.getByText('Not a kind of file coworkers can use.').waitFor() } },
    { n: 'A11', way: 'A file above the box', act: 'Press the cross on it', must: 'It is gone, the other one stays', go: async (s) => { await takeOut(s, 'plan.dwg'); assert.equal(await s.button('Remove notes.txt').count(), 1) } },
    { n: 'A12', way: 'New job', act: 'Drop a file on the box', must: 'It is attached', go: async (s) => { await bring(s.page, 'drop', 'dropped.txt'); await s.button('Remove dropped.txt').waitFor(); await takeOut(s, 'dropped.txt') } },
    { n: 'A13', way: 'New job, in the box', act: 'Paste a file', must: 'It is attached', go: async (s) => { await bring(s.page, 'paste', 'pasted.txt'); await s.button('Remove pasted.txt').waitFor(); await takeOut(s, 'pasted.txt') } },
    { n: 'A14', way: 'The screen beside the box', act: 'Drag a box around a part, press "Use this part"', must: 'That part is attached as a picture, and sharing has ended', go: async (s) => {
      await s.button('Show a part of my screen').click()
      const d = s.page.getByRole('dialog', { name: 'Which part should they see?' })
      const c = (await d.locator('canvas').boundingBox())!
      await s.page.mouse.move(c.x + c.width * 0.6, c.y + c.height * 0.3)
      await s.page.mouse.down()
      await s.page.mouse.move(c.x + c.width * 0.9, c.y + c.height * 0.8, { steps: 5 })
      await s.page.mouse.up()
      await s.button('Use this part', d).click()
      await s.button('Remove My screen.png').waitFor()
      assert.equal(await s.page.evaluate('window.shared.every((x) => x.getTracks().every((t) => t.readyState === "ended"))'), true, 'nothing is shared any more')
      await takeOut(s, 'My screen.png')
    } },
    { n: 'A15', way: 'The screen beside the box', act: 'Press "Use all of it"', must: 'The whole picture is attached', go: async (s) => { await s.button('Show a part of my screen').click(); await s.button('Use all of it').click(); await s.button('Remove My screen.png').waitFor(); await takeOut(s, 'My screen.png') } },
    { n: 'A16', way: 'The screen beside the box', act: 'Press "Cancel"', must: 'Nothing is attached', go: async (s) => {
      await s.button('Show a part of my screen').click()
      const d = s.page.getByRole('dialog', { name: 'Which part should they see?' })
      await s.button('Cancel', d).click()
      await d.waitFor({ state: 'detached' })
      assert.equal(await s.button('Remove My screen.png').count(), 0)
    } },
    { n: 'A17', way: 'The microphone beside the box', act: 'Speak, press it again', must: 'What was said stands in the box, to read before it is sent', go: async (s) => {
      await s.box.fill('')
      await s.button('Speak').click()
      const stop = s.button('Stop and write it down')
      await stop.waitFor()
      await s.page.waitForTimeout(700)
      await stop.click()
      await s.until('the words are in the box', async () => (await s.box.inputValue()).includes('Find the late tasks'))
    } },
    { n: 'A18', way: 'New job, the arrow', act: 'Write what should get done and send it', must: 'The talk opens with the words and the file; the job has the chosen coworker, project and model', go: async (s) => {
      await s.box.fill('Read the notes on Amber House and say what is missing')
      await s.button('Send message').click()
      await s.talk.getByText('Read the notes on Amber House').first().waitFor()
      await s.talk.getByText('notes.txt').first().waitFor()
      const j = await s.job('Amber House')
      assert.deepEqual([j.coworkerId, j.modelId, j.projectId], ['w03', 'second', s.id('lake')])
      await s.talk.getByText('I have noted Amber House.').waitFor()
    } },
    { n: 'A19', way: 'New job, in the box', act: 'Press Shift and Enter, write on, press Enter', must: 'A new line first, then it is sent', go: async (s) => {
      await s.button('New job').click()
      await s.box.fill('First line on Amber House')
      await s.box.press('Shift+Enter')
      await s.page.keyboard.type('second line')
      assert.equal(await s.box.inputValue(), 'First line on Amber House\nsecond line')
      await s.box.press('Enter')
      await s.talk.getByText('First line on Amber House').first().waitFor()
    } },
    { n: 'A20', needs: 'drafts.ts', way: 'New job', act: 'Write half a message, look at another job, come back', must: 'The half message is still there', fresh: true, go: async (s) => {
      await s.open()
      await s.box.fill('Half a thought')
      await s.page.getByRole('navigation', { name: 'Jobs' }).getByText('Amber House').first().click()
      await s.talk.waitFor()
      await s.button('New job').click()
      await s.until('the words are back', async () => (await s.box.inputValue()) === 'Half a thought')
      await s.box.fill('')
    } },
    { n: 'A21', way: 'New job, when the line is down', act: 'Send a message', must: 'It says so, and the words are not lost; the next try goes through', fresh: true, go: async (s) => {
      await s.open()
      await s.page.route('**/api/coworkers/jobs', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()))
      await s.box.fill('Third try on Amber House')
      await s.button('Send message').click()
      await s.page.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor()
      assert.equal(await s.box.inputValue(), 'Third try on Amber House')
      await s.page.unroute('**/api/coworkers/jobs')
      await s.button('Send message').click()
      await s.talk.getByText('Third try on Amber House').first().waitFor()
    } },
  ],
}
