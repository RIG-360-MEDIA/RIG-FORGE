import { prisma } from '@/lib/db'
import { customRoleKey } from '@/lib/nas/folder-policy'

const BASE_ROLES = ['SUPER_ADMIN', 'ADMIN', 'EMPLOYEE']

/** Roles a folder policy may name: the base roles and this company's custom roles. */
export async function policyRoles(): Promise<Array<{ key: string; label: string }>> {
  const custom = await prisma.customRole.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
  return [
    ...BASE_ROLES.map((r) => ({ key: r, label: r.replace('_', ' ') })),
    ...custom.map((c) => ({ key: customRoleKey(c.id), label: c.name })),
  ]
}
