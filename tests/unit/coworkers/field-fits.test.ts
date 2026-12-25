import assert from 'node:assert/strict'
import { test } from 'node:test'

// @ts-expect-error: the add-on is plain JavaScript
import { fitting, plainDate, takes } from '../../../coworkers/extension/fits.js'

test('a plain date is taken when it can be read in one way only', () => {
  for (const [said, day] of Object.entries({
    '3 March 2027': '2027-03-03', '03 Mar 2027': '2027-03-03', '3rd of March 2027': '2027-03-03', 'March 3, 2027': '2027-03-03', '3-Mar-2027': '2027-03-03', '1 Sept 2027': '2027-09-01', '1 May 2027': '2027-05-01',
    '2027-03-04': '2027-03-04', '2027/3/4': '2027-03-04', '25/03/2027': '2027-03-25', '03/25/2027': '2027-03-25', '04.04.2027': '2027-04-04', 'Wednesday, 3 March 2027': '2027-03-03', 'wed 3 march 2027': '2027-03-03', '29 February 2028': '2028-02-29',
  })) assert.equal(plainDate(said), day, said)
})
test('nothing is guessed: swapped, unclear, impossible or more than one date', () => {
  for (const said of ['03/04/2027', '3-4-2027', '12.11.2027', '3 March', '3 March 27', '03/03/27', 'March 2027', '30 February 2027', '29 February 2027', '31/04/2027', '3 March 2027 or later', '3 March 2027 to 5 March 2027', 'about 3 March 2027', 'Monday, 3 March 2027', '3 Mark 2027', '3 Ma 2027', '3 marching 2027', 'soon', '', '2027-13-01', '1 March 0027']) assert.equal(plainDate(said), null, said)
})
test('each kind of field says what it takes, and an ordinary one takes any text', () => {
  const fits: Array<[string, string, string | null]> = [
    ['date', '3 March 2027', '2027-03-03'], ['date', '03/04/2027', null], ['time', '18:30', '18:30'], ['time', '6:30 pm', null], ['number', '38', '38'], ['number', ' 42.5 ', '42.5'], ['number', '38 people', null], ['number', '42,50,000', null],
    ['month', '2027-03', '2027-03'], ['month', 'March 2027', null], ['datetime-local', '2027-03-31T18:30', '2027-03-31T18:30'], ['datetime-local', '3 March 2027', null], ['week', '2027-W13', '2027-W13'], ['color', 'red', null],
    ['text', '3 March 2027', '3 March 2027'], ['email', ' a@example.com', ' a@example.com'], ['date', '', ''], ['number', '', ''], ['constructor', 'x', 'x'],
  ]
  for (const [type, said, want] of fits) assert.equal(fitting(type, said), want, `${type} ${said}`)
  assert.equal(takes('date'), 'a date like 2027-03-31')
  assert.equal(takes('text'), null)
  assert.equal(fitting('date', '2027-03-31'), '2027-03-31')
})
