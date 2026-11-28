/**
 * Fixture users and data, seeded into the sandbox by global-setup.ts.
 *
 * Two companies, so tenancy can be checked: "rig360" (RIG 360) and "trijya"
 * (Trijya Design Studio). Each has the same cast of users. Emails end in
 * .suite.test so they never collide with real or other sandbox accounts, and
 * the password is a test-only value that exists only in the sandbox.
 */
import fs from 'node:fs'

import { STATE_FILE } from './env'

export const SUITE_PASSWORD = 'SuiteTest#2026'
export const ORGS = ['rig360', 'trijya'] as const
export type Org = (typeof ORGS)[number]

export const PERSONAS = ['super', 'admin', 'lead', 'emp', 'outsider', 'client', 'inactive', 'newbie', 'pending', 'locked', 'spare'] as const
export type Persona = (typeof PERSONAS)[number]

export const emailOf = (org: Org, who: Persona) => `${who}@${org}.suite.test`

export interface OrgFixtures {
  users: Record<Persona, { id: string; email: string; name: string }>
  clientRoleId: string
  /** Lead = org.lead; members = lead, emp, client. */
  project: { id: string; name: string; taskId: string; ticketId: string }
  /** Only the admin is a member; emp/outsider/client are not. */
  privateProject: { id: string; name: string; taskId: string }
}

export interface Fixtures {
  stamp: string
  orgs: Record<Org, OrgFixtures>
}

let cached: Fixtures | null = null
export function fixtures(): Fixtures {
  if (!cached) cached = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Fixtures
  return cached
}
export const fx = (org: Org = 'rig360') => fixtures().orgs[org]

/** A short unique tag for names created by one test. */
export const tag = (label = 'x') => `ZT ${label} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
