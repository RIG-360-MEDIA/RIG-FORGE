// Two firms in one real database: firm A must not see or change firm B's data.
// Needs a LOCAL database with the schema applied (CI migrations job); it writes
// and deletes its own rows.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'

const local = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '')
const opts = { skip: !local && 'no local DATABASE_URL' }
const stamp = Date.now().toString(36)
const A = `it-a-${stamp}`
const B = `it-b-${stamp}`
const phoneB = `+9190${String(Date.now()).slice(-8)}`

type Db = typeof import('../../lib/db')['prisma']
let prisma: Db
let runWithOrg: typeof import('../../lib/tenant-context')['runWithOrg']
const ids: Record<string, { admin: string; emp: string; project: string }> = {}

before(async () => {
  if (!local) return
  ;({ prisma } = await import('../../lib/db'))
  ;({ runWithOrg } = await import('../../lib/tenant-context'))
  const { createProject } = await import('../../lib/assistant/tools/projects')
  for (const org of [A, B]) {
    await prisma.organization.create({ data: { id: org, name: org, slug: org } })
    await runWithOrg(org, async () => {
      const mk = (who: string, role: 'ADMIN' | 'EMPLOYEE', whatsappNumber?: string) => prisma.user.create({
        data: { name: `${who} ${org}`, email: `${who}@${org}.test`, passwordHash: 'x', role, isOnboarding: false, whatsappNumber },
      })
      const admin = await mk('admin', 'ADMIN', org === B ? phoneB : undefined)
      const emp = await mk('emp', 'EMPLOYEE')
      // The Forgie path: it used to file members and thread under rig360.
      const project = await createProject({ userId: admin.id, role: 'ADMIN' }, { name: `Secret ${org}`, leadId: admin.id, memberIds: [emp.id] })
      ids[org] = { admin: admin.id, emp: emp.id, project: project.id }
    })
  }
})

after(async () => {
  if (!local) return
  for (const org of [A, B]) {
    await runWithOrg(org, async () => {
      await prisma.assistantMessage.deleteMany({})
      await prisma.assistantConversation.deleteMany({})
      await prisma.assistantUsage.deleteMany({})
      await prisma.projectThread.deleteMany({})
      await prisma.projectMember.deleteMany({})
      await prisma.project.deleteMany({})
      await prisma.user.deleteMany({})
    })
    await prisma.organization.delete({ where: { id: org } })
  }
  await prisma.$disconnect()
})

test('a project made through Forgie files its members and thread under its own firm', opts, async () => {
  const members = await prisma.$queryRaw<Array<{ org: string }>>`SELECT "organizationId" AS org FROM "ProjectMember" WHERE "projectId" = ${ids[B]!.project}`
  assert.deepEqual(members.map((m) => m.org), [B, B])
  const threads = await prisma.$queryRaw<Array<{ org: string }>>`SELECT "organizationId" AS org FROM "ProjectThread" WHERE "projectId" = ${ids[B]!.project}`
  assert.deepEqual(threads.map((t) => t.org), [B])
})

test('firm A cannot list, open, change or delete firm B rows, even with their ids', opts, async () => {
  const b = ids[B]!
  await runWithOrg(A, async () => {
    assert.deepEqual((await prisma.project.findMany({})).map((p) => p.id), [ids[A]!.project])
    assert.equal(await prisma.project.findUnique({ where: { id: b.project } }), null)
    assert.equal(await prisma.user.findUnique({ where: { id: b.admin } }), null)
    assert.equal(await prisma.projectMember.count({ where: { projectId: b.project } }), 0)
    assert.equal((await prisma.project.updateMany({ where: { id: b.project }, data: { name: 'taken' } })).count, 0)
    await assert.rejects(prisma.project.update({ where: { id: b.project }, data: { name: 'taken' } }), { code: 'P2025' })
    await assert.rejects(prisma.project.delete({ where: { id: b.project } }), { code: 'P2025' })
  })
  const still = await runWithOrg(B, () => prisma.project.findUnique({ where: { id: b.project } }))
  assert.equal(still?.name, `Secret ${B}`)
})

test('Forgie refuses to add another firm\'s person or touch its project', opts, async () => {
  const { addProjectMember, setProjectLead } = await import('../../lib/assistant/tools/projects')
  await runWithOrg(A, async () => {
    const caller = { userId: ids[A]!.admin, role: 'ADMIN' }
    await assert.rejects(addProjectMember(caller, { projectId: ids[A]!.project, userId: ids[B]!.emp }), /active user/)
    await assert.rejects(addProjectMember(caller, { projectId: ids[B]!.project, userId: ids[A]!.emp }), /not found/)
    await assert.rejects(setProjectLead(caller, { projectId: ids[A]!.project, newLeadId: ids[B]!.admin }), /active user/)
  })
})

test('a WhatsApp message is handled inside the sender\'s own firm', opts, async () => {
  const { handleIncomingWhatsapp } = await import('../../lib/assistant/whatsapp-handler')
  // No bridge and no AI keys here: the reply fails, but the sender must be recognised and filed correctly.
  const r = await handleIncomingWhatsapp({
    from: `${phoneB.slice(1)}@c.us`, chatJid: `${phoneB.slice(1)}@c.us`, body: 'hello', isGroup: false, pushName: 'x', timestamp: 0, msgId: `m-${stamp}`,
  })
  assert.notEqual(r.reason, 'unknown-sender')
  const rows = await prisma.$queryRaw<Array<{ org: string }>>`SELECT "organizationId" AS org FROM "AssistantConversation" WHERE "userId" = ${ids[B]!.admin}`
  assert.deepEqual(rows.map((x) => x.org), [B])
})
