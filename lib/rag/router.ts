/**
 * The trained chat router (gap B11, plan S2.6).
 *
 * Replaces the word lists that decided whether a chat message is a bylaws
 * question, a question about the firm's documents, or neither. Those lists
 * misrouted everyday talk that shares words with the bylaws ("open space
 * for team lunch", "zoning of the site meeting"). The model is a char n-gram
 * TF-IDF + logistic regression (lib/rag/router-features.ts) trained by
 * scripts/train-router.ts on eval/data/router/router-labelled.jsonl; its
 * weights are lib/rag/router-model.json. Pure TypeScript at runtime.
 *
 * A call with a margin below the model's threshold is not trusted: the
 * caller falls back to the keyword rule (ragSourceFor in lib/rag/answer.ts).
 */
import modelJson from './router-model.json'
import { predictWith, type RouterClass, type RouterModel, type RouterPrediction } from './router-features'

const model = modelJson as unknown as RouterModel
const index = new Map(model.vocab.map((t, i) => [t, i]))

export interface RouteDecision extends RouterPrediction {
  /** Margin at or above the model's threshold. */
  confident: boolean
}

/** The router's call on one message. */
export function classifyRoute(text: string): RouteDecision {
  const p = predictWith(model, index, text)
  return { ...p, confident: p.margin >= model.threshold }
}

/** Which index a router class is answered from; null for the normal chat path. */
export function sourceOfClass(label: RouterClass): 'bylaws' | 'nas' | null {
  return label === 'bylaws' ? 'bylaws' : label === 'nas_docs' ? 'nas' : null
}

export const ROUTER_THRESHOLD = model.threshold
