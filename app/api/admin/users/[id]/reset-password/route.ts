import { type NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'

import { prisma } from '@/lib/db'
import { hashPassword } from '@/lib/auth'
import { authenticateCapable } from '@/lib/authz'
import { can } from '@/lib/permissions'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { encryptSecret } from '@/lib/secret-box'
import { recordAdminAction } from '@/lib/audit/admin-audit'

function generateSecurePassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghjkmnpqrstuvwxyz'
  const digits = '23456789'
  const symbols = '#$!@%&'
  const all = upper + lower + digits + symbols
  const bytes = crypto.randomBytes(16)
  let password = ''
  password += upper[bytes[0] % upper.length]
  password += lower[bytes[1] % lower.length]
  password += digits[bytes[2] % digits.length]
  password += symbols[bytes[3] % symbols.length]
  for (let i = 4; i < 16; i++) {
    password += all[bytes[i] % all.length]
  }
  return password.split('').sort(() => (crypto.randomBytes(1)[0] ?? 128) / 256 - 0.5).join('')
}

// ─── POST /api/admin/users/[id]/reset-password ───────────────────────────────
// Generates a new temp password for the target user and sets mustChangePassword=true.
//
// Access rules:
//  SUPER_ADMIN → can reset any user's password (ADMIN or EMPLOYEE)
//  ADMIN       → can only reset EMPLOYEE passwords (not other ADMINs)
//  Others      → 403

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  try {
    const caller = await authenticateCapable(request)
    if (!caller || !can(caller.capabilities, 'members.reset_password')) return errorResponse('Admin access required', 403)

    const { id: targetId } = params
    if (!targetId) return errorResponse('User ID is required', 400)

    // Fetch target user
    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    })
    if (!target) return errorResponse('User not found', 404)
    if (!target.isActive) return errorResponse('Cannot reset password for deactivated user', 400)

    // ── Access control ────────────────────────────────────────────────────────
    // SUPER_ADMIN cannot have their password reset by anyone via this route
    if (target.role === 'SUPER_ADMIN') {
      return errorResponse('Super Admin password cannot be reset via this route', 403)
    }
    // Only a SUPER_ADMIN may reset an ADMIN's password. This used to check for
    // caller.role === 'ADMIN' only, so an EMPLOYEE given the "Reset passwords"
    // capability through a custom role could reset an admin's password, read
    // the temporary one and sign in as that admin.
    if (target.role === 'ADMIN' && caller.role !== 'SUPER_ADMIN') {
      return errorResponse('Only a Super Admin can reset an admin password', 403)
    }

    const newTempPassword = generateSecurePassword()
    const passwordHash = await hashPassword(newTempPassword)

    await prisma.user.update({
      where: { id: targetId },
      data: {
        passwordHash,
        tempPassword: encryptSecret(newTempPassword),  // encrypted at rest
        mustChangePassword: true,
      },
    })

    await recordAdminAction({ actorId: caller.userId, action: 'user.password_reset', targetType: 'user', targetId, summary: `${target.name}: password reset to a temporary one` })
    return successResponse({ temporaryPassword: newTempPassword })
  } catch (error) {
    console.error('[POST /api/admin/users/[id]/reset-password]', error)
    return errorResponse('Server error', 500)
  }
}
