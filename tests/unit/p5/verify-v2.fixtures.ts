/**
 * Verifier regression set (plan ST5.09.01), from BY-DEV items only. Passage
 * quotes are the gold evidence quotes of the BY-DEV items named; the drafts
 * are reconstructed from the failure the diagnosis describes (RC-V1), since
 * the eval-run drafts are not in the repo.
 */
import type { VerifyV2Input } from '../../../lib/rag/answer-v2/verify-v2'

export interface VerifyFixture {
  id: string
  input: VerifyV2Input
  /** Figures that are correct and must stay, unflagged. */
  keep: string[]
  /** Figures that must be flagged. */
  flag: string[]
}

const GNIDA_PAGE = '27.1 Setbacks: Plot Size | Front setback | Rear setback | Side setback for corner. 1001-2000 square meter 10 metre 4.5 metre 4.5 metre. 27.2 (a) Plot Size | Maximum permissible ground coverage. upto 500 square metre 75%. 501-1000 square metre 70%.'

export const FIXTURES: VerifyFixture[] = [
  {
    // up-gnida-abadi-coverage-800: gold 70%; the draft took 10 from the setback column on the same page.
    id: 'gnida-abadi-coverage-wrong-column',
    input: {
      question: 'Greater Noida village abadi, 800 sq m plot: maximum ground coverage?',
      answer: 'For an 800 sq m village abadi plot in Greater Noida, the maximum ground coverage is 10% [1].\n\nDetails: the 501-1000 square metre row applies [1].',
      passages: [{ text: GNIDA_PAGE, values: 'Maximum permissible ground coverage 70%', matchedRow: '501-1000 square metre 70%' }],
    },
    keep: ['800'],
    flag: ['10'],
  },
  {
    // The same item answered right: 70% stays.
    id: 'gnida-abadi-coverage-right',
    input: {
      question: 'Greater Noida village abadi, 800 sq m plot: maximum ground coverage?',
      answer: 'For an 800 sq m village abadi plot in Greater Noida, the maximum ground coverage is 70% [1].',
      passages: [{ text: GNIDA_PAGE, values: 'Maximum permissible ground coverage 70%', matchedRow: '501-1000 square metre 70%' }],
    },
    keep: ['800', '70'],
    flag: [],
  },
  {
    // Diagnosis #40 style: a sum of two printed figures (7 m + 3 m = 10 m) was blanked by v1.
    id: 'derived-sum',
    input: {
      question: 'Total of front and rear setback for a 300 sq m residential plot in Dehradun?',
      answer: '**The answer**\nThe front setback is 7 m and the rear setback is 3 m [1], so together 7 m + 3 m = 10 m [1].',
      passages: [{ text: 'Residential 250-500 sq m: front 7.0 m, rear 3.0 m, side 2.0 m.', values: 'Front 7.0 m, Rear 3.0 m, Side 2.0 m' }],
    },
    keep: ['7', '3', '10'],
    flag: [],
  },
  {
    // Diagnosis #53 style: Goa SPC prints FAR as 300 under a "FAR (x100)" header; 3.0 and "300" are both the printed value.
    id: 'far-printed-x100',
    input: {
      question: 'FAR for a commercial plot in the Goa SPC zone?',
      answer: 'In the Goa SPC zone the FAR is 300, that is 3.0 [1].',
      passages: [{ text: 'Zone | Coverage % | FAR (x100). C1 commercial 60 300.' }],
    },
    keep: ['300', '3.0'],
    flag: [],
  },
  {
    // Clause numbers and years are not figures.
    id: 'clause-and-year',
    input: {
      question: 'Which clause gives the basement height under the GNIDA 2010 regulations?',
      answer: 'Under clause 27.3.1 of the GNIDA Building Regulation 2010, the basement height is at least 2.4 m and at most 4.0 m [1].',
      passages: [{ text: 'The internal height of the basement (floor to ceiling) shall be minimum 2.4 metres and maximum 4.0 metres.' }],
    },
    keep: ['2.4', '4.0'],
    flag: [],
  },
  {
    // Wrong row on the right page: the 75% of the upto-500 row given for an 800 sq m plot.
    id: 'right-page-wrong-row',
    input: {
      question: 'Greater Noida village abadi, 800 sq m plot: maximum ground coverage?',
      answer: 'The maximum ground coverage for an 800 sq m abadi plot is 75% [1].',
      passages: [{ text: GNIDA_PAGE, values: 'Maximum permissible ground coverage 70%', matchedRow: '501-1000 square metre 70%' }],
    },
    keep: ['800'],
    flag: ['75'],
  },
]
