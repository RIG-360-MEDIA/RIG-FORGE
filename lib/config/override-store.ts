/**
 * Database side of the kill-switch (plan ST0.02.06): FlagOverride (current
 * set) and FlagOverrideAudit (append-only), from
 * prisma/manual/2026-12-15-flag-override.sql. Also registers the process-wide
 * override cache used by runtimeFlag() and /api/config-status.
 */
import { prisma } from '@/lib/db'

import { killSwitchEnabled, OverrideCache, setProcessOverrideCache, type OverrideAuditEntry, type OverrideRow, type OverrideStore } from './overrides'

const json = (v: unknown) => JSON.parse(JSON.stringify(v ?? null))

function auditData(a: OverrideAuditEntry) {
  return {
    action: a.action, setBy: a.setBy, reason: a.reason, preset: a.preset,
    before: json(a.before), after: json(a.after), allowed: a.allowed, refusal: a.refusal,
    codeTreeHash: a.codeTreeHash, configHash: a.configHash, services: json(a.services),
  }
}

export const prismaOverrideStore: OverrideStore = {
  async list(): Promise<OverrideRow[]> {
    const rows = await prisma.flagOverride.findMany({ orderBy: { name: 'asc' } })
    return rows.map((r) => ({ name: r.name, value: r.value, setBy: r.setBy, setAt: r.setAt, reason: r.reason }))
  },
  async replace(next, meta, audit) {
    await prisma.$transaction(async (tx) => {
      await tx.flagOverride.deleteMany({ where: { name: { notIn: Object.keys(next) } } })
      for (const [name, value] of Object.entries(next)) {
        await tx.flagOverride.upsert({
          where: { name },
          create: { name, value, setBy: meta.setBy, setAt: meta.at, reason: meta.reason },
          update: { value, setBy: meta.setBy, setAt: meta.at, reason: meta.reason },
        })
      }
      await tx.flagOverrideAudit.create({ data: auditData(audit) })
    })
  },
  async audit(entry) {
    await prisma.flagOverrideAudit.create({ data: auditData(entry) })
  },
}

export const overrideCache = new OverrideCache(
  async () => Object.fromEntries((await prismaOverrideStore.list()).map((r) => [r.name, r.value])),
  undefined,
  () => killSwitchEnabled(),
)
setProcessOverrideCache(overrideCache)
