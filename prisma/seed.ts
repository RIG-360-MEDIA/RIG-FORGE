import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

import { readSeedLogin } from '../scripts/lib/seed-login'

/**
 * First admin for a fresh database.
 *   SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... pnpm tsx prisma/seed.ts
 * The password is never written in code; it must be changed at first sign-in.
 */
const prisma = new PrismaClient()

async function main(): Promise<void> {
  const { email, password } = readSeedLogin(process.env, 'SEED_ADMIN')
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      name: process.env.SEED_ADMIN_NAME?.trim() || 'Admin',
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role: 'ADMIN',
      mustChangePassword: true,
    },
  })
  console.log(`Admin ready: ${email}`)
}

main()
  .catch((e) => { console.error('Seed failed:', e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(() => void prisma.$disconnect())
