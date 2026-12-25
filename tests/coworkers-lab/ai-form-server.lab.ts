// The half with the browsers for A and B of ai-form.lab.ts. Without a worker it ends after three minutes.
import './plain-ok'
import { test } from 'node:test'

import { stand } from './ai-form-stand'

test('the made-up site and the browsers stand ready for a worker elsewhere', { timeout: 3 * 3_600_000 }, () => stand('made'))
