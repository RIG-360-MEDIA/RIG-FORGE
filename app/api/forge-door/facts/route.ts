import { handleFacts } from '@/lib/rag/forge-door/facts/handle'

export const dynamic = 'force-dynamic'

// POST /api/forge-door/facts: the chat engine asks for a fixed app fact. No
// session: the request is signed with the firm's key and carries the app's own
// grant for the signed-in people. 404 while FORGE_DOOR is off. Reads only.
export async function POST(request: Request): Promise<Response> {
  return handleFacts(request)
}
