/**
 * The model services an admin can choose from (M02). Only data: a new service that speaks one of the known ways is one more
 * line here. Read in their own public pages on 24 December 2026. What a service says about training is for the admin to read;
 * it switches nothing on.
 */
export type Speaks = 'chat' | 'responses' | 'claude' | 'gemini'
/** How it gives out its list of models: all say it in their own words. */
export type Lists = 'plain' | 'openrouter' | 'groq' | 'claude' | 'gemini'

export interface Service {
  id: string
  name: string
  /** Null: every customer has an address of their own, so the admin types it. */
  address: string | null
  hint?: string
  speaks: Speaks
  /** The header its key goes in. */
  key: 'bearer' | 'x-api-key' | 'api-key' | 'x-goog-api-key'
  lists: Lists
  /** Its models may think first, and that counts as writing. */
  thinks: boolean
  /** One line for the admin, before work content is allowed. */
  about: string
}

export const SERVICES: readonly Service[] = [
  { id: 'openai', name: 'OpenAI', address: 'https://api.openai.com/v1', speaks: 'responses', key: 'bearer', lists: 'plain', thinks: true, about: 'Use a paid account. Look in its settings that sharing for training is off.' },
  { id: 'anthropic', name: 'Anthropic', address: 'https://api.anthropic.com/v1', speaks: 'claude', key: 'x-api-key', lists: 'claude', thinks: true, about: 'Use a paid account. Read its page on how long it keeps what is sent.' },
  { id: 'google', name: 'Google Gemini', address: 'https://generativelanguage.googleapis.com/v1beta', speaks: 'gemini', key: 'x-goog-api-key', lists: 'gemini', thinks: true, about: 'Only with a paid account. In the free one, Google may use what is sent.' },
  { id: 'groq', name: 'Groq', address: 'https://api.groq.com/openai/v1', speaks: 'chat', key: 'bearer', lists: 'groq', thinks: false, about: 'Fast. Use a paid account and read its page on what it keeps.' },
  { id: 'cerebras', name: 'Cerebras', address: 'https://api.cerebras.ai/v1', speaks: 'chat', key: 'bearer', lists: 'plain', thinks: false, about: 'Fast. Use a paid account and read its page on what it keeps.' },
  { id: 'openrouter', name: 'OpenRouter', address: 'https://openrouter.ai/api/v1', speaks: 'chat', key: 'bearer', lists: 'openrouter', thinks: false, about: 'It passes the text on to other companies. In its settings, allow only those that do not train on it.' },
  { id: 'azure', name: 'Microsoft Azure', address: null, hint: 'https://your-name.openai.azure.com/openai/v1', speaks: 'responses', key: 'api-key', lists: 'plain', thinks: true, about: 'The name of the model is the name you gave it in Azure. Choose a place of work in the country you want.' },
  { id: 'other', name: 'Another service', address: null, hint: 'https://…/v1', speaks: 'chat', key: 'bearer', lists: 'plain', thinks: false, about: 'Any service that can be asked the way most are ("chat completions").' },
]
export const serviceOf = (id: string | null | undefined): Service | null => SERVICES.find((s) => s.id === id) ?? null

/** Only what a service needs to know who asks. Never logged. */
export const keyHeader = (s: Pick<Service, 'key'> | null, key: string | null): Record<string, string> => (!key ? {} : !s || s.key === 'bearer' ? { authorization: `Bearer ${key}` } : { [s.key]: key })
export const CLAUDE_VERSION = '2026-10-21'
export const headersFor = (s: Service | null, key: string | null): Record<string, string> => ({ ...keyHeader(s, key), ...(s?.speaks === 'claude' ? { 'anthropic-version': CLAUDE_VERSION } : {}) })
