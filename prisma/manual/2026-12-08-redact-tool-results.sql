-- Gap A3: chat history stored full tool results (file text, search passages,
-- e-mail bodies) in "AssistantMessage"."toolCalls". The code from this change
-- stores only a summary. This removes the stored results already there.
--
-- Keeps: each call's name, args, errored flag, and the proposal fields
-- (proposed, action) that trace a confirmation. Removes: everything else in
-- "result", plus the unused "toolResults" column's contents.
--
-- Irreversible for the removed text (that is the point). Take a table backup
-- first if the owner wants one kept off Supabase:
--   pg_dump --table='public."AssistantMessage"' ... > assistant_message_before_redact.sql
-- Apply to the sandbox schema first (replace public. with dev_perm.), then
-- production with the owner's OK. Safe to run twice.

UPDATE public."AssistantMessage" m
SET "toolCalls" = (
  SELECT jsonb_agg(
    CASE
      -- Summaries written by the new code (they carry sha256) are kept as is.
      WHEN jsonb_typeof(elem) = 'object' AND NOT (
        jsonb_typeof(elem -> 'result') = 'object'
        AND ((elem -> 'result' ? 'redacted') OR (elem -> 'result' ? 'sha256'))
      ) THEN
        (elem - 'result') || jsonb_build_object(
          'result',
          jsonb_strip_nulls(jsonb_build_object(
            'redacted', true,
            'proposed', elem -> 'result' -> 'proposed',
            'action', elem -> 'result' -> 'action'
          ))
        )
      ELSE elem
    END
  )
  FROM jsonb_array_elements(m."toolCalls"::jsonb) AS elem
)
WHERE m."toolCalls" IS NOT NULL
  AND jsonb_typeof(m."toolCalls"::jsonb) = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(m."toolCalls"::jsonb) e
    WHERE jsonb_typeof(e) = 'object' AND e ? 'result'
      AND NOT (
        jsonb_typeof(e -> 'result') = 'object'
        AND ((e -> 'result' ? 'redacted') OR (e -> 'result' ? 'sha256'))
      )
  );

UPDATE public."AssistantMessage" SET "toolResults" = NULL WHERE "toolResults" IS NOT NULL;
