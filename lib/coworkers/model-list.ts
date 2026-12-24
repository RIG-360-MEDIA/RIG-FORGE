/** Reads the list of models as one person sees it. RIG's list is for every firm; a firm's own row with the same id wins. */
import type { Query } from './db'
import { modelSettings, type ModelSettings } from './model-settings'
import type { ModelFacts } from './model-rule'

export interface ModelRow {
  organizationId: string
  id: string
  name: string
  remoteModel: string
  address: string
  keyRef: string | null
  isPrivate: boolean
  workAllowed: boolean
  paidNoTraining: boolean
  contextTokens: number
  maxOutput: number
  inMicros: bigint
  outMicros: bigint
  marks: string[]
  backupId: string | null
  settings: ModelSettings
  /** Which way of asking (see services.ts). Empty: the usual one. */
  service?: string | null
}
export interface ListedModel extends ModelRow, ModelFacts {
  marks: string[]
  addedBy: string | null
  passedAt: Date | null
  /** When its key was last changed. */
  changedAt: Date | null
  /** When each mark that needs an exam was given, and by which exam. */
  exams: ReadonlyArray<{ mark: string; exam: string; passed: boolean; at: string }>
}

/** Marks that only an exam can give. Written in the list by hand they count for nothing. */
export const BY_EXAM: readonly string[] = ['browser', 'desktop']

type Row = Omit<ListedModel, 'failed' | 'settings'> & { settings: unknown }

/** `coworkerId`: a coworker can be switched off with a model only as a whole, so only "all" and the model itself count here. */
export async function listModels(q: Query, who: { orgId: string; userId: string }, only: string | null = null): Promise<ListedModel[]> {
  const rows = await q<Row>(
    `SELECT m."organizationId", m."id", m."name", m."remoteModel", m."address", m."keyRef", m."isPrivate", m."workAllowed" AND COALESCE(u."workAllowed", true) AS "workAllowed", m."paidNoTraining", m."contextTokens", m."maxOutput",
            m."inMicros", m."outMicros", m."marks", m."backupId", m."settings", m."service", m."enabled", m."addedBy", m."passedAt", m."changedAt",
            EXISTS (SELECT 1 FROM "CoworkerSwitch" s WHERE s."organizationId" IN ($1, '*') AND (s."scope" = 'all' OR (s."scope" = 'tool' AND s."target" = 'model:' || m."id"))) AS "off",
            (u."modelId" IS NULL OR (cardinality(u."roles") = 0 AND cardinality(u."people") = 0) OR $2 = ANY(u."people")
              OR EXISTS (SELECT 1 FROM "User" p WHERE p."id" = $2 AND p."organizationId" = $1 AND p."role"::text = ANY(u."roles"))) AS "forYou",
            COALESCE((SELECT jsonb_agg(jsonb_build_object('mark', e."mark", 'exam', e."exam", 'passed', e."passed", 'at', e."at") ORDER BY e."mark") FROM (
              SELECT DISTINCT ON (x."mark") x.* FROM "CoworkerModelExam" x WHERE x."organizationId" = m."organizationId" AND x."modelId" = m."id" ORDER BY x."mark", x."at" DESC, x."id" DESC) e), '[]') AS "exams"
     FROM (SELECT DISTINCT ON ("id") * FROM "CoworkerModel" WHERE "organizationId" IN ($1, '*') AND "removedAt" IS NULL AND ($3::text IS NULL OR "id" = $3) ORDER BY "id", ("organizationId" = $1) DESC) m
     LEFT JOIN "CoworkerModelUse" u ON u."organizationId" = $1 AND u."modelId" = m."id"
     ORDER BY m."isPrivate" DESC, m."name", m."id"`,
    who.orgId, who.userId, only,
  )
  return rows.map((r) => {
    // A model with settings nobody can read is not used: wrong ones make a good model answer badly, without a word.
    const settings = modelSettings.safeParse(r.settings)
    const [passed, failed] = [true, false].map((ok) => r.exams.filter((e) => e.passed === ok).map((e) => e.mark))
    return {
      ...r, settings: settings.success ? settings.data : {}, enabled: r.enabled && settings.success,
      marks: [...new Set([...r.marks.filter((m) => !BY_EXAM.includes(m) && !failed!.includes(m)), ...passed!])], failed: failed!,
    }
  })
}

export const findModel = async (q: Query, who: { orgId: string; userId: string }, id: string): Promise<ListedModel | null> => (await listModels(q, who, id))[0] ?? null
