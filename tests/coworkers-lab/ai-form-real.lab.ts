// The half with the browsers for C of ai-form.lab.ts: alone it opens no page. Without a worker it ends after three minutes.
import './plain-ok'
import { test } from 'node:test'

import { stand } from './ai-form-stand'

test('the browser program as it is in use stands ready for a worker elsewhere', { timeout: 3 * 3_600_000 }, () => stand('real'))
