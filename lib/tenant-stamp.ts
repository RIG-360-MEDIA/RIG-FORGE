/**
 * Company stamp for NESTED writes.
 *
 * The org-scope extension (lib/db.ts) sees only the outer model of a query. A
 * row created inside another write (project.create({ data: { members: { create } } }))
 * used to fall back to the column default "rig360", so another company's rows
 * were filed under the wrong company. This walks the nested part of a write and
 * adds the company wherever the caller did not give one. Inputs are not mutated.
 */
type Row = Record<string, unknown>
export type RelationMap = ReadonlyMap<string, ReadonlyMap<string, string>>

interface DatamodelLike {
  models: ReadonlyArray<{ name: string; fields: ReadonlyArray<{ name: string; kind: string; type: string }> }>
}

/** model -> relation field -> related model, from Prisma's own description of the schema. */
export function relationMap(datamodel: DatamodelLike): RelationMap {
  return new Map(datamodel.models.map((m) => [
    m.name,
    new Map(m.fields.filter((f) => f.kind === 'object').map((f) => [f.name, f.type])),
  ]))
}

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date)
const each = (v: unknown, fn: (r: Row) => Row): unknown =>
  Array.isArray(v) ? v.map((x) => (isRow(x) ? fn(x) : x)) : isRow(v) ? fn(v) : v

export function makeNestedStamper(relations: RelationMap, tenantModels: ReadonlySet<string>) {
  function stampRow(model: string, row: Row, org: string): Row {
    const nested = stampNested(model, row, org)
    return tenantModels.has(model) && nested.organizationId === undefined ? { ...nested, organizationId: org } : nested
  }

  function stampOps(model: string, ops: Row, org: string): Row {
    const out: Row = { ...ops }
    if ('create' in out) out.create = each(out.create, (r) => stampRow(model, r, org))
    if (isRow(out.createMany)) {
      out.createMany = { ...out.createMany, data: each(out.createMany.data, (r) => stampRow(model, r, org)) }
    }
    if ('connectOrCreate' in out) {
      out.connectOrCreate = each(out.connectOrCreate, (r) => ({ ...r, create: each(r.create, (c) => stampRow(model, c, org)) }))
    }
    if ('upsert' in out) {
      out.upsert = each(out.upsert, (r) => ({
        ...r,
        create: each(r.create, (c) => stampRow(model, c, org)),
        update: each(r.update, (u) => stampNested(model, u, org)),
      }))
    }
    // update takes { where, data }, or for a to-one relation the data itself.
    if ('update' in out) {
      out.update = each(out.update, (r) => (isRow(r.data) ? { ...r, data: stampNested(model, r.data, org) } : stampNested(model, r, org)))
    }
    return out
  }

  /** Stamps the rows created INSIDE `data` (not `data` itself). */
  function stampNested(model: string, data: Row, org: string): Row {
    const rels = relations.get(model)
    if (!rels) return data
    const out: Row = { ...data }
    for (const [field, target] of rels) {
      if (isRow(out[field])) out[field] = stampOps(target, out[field], org)
    }
    return out
  }

  return stampNested
}
