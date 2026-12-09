/**
 * Drawing register and transmittals: access and database. Admins see every
 * project's register; other staff see the registers of projects they belong
 * to or lead. External (client / supplier) accounts never do. Revisions,
 * transmittals and their items are append-only rows.
 */
import { Prisma } from '@prisma/client'
import { type NextRequest } from 'next/server'

import { errorResponse } from '@/lib/api-helpers'
import { getTokenFromCookies, isAdminRole, verifyToken } from '@/lib/auth'
import { authenticateActive } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { orgHasFeature } from '@/lib/org-features'
import { isMemberOfProject } from '@/lib/projects'

import { type ImportSheet } from './filename'
import { latestRevision, nextTransmittalNumber, sameRevision, type RevisionInput, type SheetInput, type TransmittalInput } from './rules'

export async function drawingsGuard(request: NextRequest, projectId: string):
  Promise<{ userId: string; project: { id: string; name: string; leadId: string | null } } | { response: Response }> {
  const token = getTokenFromCookies(request)
  const claims = token ? verifyToken(token) : null
  const caller = await authenticateActive(request)
  if (!claims || !caller) return { response: errorResponse('Authentication required', 401) }
  if (claims.isExternal) return { response: errorResponse('The drawing register is for the firm only', 403) }
  if (!orgHasFeature(claims.organizationId, 'drawings')) return { response: errorResponse('Not available for this company', 403) }
  const project = await prisma.project.findFirst({ where: { id: projectId, isActive: true }, select: { id: true, name: true, leadId: true } })
  if (!project) return { response: errorResponse('Project not found', 404) }
  if (!isAdminRole(caller.role) && project.leadId !== caller.userId && !(await isMemberOfProject(caller.userId, projectId))) {
    return { response: errorResponse('Only the project team can see its drawings', 403) }
  }
  return { userId: caller.userId, project }
}

export class DrawingError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

export async function loadRegister(projectId: string) {
  const [sheets, revisions, transmittals, items] = await Promise.all([
    prisma.drawingSheet.findMany({ where: { projectId }, orderBy: { number: 'asc' } }),
    prisma.drawingRevision.findMany({ where: { projectId }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.transmittal.findMany({ where: { projectId }, orderBy: [{ date: 'asc' }, { number: 'asc' }] }),
    prisma.transmittalItem.findMany({ where: { projectId } }),
  ])
  return { sheets, revisions, transmittals, items }
}

export async function createSheet(projectId: string, userId: string, v: SheetInput, first: RevisionInput | null) {
  try {
    return await prisma.$transaction(async (tx) => {
      const sheet = await tx.drawingSheet.create({ data: { projectId, ...v, currentRevision: first?.code ?? null, createdBy: userId, updatedBy: userId } })
      if (first) await tx.drawingRevision.create({ data: { projectId, sheetId: sheet.id, ...first, nasPath: v.nasPath, createdBy: userId } })
      return sheet
    })
  } catch (e) {
    if (isUnique(e)) throw new DrawingError(`Sheet ${v.number} is already in this register`, 409)
    throw e
  }
}

export async function updateSheet(projectId: string, sheetId: string, userId: string, v: SheetInput) {
  const had = await prisma.drawingSheet.findFirst({ where: { id: sheetId, projectId }, select: { id: true } })
  if (!had) return null
  try {
    return await prisma.drawingSheet.update({ where: { id: sheetId }, data: { ...v, updatedBy: userId } })
  } catch (e) {
    if (isUnique(e)) throw new DrawingError(`Sheet ${v.number} is already in this register`, 409)
    throw e
  }
}

/** Add a revision; the sheet's current revision becomes the newest one it has. */
export async function addRevision(projectId: string, sheetId: string, userId: string, v: RevisionInput, nasPath: string | null = null) {
  try {
    return await prisma.$transaction(async (tx) => {
      const sheet = await tx.drawingSheet.findFirst({ where: { id: sheetId, projectId }, select: { id: true } })
      if (!sheet) return null
      const rev = await tx.drawingRevision.create({ data: { projectId, sheetId, ...v, nasPath, createdBy: userId } })
      const all = await tx.drawingRevision.findMany({ where: { sheetId }, select: { sheetId: true, code: true, date: true } })
      await tx.drawingSheet.update({ where: { id: sheetId }, data: { currentRevision: latestRevision(all), updatedBy: userId } })
      return rev
    })
  } catch (e) {
    if (isUnique(e)) throw new DrawingError(`Revision ${v.code} already exists for this sheet`, 409)
    throw e
  }
}

/**
 * Record a transmittal. Every sheet must be in this project's register and
 * the revision sent must be one the register knows for it. Numbered T-001,
 * T-002 ... per project; a clash with a simultaneous one is retried.
 */
export async function createTransmittal(projectId: string, userId: string, v: TransmittalInput) {
  const ids = v.items.map((i) => i.sheetId)
  const [sheets, revs] = await Promise.all([
    prisma.drawingSheet.findMany({ where: { projectId, id: { in: ids } }, select: { id: true, number: true, currentRevision: true } }),
    prisma.drawingRevision.findMany({ where: { projectId, sheetId: { in: ids } }, select: { sheetId: true, code: true } }),
  ])
  const byId = new Map(sheets.map((s) => [s.id, s]))
  for (const it of v.items) {
    const s = byId.get(it.sheetId)
    if (!s) throw new DrawingError('A sheet is not in this project\'s register')
    const known = revs.some((r) => r.sheetId === it.sheetId && sameRevision(r.code, it.revision)) || (!!s.currentRevision && sameRevision(s.currentRevision, it.revision))
    if (!known) throw new DrawingError(`Sheet ${s.number} has no revision ${it.revision} in the register`)
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.transmittal.findMany({ where: { projectId }, select: { number: true } })
        const number = nextTransmittalNumber(existing.map((t) => t.number))
        const t = await tx.transmittal.create({ data: { projectId, number, date: v.date, toName: v.toName, toCompany: v.toCompany, purpose: v.purpose, note: v.note, createdBy: userId } })
        await tx.transmittalItem.createMany({ data: v.items.map((i) => ({ projectId, transmittalId: t.id, sheetId: i.sheetId, revision: i.revision })) })
        return t
      })
    } catch (e) {
      if (!isUnique(e) || attempt === 2) throw e
    }
  }
  throw new DrawingError('Could not number the transmittal', 500)
}

/** The recipient's acknowledgement date (the only change a transmittal takes). */
export async function acknowledgeTransmittal(projectId: string, transmittalId: string, on: Date | null) {
  const t = await prisma.transmittal.findFirst({ where: { id: transmittalId, projectId }, select: { id: true } })
  if (!t) return null
  return prisma.transmittal.update({ where: { id: transmittalId }, data: { acknowledgedOn: on } })
}

/**
 * Import parsed sheets: a new number becomes a sheet with its revision; a
 * known number gets the revision only when it is new. Nothing is overwritten.
 */
export async function importSheets(projectId: string, userId: string, sheets: readonly ImportSheet[], today: Date) {
  let created = 0, revisionsAdded = 0, unchanged = 0
  for (const s of sheets) {
    const date = s.revisionDate ? new Date(`${s.revisionDate}T00:00:00.000Z`) : today
    const description = `Imported from ${s.nasPath.split('/').pop()}${s.revisionDate ? '' : ' (no date in the name; dated the import day)'}`
    const have = await prisma.drawingSheet.findFirst({ where: { projectId, number: s.number }, select: { id: true } })
    if (!have) {
      await createSheet(projectId, userId, { number: s.number, title: s.title, discipline: s.discipline, status: 'wip', nasPath: s.nasPath }, { code: s.revision, date, description })
      created++
      continue
    }
    const dup = await prisma.drawingRevision.findFirst({ where: { sheetId: have.id, code: s.revision }, select: { id: true } })
    if (dup) { unchanged++; continue }
    await addRevision(projectId, have.id, userId, { code: s.revision, date, description }, s.nasPath)
    revisionsAdded++
  }
  return { created, revisionsAdded, unchanged }
}
