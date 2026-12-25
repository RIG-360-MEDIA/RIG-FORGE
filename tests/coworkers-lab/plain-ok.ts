/**
 * A failed `assert.ok` without words makes Node read the source to build its message. On these long one-line files that
 * never ends, so a plain fault looks like a hang. Here it fails at once and says where.
 */
import assert from 'node:assert/strict'

const real = assert.ok
assert.ok = ((value: unknown, message?: string | Error) => real(value, message ?? new Error('this check failed'))) as typeof assert.ok
