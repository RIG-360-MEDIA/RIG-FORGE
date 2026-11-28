/**
 * Seeds the sandbox with the suite's companies, users and projects, then waits
 * for the server. Idempotent: users are upserted and their passwords reset on
 * every run; projects are reused by name.
 */
import fs from 'node:fs'

import bcrypt from 'bcryptjs'

import { BASE_URL, SCHEMA, STATE_DIR, STATE_FILE, assertSafeTarget } from './env'
import { closeDb, db } from './db'
import { ORGS, PERSONAS, SUITE_PASSWORD, emailOf, type Fixtures, type Org, type OrgFixtures, type Persona } from './fixtures'

const ORG_NAMES: Record<Org, string> = { rig360: 'RIG 360 (suite sandbox)', trijya: 'Trijya Design Studio (suite sandbox)' }
const NAMES: Record<Persona, string> = {
  super: 'Suite Super', admin: 'Suite Admin', lead: 'Suite Lead', emp: 'Suite Employee', outsider: 'Suite Outsider',
  client: 'Suite Client', inactive: 'Suite Inactive', newbie: 'Suite Newbie', pending: 'Suite Pending', locked: 'Suite Locked', spare: 'Suite Spare',
}
const ROLE: Record<Persona, 'SUPER_ADMIN' | 'ADMIN' | 'EMPLOYEE'> = {
  super: 'SUPER_ADMIN', admin: 'ADMIN', lead: 'EMPLOYEE', emp: 'EMPLOYEE', outsider: 'EMPLOYEE',
  client: 'EMPLOYEE', inactive: 'EMPLOYEE', newbie: 'EMPLOYEE', pending: 'EMPLOYEE', locked: 'EMPLOYEE', spare: 'EMPLOYEE',
}

async function waitForServer(): Promise<void> {
  const until = Date.now() + 180_000
  let last = ''
  while (Date.now() < until) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`)
      if (r.status < 500) return
      last = `HTTP ${r.status}`
    } catch (e) {
      last = (e as Error).message
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  throw new Error(`Server at ${BASE_URL} did not come up (${last}). Start it with tests/suite/scripts/sandbox-server.mjs.`)
}

async function seedOrg(org: Org, hash: string): Promise<OrgFixtures> {
  const p = db()
  await p.organization.upsert({
    where: { id: org },
    update: {},
    create: { id: org, name: ORG_NAMES[org], slug: `${org}-suite` },
  })

  const role = await p.customRole.upsert({
    where: { organizationId_name: { organizationId: org, name: 'Suite Client' } },
    update: { isExternal: true, isActive: true, permissions: [] },
    create: { organizationId: org, name: 'Suite Client', baseRole: 'EMPLOYEE', permissions: [], isExternal: true },
  })

  const users = {} as OrgFixtures['users']
  for (const who of PERSONAS) {
    const email = emailOf(org, who)
    const data = {
      organizationId: org,
      name: `${NAMES[who]} ${org === 'trijya' ? 'T' : 'R'}`,
      role: ROLE[who],
      passwordHash: hash,
      isActive: who !== 'inactive',
      isOnboarding: who === 'pending',
      mustChangePassword: who === 'newbie',
      tempPassword: who === 'newbie' ? SUITE_PASSWORD : null,
      customRoleId: who === 'client' ? role.id : null,
    }
    const u = await p.user.upsert({ where: { email }, update: data, create: { ...data, email } })
    users[who] = { id: u.id, email, name: u.name }
  }

  const ensureProject = async (name: string, memberIds: string[], leadId: string | null) => {
    let proj = await p.project.findFirst({ where: { organizationId: org, name, isActive: true } })
    if (!proj) {
      proj = await p.project.create({
        data: { organizationId: org, name, status: 'ACTIVE', priority: 'MEDIUM', leadId, description: 'Suite fixture project' },
      })
      await p.projectThread.create({ data: { organizationId: org, projectId: proj.id } }).catch(() => undefined)
    }
    for (const userId of memberIds) {
      await p.projectMember.upsert({
        where: { userId_projectId: { userId, projectId: proj.id } },
        update: {},
        create: { organizationId: org, userId, projectId: proj.id },
      })
    }
    let task = await p.task.findFirst({ where: { organizationId: org, projectId: proj.id, title: 'Suite fixture task' } })
    if (!task) {
      task = await p.task.create({
        data: { organizationId: org, projectId: proj.id, title: 'Suite fixture task', status: 'TODO', priority: 'MEDIUM', assigneeId: memberIds[1] ?? null },
      })
    }
    return { proj, task }
  }

  const main = await ensureProject(`Suite Fixture ${org}`, [users.lead.id, users.emp.id, users.client.id], users.lead.id)
  const priv = await ensureProject(`Suite Private ${org}`, [users.admin.id], users.admin.id)

  let ticket = await p.ticket.findFirst({ where: { organizationId: org, projectId: main.proj.id, title: 'Suite fixture ticket' } })
  if (!ticket) {
    ticket = await p.ticket.create({
      data: { organizationId: org, projectId: main.proj.id, raisedById: users.emp.id, title: 'Suite fixture ticket', description: 'Seeded by the test suite' },
    })
  }

  return {
    users,
    clientRoleId: role.id,
    project: { id: main.proj.id, name: main.proj.name, taskId: main.task.id, ticketId: ticket.id },
    privateProject: { id: priv.proj.id, name: priv.proj.name, taskId: priv.task.id },
  }
}

export default async function globalSetup(): Promise<void> {
  assertSafeTarget()
  console.log(`[suite] server ${BASE_URL}, sandbox schema ${SCHEMA}`)
  await waitForServer()
  const hash = await bcrypt.hash(SUITE_PASSWORD, 10)
  const orgs = {} as Fixtures['orgs']
  for (const org of ORGS) orgs[org] = await seedOrg(org, hash)
  await closeDb()
  fs.mkdirSync(STATE_DIR, { recursive: true })
  const state: Fixtures = { stamp: Date.now().toString(36), orgs }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  console.log('[suite] fixtures ready for rig360 and trijya')
}
