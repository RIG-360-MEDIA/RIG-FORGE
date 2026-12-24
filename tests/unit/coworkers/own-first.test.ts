import assert from 'node:assert/strict'
import test from 'node:test'

import { goesToTheirs, namesTheirChrome } from '../../../lib/coworkers/own-first'

test('the person names their own Chrome, in the ways people write it', () => {
  for (const said of [
    'I have this page open in my Chrome: https://bids.example/mine/1. By when must the bid be in?', 'Use my own browser for it.', 'Read it in my Google Chrome please',
    'Look in Chrome, I am signed in there.', 'mere Chrome mein khula hai', 'मेरे ब्राउज़र में खुला है', 'मेरे क्रोम में देखो', 'Do not send anything. Open it in my browser.',
  ]) assert.equal(namesTheirChrome(said), true, said)
})

test('another browser, no browser, or a "not" is no leave to go there', () => {
  for (const said of [
    'You need my sign-in there. Tell me when the page is open and I sign in myself in your browser.', 'Open it in your browser.', 'What is the last day of my bid?', 'Do not use my Chrome.', "Don't open it in my browser",
    'mera Chrome mat kholo', 'मेरे क्रोम में मत खोलो', 'My chromebook is broken', 'I sign in on my page, in the browser you use', 'Use your browser instead of my Chrome',
  ]) assert.equal(namesTheirChrome(said), false, said)
})

test('which steps go into their Chrome', () => {
  const address = 'https://a.example/'
  for (const [tool, action, args, want] of [
    ['page', 'read', { address }, true], ['forms', 'look', { address }, true], ['site', 'open', { address, browser: 'person' }, true], ['recipe', 'run', { recipe: 'r', site: 'a.example', browser: 'person' }, true],
    ['site', 'open', { address }, false], ['site', 'open', { address, browser: 'own' }, false], ['site', 'here', {}, false], ['web', 'read', { address }, false], ['site', 'open', null, false],
  ] as const) assert.equal(goesToTheirs(tool, action, args), want, `${tool}.${action} ${JSON.stringify(args)}`)
})
