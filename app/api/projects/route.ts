import { type NextRequest } from 'next/server'

import { Prisma } from '@prisma/client'

import { prisma } from '@/lib/db'
import { getOrgId } from '@/lib/tenant-context'
import { getTokenFromCookies, verifyToken } from '@/lib/auth'
import { tokenCan } from '@/lib/permissions'
import { successResponse, errorResponse } from '@/lib/api-helpers'
import { cursorParam } from '@/lib/query'
import {
  fetchProjectDetail,
  fetchProjectSummary,
  validateProjectLinks,
  PROJECT_STATUSES,
  PROJECT_PRIORITIES,
} from '@/lib/projects'
import type { ProjectSummary, PaginatedResponse, ApiResponse, ProjectDetail, ProjectLink } from '@/lib/types'

// ─── GET /api/projects ────────────────────────────────────────────────────────

export async function GET(
  request: NextRequest,
): Promise<ReturnType<typeof successResponse<PaginatedResponse<ProjectSummary>>> | ReturnType<typeof errorResponse>> {
  try {
    // ── 1. Auth ───────────────────────────────────────────────────────────────
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    // ── 2. Query params ───────────────────────────────────────────────────────
    const { searchParams } = request.nextUrl
    // A non-numeric limit parsed to NaN and reached Prisma as `take: NaN` (500).
    const parsedLimit = parseInt(searchParams.get('limit') ?? '20', 10)
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 20
    const cursor = cursorParam(searchParams.get('cursor'))
    const search = searchParams.get('search')?.trim() ?? ''
    const status = searchParams.get('status') ?? ''
    const priority = searchParams.get('priority') ?? ''
    // Unknown enum values used to be cast straight into the where clause and
    // made Prisma throw (500). Reject them up front.
    if (status && !(PROJECT_STATUSES as readonly string[]).includes(status)) {
      return errorResponse('status is invalid', 400)
    }
    if (priority && !(PROJECT_PRIORITIES as readonly string[]).includes(priority)) {
      return errorResponse('priority is invalid', 400)
    }
    const clientId = searchParams.get('clientId') ?? ''
    const sort = searchParams.get('sort') ?? 'recent'

    // Allowlisted sorts — never interpolate a raw param into orderBy.
    // `client` sorts by the related client's name; projects with no client sort
    // last (Postgres puts NULLs last on ASC by default), which is what we want.
    //
    // Every entry ends with `id` as a tiebreaker. This list is cursor-paginated,
    // and a non-unique sort key (name/client/deadline all repeat) leaves ties in
    // an arbitrary order between queries — which makes the cursor skip or repeat
    // rows across pages. The id keeps the ordering total and therefore stable.
    const ORDER_BY: Record<string, Prisma.ProjectOrderByWithRelationInput[]> = {
      recent: [{ createdAt: 'desc' }, { id: 'asc' }],
      name: [{ name: 'asc' }, { id: 'asc' }],
      client: [{ client: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
      deadline: [{ deadline: 'asc' }, { id: 'asc' }],
    }
    const orderBy = ORDER_BY[sort] ?? ORDER_BY.recent

    // ── 3. Build where clause ─────────────────────────────────────────────────
    // ADMIN: all active projects
    // EMPLOYEE: only projects where they have a ProjectMember record
    const where: Prisma.ProjectWhereInput = {
      isActive: true,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ],
      }),
      ...(status && { status: status as never }),
      ...(priority && { priority: priority as never }),
      ...(clientId && { clientId }),
      // External/client users are ALWAYS limited to projects they're a member of,
      // regardless of any capability — they only see what admins add them to.
      ...((payload.isExternal || !tokenCan(payload, 'projects.view_all')) && {
        members: { some: { userId: payload.userId } },
      }),
    }

    // ── 4. Count total (unaffected by cursor) ─────────────────────────────────
    const total = await prisma.project.count({ where })

    // ── 5. Fetch page ─────────────────────────────────────────────────────────
    const projects = await prisma.project.findMany({
      where,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      take: limit + 1,
      orderBy,
      include: {
        client: { select: { id: true, name: true } },
        tasks: {
          where: { isActive: true },
          select: { status: true },
        },
        members: {
          take: 5,
          orderBy: { joinedAt: 'asc' },
          select: {
            user: {
              select: { id: true, name: true, avatarUrl: true, role: true },
            },
          },
        },
        _count: { select: { members: true } },
        lead: { select: { name: true } },
      },
    })

    // ── 6. Determine next cursor ───────────────────────────────────────────────
    const hasMore = projects.length > limit
    const page = hasMore ? projects.slice(0, limit) : projects
    const nextCursor = hasMore ? (page[page.length - 1]?.id ?? null) : null

    // ── 7. Map to ProjectSummary ───────────────────────────────────────────────
    const items: ProjectSummary[] = page.map((p) => {
      const totalTasks = p.tasks.length
      const doneTasks = p.tasks.filter((t) => t.status === 'DONE').length
      const rawLinks = p.links
      const links: ProjectLink[] = Array.isArray(rawLinks)
        ? (rawLinks as unknown as ProjectLink[])
        : []
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        status: p.status,
        priority: p.priority,
        deadline: p.deadline,
        leadId: p.leadId,
        leadName: p.lead?.name ?? null,
        clientId: p.clientId,
        clientName: p.client?.name ?? null,
        siteLocation: p.siteLocation,
        links,
        totalTasks,
        doneTasks,
        memberCount: p._count.members,
        members: p.members.map((m) => ({
          id: m.user.id,
          name: m.user.name,
          avatarUrl: m.user.avatarUrl,
          role: m.user.role,
        })),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }
    })

    const data: PaginatedResponse<ProjectSummary> = { items, nextCursor, total }
    return successResponse(data)
  } catch (error) {
    console.error('[GET /api/projects]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
}

// ─── POST /api/projects ───────────────────────────────────────────────────────

export async function POST(
  request: NextRequest,
): Promise<ReturnType<typeof successResponse<ProjectDetail>> | ReturnType<typeof errorResponse>> {
  try {
    // ── 1. Auth — admin only ──────────────────────────────────────────────────
    const token = getTokenFromCookies(request)
    if (!token) return errorResponse('Authentication required', 401)

    const payload = verifyToken(token)
    if (!payload) return errorResponse('Invalid or expired session', 401)

    if (!tokenCan(payload, 'projects.manage')) return errorResponse('Admin access required', 403)

    // ── 2. Parse body ─────────────────────────────────────────────────────────
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return errorResponse('Request body must be valid JSON', 400)
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse('Request body must be a JSON object', 400)
    }

    const { name, description, status, priority, deadline, leadId, links, clientId, siteLocation, memberIds } =
      body as Record<string, unknown>

    // ── 3. Validate required fields ───────────────────────────────────────────
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return errorResponse('name is required', 400)
    }
    if (name.length > 100) {
      return errorResponse('name must not exceed 100 characters', 400)
    }
    if (typeof description === 'string' && description.length > 500) {
      return errorResponse('description must not exceed 500 characters', 400)
    }

    // Reject HTML/script tags in name and description (BUG-002)
    const HTML_TAG_RE = /<[^>]+>/i
    if (HTML_TAG_RE.test(name)) {
      return errorResponse('Project name must not contain HTML or script tags', 400)
    }
    if (typeof description === 'string' && HTML_TAG_RE.test(description)) {
      return errorResponse('Project description must not contain HTML or script tags', 400)
    }

    if (!leadId || typeof leadId !== 'string' || leadId.trim().length === 0) {
      return errorResponse('leadId is required', 400)
    }

    // Verify lead user exists
    const leadUser = await prisma.user.findUnique({
      where: { id: leadId, isActive: true },
      select: { id: true },
    })
    if (!leadUser) return errorResponse('leadId must reference a valid active user', 400)

    // A value that is given but not a valid enum is a client bug; silently
    // swapping in the default hid it. Only an absent value gets the default.
    const hasStatus = status !== undefined && status !== null && status !== ''
    if (hasStatus && (typeof status !== 'string' || !(PROJECT_STATUSES as readonly string[]).includes(status))) {
      return errorResponse('status is invalid', 400)
    }
    const resolvedStatus = hasStatus ? (status as string) : 'ACTIVE'

    const hasPriority = priority !== undefined && priority !== null && priority !== ''
    if (hasPriority && (typeof priority !== 'string' || !(PROJECT_PRIORITIES as readonly string[]).includes(priority))) {
      return errorResponse('priority is invalid', 400)
    }
    const resolvedPriority = hasPriority ? (priority as string) : 'MEDIUM'

    let resolvedDeadline: Date | null = null
    if (deadline !== undefined && deadline !== null && deadline !== '') {
      if (typeof deadline !== 'string') {
        return errorResponse('deadline must be a valid ISO date string', 400)
      }
      resolvedDeadline = new Date(deadline)
      if (isNaN(resolvedDeadline.getTime())) {
        return errorResponse('deadline must be a valid ISO date string', 400)
      }
    }

    // Validate links (optional, max 5, http(s) only)
    let resolvedLinks: ProjectLink[] = []
    if (links !== undefined) {
      const checked = validateProjectLinks(links)
      if ('error' in checked) return errorResponse(checked.error, 400)
      resolvedLinks = checked.links
    }

    // ── Client (optional) ─────────────────────────────────────────────────────
    // Verify it exists AND is visible under the caller's org. findFirst goes
    // through the org-scope extension (lib/db.ts), unlike findUnique — so this
    // also stops one tenant attaching a project to another tenant's client.
    let resolvedClientId: string | null = null
    if (clientId !== undefined && clientId !== null && clientId !== '') {
      if (typeof clientId !== 'string') {
        return errorResponse('clientId must be a string', 400)
      }
      const client = await prisma.client.findFirst({
        where: { id: clientId, isActive: true },
        select: { id: true },
      })
      if (!client) return errorResponse('clientId must reference a valid client', 400)
      resolvedClientId = client.id
    }

    // ── Site location (optional) ──────────────────────────────────────────────
    let resolvedSiteLocation: string | null = null
    if (siteLocation !== undefined && siteLocation !== null && siteLocation !== '') {
      if (typeof siteLocation !== 'string') {
        return errorResponse('siteLocation must be a string', 400)
      }
      if (siteLocation.length > 200) {
        return errorResponse('siteLocation must not exceed 200 characters', 400)
      }
      if (HTML_TAG_RE.test(siteLocation)) {
        return errorResponse('Site location must not contain HTML or script tags', 400)
      }
      resolvedSiteLocation = siteLocation.trim()
    }

    // ── Extra members (optional) ──────────────────────────────────────────────
    // The create modal has always sent `memberIds`, but this route used to drop
    // it on the floor — every project was created with the lead as its only
    // member and the picker's selections vanished silently. Validate them here
    // and create the memberships alongside the lead's.
    let extraMemberIds: string[] = []
    if (memberIds !== undefined && memberIds !== null) {
      if (!Array.isArray(memberIds)) {
        return errorResponse('memberIds must be an array', 400)
      }
      if (memberIds.some((m) => typeof m !== 'string')) {
        return errorResponse('memberIds must be an array of user ids', 400)
      }
      // Dedupe, and drop the lead — they're added below and ProjectMember is
      // @@unique([userId, projectId]), so including them twice would throw.
      const unique = [...new Set((memberIds as string[]).map((m) => m.trim()).filter(Boolean))]
        .filter((id) => id !== leadId.trim())

      if (unique.length > 0) {
        // findMany runs through the org-scope extension (lib/db.ts), so this
        // also prevents attaching a user from another tenant.
        const found = await prisma.user.findMany({
          where: { id: { in: unique }, isActive: true },
          select: { id: true },
        })
        if (found.length !== unique.length) {
          return errorResponse('memberIds must reference valid active users', 400)
        }
        extraMemberIds = found.map((u) => u.id)
      }
    }

    // ── 4. Create project + auto-add lead as member + create ProjectThread ────
    const project = await prisma.project.create({
      data: {
        name: name.trim(),
        description: typeof description === 'string' ? description.trim() : null,
        status: resolvedStatus as never,
        priority: resolvedPriority as never,
        deadline: resolvedDeadline,
        leadId: leadId.trim(),
        clientId: resolvedClientId,
        siteLocation: resolvedSiteLocation,
        links: resolvedLinks as never,
        // NOTE: nested creates are NOT touched by the org-scope extension
        // (lib/db.ts only injects organizationId on top-level ops). Without an
        // explicit value they fall back to the column default ("rig360"), which
        // mis-stamps every non-rig360 tenant's lead membership + thread. Stamp
        // them with the caller's org so scoped reads (counts, lists, assignee
        // dropdowns) see them.
        members: {
          create: [
            { userId: leadId.trim(), organizationId: getOrgId() },
            ...extraMemberIds.map((userId) => ({ userId, organizationId: getOrgId() })),
          ],
        },
        thread: {
          create: { organizationId: getOrgId() },
        },
      },
    })

    // ── 5. Return full ProjectDetail ──────────────────────────────────────────
    const detail = await fetchProjectDetail(project.id)
    if (!detail) return errorResponse('Failed to retrieve created project', 500)

    return successResponse(detail, 201)
  } catch (error) {
    console.error('[POST /api/projects]', error)
    return errorResponse('An unexpected error occurred', 500)
  }
}
