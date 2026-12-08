/**
 * Search configuration check (gap C3, invariant I-2).
 *
 * The code has defaults (bge-small, 384 dimensions, collections
 * "nas_documents"/"trijya_bylaws", threshold 0.5) that do not match the live
 * index (multilingual-e5-large, 1024). If an environment variable is lost in a
 * deploy, search would quietly run the wrong model against the index and
 * return nonsense. Instead, search refuses with the reason (the rest of the
 * app keeps working), and the deep health check reports it.
 */

const KNOWN_DIMS: Record<string, number> = {
  'intfloat/multilingual-e5-large': 1024,
  'intfloat/multilingual-e5-large-instruct': 1024,
  'intfloat/multilingual-e5-base': 768,
  'intfloat/multilingual-e5-small': 384,
  'BAAI/bge-m3': 1024,
  'BAAI/bge-small-en-v1.5': 384,
  'BAAI/bge-base-en-v1.5': 768,
}

export function ragConfigProblems(env: Record<string, string | undefined> = process.env): string[] {
  const problems: string[] = []
  const model = env.HF_EMBEDDING_MODEL?.trim()
  const dimRaw = env.HF_EMBEDDING_DIM?.trim()
  if (!model) problems.push('HF_EMBEDDING_MODEL is not set')
  if (!dimRaw) problems.push('HF_EMBEDDING_DIM is not set')
  const dim = Number(dimRaw)
  if (dimRaw && (!Number.isInteger(dim) || dim <= 0)) problems.push('HF_EMBEDDING_DIM is not a positive whole number')
  if (model && dimRaw && KNOWN_DIMS[model] !== undefined && KNOWN_DIMS[model] !== dim) {
    problems.push(`HF_EMBEDDING_DIM (${dim}) does not match ${model} (${KNOWN_DIMS[model]})`)
  }
  if (!env.QDRANT_COLLECTION?.trim()) problems.push('QDRANT_COLLECTION is not set')
  if (!env.QDRANT_BYLAWS_COLLECTION?.trim()) problems.push('QDRANT_BYLAWS_COLLECTION is not set')
  const min = env.RAG_MIN_SCORE?.trim()
  if (min && !(Number(min) >= 0 && Number(min) < 1)) problems.push('RAG_MIN_SCORE must be between 0 and 1')
  return problems
}
