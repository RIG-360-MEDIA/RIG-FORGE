// A text in another language is right when the person asked for that language.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import test from 'node:test'

import { wrongScript } from '@/lib/coworkers/script'

const HINDI = 'साइट पर काम करते समय सभी को हेलमेट पहनना ज़रूरी है। बिना हेलमेट के प्रवेश नहीं मिलेगा।'
const CHINESE = '所有工人必须戴安全帽，没有安全帽不得进入工地。'

test('a language named in the person\'s words switches the check off', () => {
  for (const s of ['Write a short Hindi notice for the site workers about helmets.', 'Hindi notice please', 'Make a Hindi version of the safety rules', 'Site workers ke liye ek Hindi notice banao', 'Marathi letter to the gram panchayat', 'A notice in the local language for the workers', 'Make it bilingual', 'Notice in both languages please']) assert.equal(wrongScript(HINDI, [s], []), null, s)
  // Asked for earlier in the talk.
  assert.equal(wrongScript(HINDI, ['Marathi letter to the gram panchayat', 'Make it shorter please'], []), null)
})

test('without a language, or with a building word that sounds like one, the check stays', () => {
  for (const s of ['Write a short notice for the site workers about helmets.', 'Compare the French windows with the sliding ones', 'Italian marble for the lobby: what is the rate?', 'Polish the text of the notice', 'Indian standards for stairs']) assert.match(wrongScript(HINDI, [s], []) ?? '', /Latin letters/, s)
})

test('Chinese letters: only when they were asked for', () => {
  assert.match(wrongScript(CHINESE, ['Write a Hindi notice about helmets'], []) ?? '', /Chinese letters/)
  assert.equal(wrongScript(CHINESE, ['Write the notice in Chinese as well'], []), null)
})
