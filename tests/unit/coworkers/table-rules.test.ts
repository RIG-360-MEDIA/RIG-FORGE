import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { TABLES } from '../../../lib/coworkers/tables'

test('what stays with the firm when a person leaves is decided one by one: whoever adds to it writes it here too', () => {
  const stays = Object.entries(TABLES).filter(([, t]) => t.person === 'firm').map(([name]) => name.replace('Coworker', '')).sort()
  assert.deepEqual(stays, ['Again', 'AutodeskFirm', 'Budget', 'Check', 'FirmCheck', 'FirmGone', 'Forgotten', 'Hold', 'Keep', 'KeptPage', 'Leaving', 'LookOver', 'Mark', 'Message', 'MicrosoftFirm', 'ModelChange', 'ModelKey', 'ModelUse', 'Opened', 'Problem', 'Program', 'Record', 'RigAccess', 'SkillUse'])
})
