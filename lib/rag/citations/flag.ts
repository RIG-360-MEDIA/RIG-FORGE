/** RAG_CITATIONS=1 turns the page-cited answer and the structured not_found on. Default OFF: output unchanged. */
export const citationsOn = (env: Record<string, string | undefined> = process.env): boolean => env.RAG_CITATIONS?.trim() === '1'
