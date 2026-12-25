/**
 * "This figure is wrong" reaches a person: every active admin of the firm gets a
 * notice in the app. The same words work in team chat and WhatsApp, which have
 * no button.
 */
import { prisma } from '@/lib/db'
import { runWithOrg } from '@/lib/tenant-context'

const REPORT = /\b(?:(?:this|that) (?:figure|number|answer) is (?:wrong|not (?:right|correct))|wrong (?:figure|number|answer)|(?:figure|number|answer|jawab) (?:galat|ghalat) hai)\b|(?:आंकड़ा|जवाब|संख्या) गलत है/i

export const isWrongReport = (text: string): boolean => text.length <= 300 && REPORT.test(text)

export const REPORTED = 'Thank you. I have told the admins that this figure looks wrong; they will check it. Until then, rely on the page of the paper, not on my figure.'

export interface WrongReport {
  organizationId: string
  userId: string
  /** What was asked or answered, so the admin can find it. */
  about: string
}

const short = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 300)

/** True: at least one admin was told. */
export async function tellAdmins(report: WrongReport): Promise<boolean> {
  return runWithOrg(report.organizationId, async () => {
    const [who, admins] = await Promise.all([
      prisma.user.findFirst({ where: { id: report.userId }, select: { name: true } }),
      prisma.user.findMany({ where: { isActive: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, OR: [{ customRoleId: null }, { customRole: { isExternal: false } }] }, select: { id: true } }),
    ])
    if (admins.length === 0) return false
    await prisma.notification.createMany({
      data: admins.map((admin) => ({ userId: admin.id, type: 'ADMIN_MESSAGE' as const, title: 'A figure was reported as wrong', body: `${who?.name ?? 'Somebody'}: ${short(report.about)}` })),
    })
    return true
  })
}
