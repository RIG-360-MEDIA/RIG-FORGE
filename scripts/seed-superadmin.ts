/**
 * Creates one company's Super Admin, or upgrades an existing account to it.
 *
 *   SUPERADMIN_EMAIL=... SUPERADMIN_PASSWORD=... SUPERADMIN_NAME="..." SUPERADMIN_ORG=<company id> \
 *     npx tsx scripts/seed-superadmin.ts
 *
 * The password comes from the environment only, is never printed, and must be
 * changed at first sign-in. An account that is already a Super Admin is left alone.
 */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

import { readSeedLogin } from './lib/seed-login'

const prisma = new PrismaClient()

async function main(): Promise<void> {
  const { email, password } = readSeedLogin(process.env, 'SUPERADMIN')
  const organizationId = process.env.SUPERADMIN_ORG?.trim()
  if (!organizationId) throw new Error('Set SUPERADMIN_ORG to the company id this Super Admin belongs to')
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } })
  if (!org) throw new Error(`No company with id "${organizationId}"`)

  const existing = await prisma.user.findUnique({ where: { email }, select: { role: true, organizationId: true } })
  if (existing && existing.organizationId !== organizationId) {
    throw new Error('That email belongs to an account in another company')
  }
  if (existing?.role === 'SUPER_ADMIN') {
    console.log('Super Admin already exists; nothing changed.')
    return
  }

  const access = {
    role: 'SUPER_ADMIN' as const,
    passwordHash: await bcrypt.hash(password, 12),
    mustChangePassword: true,
    tempPassword: null,
    isOnboarding: false,
    isActive: true,
  }
  if (existing) {
    await prisma.user.update({ where: { email }, data: access })
    console.log(`Upgraded to Super Admin: ${email}`)
    return
  }
  await prisma.user.create({
    data: { ...access, email, organizationId, name: process.env.SUPERADMIN_NAME?.trim() || 'Super Admin', currentStatus: 'NOT_WORKING' },
  })
  console.log(`Super Admin created: ${email}`)
}

main()
  .catch((e) => { console.error('Seed failed:', e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(() => void prisma.$disconnect())
