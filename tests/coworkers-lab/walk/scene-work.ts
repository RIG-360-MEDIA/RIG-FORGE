// B: a job at work, and what can be done with it: watch, write in between, ask beside it, look at its files, stop it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

import type { Locator } from '@playwright/test'

import { REASONS } from '../../../lib/coworkers/words'
import { attach } from './scene-start'
import type { Scene, Stage } from './walker'

const GOAL = 'Make a list of the doors at Birch Court. Not more than ten doors.'
const LIMIT = 'Not more than ten doors.'
const STOPPED = 'Count the windows at Beech Yard'

const crc = (b: Buffer): number => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
/** A small drawing: a dark frame on white. */
export function drawing(w = 320, h = 200): Buffer {
  const rows = Array.from({ length: h }, (_y, y) => Buffer.from([0, ...Array.from({ length: w }, (_x, x) => (x < 8 || y < 8 || x > w - 9 || y > h - 9 ? 40 : 250))]))
  const part = (kind: string, data: Buffer): Buffer => { const body = Buffer.concat([Buffer.from(kind), data]); const [n, c] = [Buffer.alloc(4), Buffer.alloc(4)]; n.writeUInt32BE(data.length); c.writeUInt32BE(crc(body)); return Buffer.concat([n, body, c]) }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(rows))), part('IEND', Buffer.alloc(0))])
}

/** The talk of this job is open, also when the line before it went wrong. */
export async function at(s: Stage, word: string): Promise<void> {
  if (await s.talk.getByText(word).first().isVisible().catch(() => false)) return
  await s.open(s.page, `?job=${(await s.job(word)).id}`)
  await s.talk.getByText(word).first().waitFor()
}
const write = async (s: Stage, text: string): Promise<void> => { await s.page.getByLabel(/^Message /).fill(text); await s.button('Send message').click() }
const look = async (s: Stage, name: string): Promise<Locator> => {
  await at(s, 'Birch Court')
  const d = s.page.getByRole('dialog', { name })
  if (!(await d.isVisible())) await s.button(`Open ${name}`).first().click()
  await d.waitFor()
  return d
}

export const WORK: Scene = {
  id: 'B', title: 'A job at work, and its files', who: 'asha',
  plays: () => [
    { key: 'Birch Court', limits: [LIMIT], beside: 'A fire door holds back fire for a stated time.', answer: async (a) => {
      if (/I like short lists/.test(a.all) && a.did('memory.save') === 0) return { use: [['memory.save', { about: 'person', topic: 'Lists', text: 'Keep lists short.' }]] }
      if (/Save how you did this/.test(a.all) && a.did('skills.save') === 0) return { use: [['skills.save', { name: 'Door list', useWhen: 'A list of doors is needed', steps: '1. Count the doors.\n2. Write them in a Word file.' }]] }
      if (/Which door is cheaper/.test(a.last)) return 'The first one is cheaper.'
      if (/(?:Corrections to|Notes on) /.test(a.last)) return 'I will change what you marked.'
      if (a.did('math.sum') === 0) return { text: 'I add up the doors first.', use: [['math.sum', { sums: ['(45 - 3 - 3) * 28'] }]] }
      if (a.did('docs.word') === 0) {
        await a.held('b-files')
        return { use: [
          ['docs.word', { name: 'Door list', title: 'Doors', letterhead: null, blocks: [{ kind: 'text', text: 'Front door, 900 mm.' }, { kind: 'text', text: 'Back door, 800 mm.' }] }],
          ['docs.excel', { name: 'Door fees', sheets: [{ name: 'Doors', rows: [['Door', 'Fee'], ['Front', 4850]] }, { name: 'Sums', rows: [['All', 4850]] }] }],
        ] }
      }
      return 'The list of doors is ready.'
    } },
    { key: 'Rowan Hall', answer: (a) => (a.did('plan.set') === 0 ? { use: [['plan.set', { steps: [{ what: 'Add up the doors' }], finishedWhen: ['The doors are added up'] }]] }
      : /Which floor is it\?/.test(a.last) ? 'The ground floor.'
      : a.did('math.sum') === 0 ? { use: [['math.sum', { sums: ['4 + 5'] }]] } : a.did('plan.tick') === 0 ? { use: [['plan.tick', { step: 1, state: 'done' }]] }
      : { text: 'There are 9 doors.', use: [['job.finish', { state: 'done', proof: [{ line: 1, step: a.step('math.sum') }], ...(a.takes('job.finish', 'replies') ? { replies: ['Which floor is it?', 'Yes, send it'] } : {}) }]] }) },
    { key: 'Beech Yard', answer: async (a) => {
      if (/Keep going|Go on[.,]/.test(a.all)) return 'There are 12 windows.'
      if (a.did('math.sum') === 0) return { use: [['math.sum', { sums: ['3 * 4'] }]] }
      await a.held(/once more/.test(a.all) ? 'b-more' : /again/.test(a.all) ? 'b-again' : 'b-windows')
      return 'There are 12 windows.'
    } },
  ],
  lines: [
    { n: 'B1', way: 'A job that runs', act: 'Look at the last line of the talk', must: 'It says what happens now', fresh: true, go: async (s) => {
      await s.open()
      await s.page.getByRole('group', { name: 'Your team' }).getByRole('button', { name: 'Documents' }).click()
      await attach(s, 'site.png', drawing())
      await s.button('Remove site.png').waitFor()
      await s.page.getByText(/^Picture · /).waitFor()
      await s.box.fill(GOAL)
      await s.button('Send message').click()
      await s.talk.locator('summary').first().waitFor()
      await s.talk.getByText(/^(?:Thinking|Working|Starting)/).first().waitFor()
    } },
    { n: 'B2', way: 'A job, the quiet line about its steps', act: 'Open it', must: 'Each step that was done, in plain words', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.talk.locator('summary').filter({ hasText: /sum|step/i }).first().click()
      await s.page.getByRole('list', { name: 'What was done' }).getByText('Work out a sum').first().waitFor()
    } },
    { n: 'B3', needs: 'Steps.tsx', way: 'The open list of steps', act: 'Press a step', must: 'What came back from it', go: async (s) => {
      await s.page.getByRole('list', { name: 'What was done' }).getByRole('button', { name: /See what came back/ }).first().click()
      await s.part('What came back').getByText(/1,?092/).waitFor()
    } },
    { n: 'B4', way: 'A job that runs, the box', act: 'Write something in between', must: 'It stands in the talk and says when it will be read', fresh: true, go: async (s) => { await at(s, 'Birch Court'); await write(s, 'Use the blue form'); await s.talk.getByText('Use the blue form').waitFor(); await s.page.getByText('Reads this at its next step').waitFor() } },
    { n: 'B5', needs: 'Beside.tsx', way: 'A message nobody has read yet', act: 'Press "Take back"', must: 'It leaves the talk, its words are back in the box', go: async (s) => {
      await s.button('Take back').click()
      await s.page.getByText('Reads this at its next step').waitFor({ state: 'detached' })
      assert.equal(await s.page.getByLabel(/^Message /).inputValue(), 'Use the blue form')
      await s.page.getByLabel(/^Message /).fill('')
    } },
    { n: 'B6', needs: 'Beside.tsx', way: 'A job that runs, beside the box', act: 'Press "Just ask" and ask something', must: 'The answer stands beside the talk and the job goes on', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.button('Just ask').click()
      await write(s, 'What is a fire door?')
      await s.part('A side question').getByText('A fire door holds back fire').waitFor()
      assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "jobId" = $1 AND "text" = 'What is a fire door?'`, (await s.job('Birch Court')).id)).length, 0, 'the coworker never sees it')
    } },
    { n: 'B7', needs: 'Beside.tsx', way: 'A job that runs, the box', act: 'Ask "How far are you?", then "Ask Documents itself"', must: 'An answer at once, counted by the program; then the same question goes to the coworker', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await write(s, 'How far are you?')
      const aside = s.page.getByRole('region', { name: 'A side question' }).filter({ hasText: 'How far are you?' })
      await aside.getByText(/so far\.|just begun/).waitFor()
      await s.button(/^Ask Documents itself$/, aside).click()
      await s.until('the question is in the talk', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "jobId" = $1 AND "role" = 'person' AND "text" = 'How far are you?'`, (await s.job('Birch Court')).id)).length === 1)
    } },
    { n: 'B8', needs: 'Limits.tsx', way: 'Above the box, what must or must not be', act: 'Press a limit, then "No longer needed"', must: 'It shows the words it came from, then it is gone', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      const list = s.page.getByRole('list', { name: 'Your limits' })
      await list.getByRole('button', { name: LIMIT }).click()
      await s.page.getByRole('group', { name: 'One limit' }).getByText(LIMIT).waitFor()
      await s.button('No longer needed').click()
      await list.waitFor({ state: 'detached' })
    } },
    { n: 'B9', way: 'A job that ends', act: 'Wait for it', must: 'The answer and the files it made stand in the talk, and it is called finished', fresh: true, go: async (s) => {
      s.app.model.release('b-files')
      await at(s, 'Birch Court')
      await s.talk.getByText('The list of doors is ready.').last().waitFor({ timeout: 90_000 })
      await s.talk.getByText('Door list.docx').first().waitFor()
      await s.until('the job is done', async () => (await s.job('Birch Court')).status === 'done')
    } },
    { n: 'B10', way: 'A file in the talk', act: 'Press the arrow on it', must: 'The real file is saved on this device', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      const get = (s.has('FileLook.tsx') ? s.page.getByRole('link', { name: 'Download Door list.docx' }) : s.talk.getByRole('link', { name: /Door list\.docx/ })).first()
      const [d] = await Promise.all([s.page.waitForEvent('download'), get.click()])
      assert.equal(d.suggestedFilename(), 'Door list.docx')
      assert.equal(readFileSync(await d.path()).subarray(0, 2).toString(), 'PK')
    } },
    { n: 'B11', needs: 'FileLook.tsx', way: 'A file in the talk', act: 'Press the file itself', must: 'Its words are shown inside the page', fresh: true, go: async (s) => { const d = await look(s, 'Door list.docx'); await d.getByText('Front door, 900 mm.').waitFor({ timeout: 90_000 }) } },
    { n: 'B30', needs: 'FileLook.tsx', way: 'An open file, the arrow on top', act: 'Press it', must: 'The real file is saved on this device', go: async (s) => {
      const d = await look(s, 'Door list.docx')
      const [got] = await Promise.all([s.page.waitForEvent('download'), d.getByRole('link', { name: 'Download Door list.docx' }).click()])
      assert.equal(readFileSync(await got.path()).subarray(0, 2).toString(), 'PK')
    } },
    { n: 'B12', needs: 'MarkList.tsx', way: 'An open file, "Mark"', act: 'Press a line and write what it should be', must: 'The note stands under the file with its number', go: async (s) => {
      const d = s.page.getByRole('dialog', { name: 'Door list.docx' })
      await s.button('Mark', d).click()
      await d.getByRole('button', { name: /^Mark line \d+: Front door/ }).click()
      await s.page.keyboard.type('Write 1000 mm')
      await s.button('Send 1 note', d).waitFor()
    } },
    { n: 'B13', needs: 'MarkList.tsx', way: 'The notes on a file', act: 'Add a note on the whole file, then take it out again', must: 'It comes and goes, the first one stays', go: async (s) => {
      const d = s.page.getByRole('dialog', { name: 'Door list.docx' })
      await s.button('Note on the whole file', d).click()
      await s.page.keyboard.type('Too long')
      await s.button('Send 2 notes', d).waitFor()
      await s.button('Remove note 2', d).click()
      await s.button('Send 1 note', d).waitFor()
    } },
    { n: 'B14', needs: 'MarkList.tsx', way: 'The notes on a file', act: 'Send them', must: 'They stand in the talk as one message and the coworker answers', go: async (s) => {
      const d = s.page.getByRole('dialog', { name: 'Door list.docx' })
      await s.button('Send 1 note', d).click()
      await d.waitFor({ state: 'detached' })
      await s.talk.getByText(/(?:Corrections to|Notes on) Door list\.docx/).waitFor()
      await s.talk.getByText('I will change what you marked.').waitFor()
    } },
    { n: 'B15', needs: 'FileLook.tsx', way: 'An open table', act: 'Press the name of another sheet, then a cell while marking', must: 'That sheet is shown, and the note belongs to that cell', fresh: true, go: async (s) => {
      const d = await look(s, 'Door fees.xlsx')
      await d.getByRole('cell', { name: '4850' }).or(d.getByText('4850')).first().waitFor({ timeout: 90_000 })
      await s.button('Sums', d).click()
      await d.getByText('All', { exact: true }).waitFor()
      await s.button('Mark', d).click()
      await d.getByRole('button', { name: /^Mark B1/ }).click()
      await d.getByText(/B1/).first().waitFor()
      await s.button('Mark', d).click()
      await s.button('Close', d).click()
      await d.waitFor({ state: 'detached' })
    } },
    { n: 'B16', needs: 'FileLook.tsx', way: 'An open picture, "Mark"', act: 'Press a place on it; then close with Escape and with a press beside it', must: 'The place gets a number; written notes are never lost without asking', fresh: true, go: async (s) => {
      const d = await look(s, 'site.png')
      await d.getByRole('img', { name: 'site.png' }).waitFor()
      await s.button('Mark', d).click()
      await s.button('Mark a place on the picture', d).click({ position: { x: 40, y: 40 } })
      await s.page.keyboard.type('Wrong side')
      let asked = 0
      s.page.once('dialog', (q) => { asked += 1; void q.dismiss() })
      await s.page.keyboard.press('Escape')
      await s.until('it asked first', async () => asked === 1)
      assert.ok(await d.isVisible(), 'still open')
      s.sure()
      await d.click({ position: { x: 2, y: 2 }, force: true })
      await d.waitFor({ state: 'detached' })
    } },
    { n: 'B17', way: 'An answer in the talk', act: 'Press "Read aloud", then "Stop reading"', must: 'A voice of this computer reads it, then is quiet', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.button('Read aloud').first().click()
      await s.button('Stop reading').click()
      const said = await s.page.evaluate('window.spoken') as Array<string | null>
      assert.ok(said.some((x) => x?.includes('list of doors')) && said.at(-1) === null, JSON.stringify(said))
    } },
    { n: 'B18', way: 'A finished job, the box', act: 'Ask one more thing', must: 'The same coworker answers in the same talk', fresh: true, go: async (s) => { await at(s, 'Birch Court'); await write(s, 'Which door is cheaper?'); await s.talk.getByText('The first one is cheaper.').waitFor() } },
    { n: 'B25', needs: 'Thumbs.tsx', way: 'The newest answer', act: 'Press "Good answer", and once more', must: 'It is marked, then not any more', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      const up = s.button('Good answer').last()
      for (const on of ['true', 'false']) { await up.click(); await s.until(`it is ${on}`, async () => (await up.getAttribute('aria-pressed')) === on) }
    } },
    { n: 'B26', needs: 'Thumbs.tsx', way: 'The newest answer', act: 'Press "Not a good answer", then "Close"; again, say why, press "Save"', must: 'It is noted with the reason, and the coworker never sees it', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      const down = s.button('Not a good answer').last()
      const why = s.page.getByRole('form', { name: 'What was not good?' })
      await down.click()
      await s.button('Close', why).click()
      await down.click()
      await s.until('the mark is off', async () => (await down.getAttribute('aria-pressed')) === 'false')
      await down.click()
      await s.button('Not everything was done', why).click()
      await why.getByLabel('In your own words (optional)').fill('The back door is not in it')
      await s.button('Save', why).click()
      await s.page.getByText('Noted, thank you.').waitFor()
      assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerMessage" WHERE "organizationId" = $1 AND "text" LIKE '%back door is not in it%'`, s.firm)).length, 0)
    } },
    { n: 'B19', way: 'A finished job', act: 'Press "Save this as a skill"', must: 'It writes the way of working down, for the person to accept', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.button('Save this as a skill').click()
      await s.until('the skill is written down', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "kind" = 'skill' AND "topic" = 'Door list' AND "status" = 'proposed'`, s.firm)).length === 1)
    } },
    { n: 'B20', needs: 'Learned.tsx', way: 'The talk, where it noted something down', act: 'Press "Undo"', must: 'It says what it will remember; after that it does not', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.until('it is ready for more', async () => (await s.job('Birch Court')).status === 'done')
      await write(s, 'I like short lists')
      await s.talk.getByText('Will remember:').waitFor()
      await s.button('Undo: Lists').click()
      await s.talk.getByText('Will remember:').waitFor({ state: 'detached' })
      assert.equal((await s.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "topic" = 'Lists' AND "status" = 'kept'`, s.firm)).length, 0)
      await s.button('Undo: Door list').click()
      await s.until('the skill is not kept', async () => (await s.q(`SELECT 1 AS x FROM "CoworkerNote" WHERE "organizationId" = $1 AND "topic" = 'Door list' AND "status" <> 'old'`, s.firm)).length === 0)
    } },
    { n: 'B21', way: 'A job that runs, at the top', act: 'Press "Stop"', must: 'It stops at once and the page says so', fresh: true, go: async (s) => {
      await s.begin(STOPPED, 'Documents')
      await s.talk.locator('summary').first().waitFor()
      await s.button('Stop').click()
      await s.until('it is stopped', async () => (await s.job('Beech Yard')).status === 'stopped')
      await s.page.getByText(/^You stopped this$|^Stopped$/).first().waitFor()
    } },
    { n: 'B22', needs: 'Ended.tsx', way: 'A job that stopped', act: 'Press "Stop here"', must: 'The card is gone, the talk stays', go: async (s) => { await s.button('Stop here').click(); await s.part('It stopped').waitFor({ state: 'detached' }); await s.talk.getByText(STOPPED).first().waitFor() } },
    { n: 'B23', needs: 'Ended.tsx', way: 'A job that stopped', act: 'Press "Keep going"', must: 'It goes on from there and comes to its end', fresh: true, go: async (s) => {
      await s.begin(`${STOPPED} again`, 'Documents')
      await s.talk.locator('summary').first().waitFor()
      await s.button('Stop').click()
      await s.button('Keep going').click()
      // Stopped and sent on within a second: the same run goes on, so the model may answer now.
      s.app.model.release('b-again')
      await s.talk.getByText('There are 12 windows.').first().waitFor()
    } },
    { n: 'B27', needs: 'JobTitle.tsx', way: 'The title on top of a talk', act: 'Press it, write another, press Enter', must: 'The talk and the list at the left have the new title', fresh: true, go: async (s) => {
      await at(s, 'Birch Court')
      await s.button(/Change the title/).click()
      await s.page.getByLabel('Title of this job').fill('Doors of the east wing')
      await s.page.keyboard.press('Enter')
      await s.page.getByRole('navigation', { name: 'Jobs' }).getByText('Doors of the east wing').waitFor()
      await s.button(/Doors of the east wing/).first().waitFor()
    } },
    { n: 'B28', needs: 'ShownBy.tsx', way: 'Under the answer of a job with a plan', act: 'Look at it', must: 'What had to be so at the end, each with the step that shows it', fresh: true, go: async (s) => {
      await s.begin('Add up the doors of Rowan Hall', 'Documents')
      await s.talk.getByText('There are 9 doors.').waitFor()
      const shown = s.page.getByRole('list', { name: 'What shows that it is finished' }).getByRole('listitem')
      await shown.getByText('The doors are added up').waitFor()
      await shown.getByText(/Work out a sum/).waitFor()
    } },
    { n: 'B31', needs: 'You could say', way: 'Under a finished answer, what one could say next', act: 'Press one', must: 'It is said and answered; a yes to sending is never offered there', fresh: true, go: async (s) => {
      await at(s, 'Rowan Hall')
      const ideas = s.page.getByRole('group', { name: 'You could say' })
      await ideas.getByRole('button', { name: 'Which floor is it?' }).waitFor()
      assert.equal(await ideas.getByRole('button').count(), 1, 'only what is no yes')
      await ideas.getByRole('button', { name: 'Which floor is it?' }).click()
      await s.talk.getByText('The ground floor.').waitFor()
    } },
    { n: 'B29', needs: 'ShownBy.tsx', way: 'A job that ended because it took too many steps', act: 'Press "Carry on"', must: 'It says that it needs more time, not that it went wrong; then it goes on to its end', fresh: true, go: async (s) => {
      await s.begin(`${STOPPED} once more`, 'Documents')
      await s.talk.locator('summary').first().waitFor()
      await s.button('Stop').click()
      await s.until('it is stopped', async () => (await s.job('once more')).status === 'stopped')
      // Really running out of steps takes a hundred rounds, so the reason is set by hand.
      await s.q(`UPDATE "CoworkerJob" SET "statusReason" = $2 WHERE "id" = $1`, (await s.job('once more')).id, REASONS['too-many-turns'])
      await s.open(s.page, `?job=${(await s.job('once more')).id}`)
      await s.part('It stopped').getByText('This needs more time').waitFor()
      await s.button('Carry on').click()
      s.app.model.release('b-more')
      await s.talk.getByText('There are 12 windows.').first().waitFor()
    } },
    { n: 'B24', until: 'Ended.tsx', way: 'A job that stopped, the box', act: 'Write "Go on, please"', must: 'It goes on from there and comes to its end', go: async (s) => { await write(s, 'Go on, please'); await s.talk.getByText('There are 12 windows.').waitFor() } },
  ],
}
