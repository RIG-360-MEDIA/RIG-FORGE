import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { BYLAWS_MAX_FILES } from '@/lib/nas/bylaws-crawl'

// Gap A13: the stale sweep listed the bylaws folder with its own 2,000-file
// cap while the backfill used 5,000, so past 2,000 files the sweep's listing
// was never complete and nothing deleted was ever pruned. One cap now.
test('stale sweep uses the backfill cap for the bylaws folder', () => {
  assert.equal(BYLAWS_MAX_FILES, Number(process.env.BYLAWS_MAX_FILES ?? 5000))
  const src = readFileSync('app/api/cron/rag-stale-sweep/route.ts', 'utf8')
  assert.match(src, /import \{[^}]*BYLAWS_MAX_FILES[^}]*\} from '@\/lib\/nas\/bylaws-crawl'/)
  assert.doesNotMatch(src, /const BYLAWS_MAX_FILES\s*=/)
})
