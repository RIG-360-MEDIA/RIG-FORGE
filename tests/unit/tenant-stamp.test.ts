// Rows created inside another write must carry the caller's company, not the "rig360" column default.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'

import { TENANT_MODELS } from '../../lib/db'
import { makeNestedStamper, relationMap } from '../../lib/tenant-stamp'

const stamp = makeNestedStamper(relationMap(Prisma.dmmf.datamodel), TENANT_MODELS)

test('every table with a company column is company-filtered', () => {
  const missing = Prisma.dmmf.datamodel.models
    .filter((m) => m.fields.some((f) => f.name === 'organizationId') && !TENANT_MODELS.has(m.name))
    .map((m) => m.name)
  assert.deepEqual(missing, [])
})

test('Forgie-style project create: members and thread get the company', () => {
  const data = { name: 'P', members: { create: [{ userId: 'a' }, { userId: 'b' }] }, thread: { create: {} } }
  const before = structuredClone(data)
  assert.deepEqual(stamp('Project', data, 'firmB'), {
    name: 'P',
    members: { create: [{ userId: 'a', organizationId: 'firmB' }, { userId: 'b', organizationId: 'firmB' }] },
    thread: { create: { organizationId: 'firmB' } },
  })
  assert.deepEqual(data, before, 'input is not mutated')
})

test('a company given by the caller is kept', () => {
  const out = stamp('Project', { members: { create: { userId: 'a', organizationId: 'firmA' } } }, 'firmB')
  assert.deepEqual(out, { members: { create: { userId: 'a', organizationId: 'firmA' } } })
})

test('createMany, connectOrCreate, upsert and deeper levels', () => {
  const out = stamp('Project', {
    members: {
      createMany: { data: [{ userId: 'a' }] },
      connectOrCreate: { where: { id: 'x' }, create: { userId: 'b' } },
      upsert: { where: { id: 'y' }, create: { userId: 'c' }, update: { userId: 'c' } },
    },
    tasks: { create: { title: 'T', thread: { create: {} } } },
  }, 'firmB') as Record<string, Record<string, unknown>>
  assert.deepEqual(out.members.createMany, { data: [{ userId: 'a', organizationId: 'firmB' }] })
  assert.deepEqual(out.members.connectOrCreate, { where: { id: 'x' }, create: { userId: 'b', organizationId: 'firmB' } })
  assert.deepEqual(out.members.upsert, { where: { id: 'y' }, create: { userId: 'c', organizationId: 'firmB' }, update: { userId: 'c' } })
  assert.deepEqual(out.tasks.create, { title: 'T', organizationId: 'firmB', thread: { create: { organizationId: 'firmB' } } })
})

test('connect, dates and plain JSON are left alone', () => {
  const deadline = new Date()
  const data = { deadline, links: [{ url: 'x' }], lead: { connect: { id: 'u' } } }
  assert.deepEqual(stamp('Project', data, 'firmB'), data)
})
