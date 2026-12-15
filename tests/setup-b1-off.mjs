// Test bootstrap (S1.08): the B1 quality switches default to config/flags.json (runtimeFlag, kill-switch).
// Tests written for "unset = off" run with them pinned off unless the run sets them; a test that needs
// them on sets them itself. Production is unaffected: this file is loaded only by the test scripts.
for (const name of ['RAG_RETRIEVAL_V2', 'RAG_RERANK_GATE', 'RAG_CONTEXT_V2']) {
  if (process.env[name] === undefined) process.env[name] = '0'
}
