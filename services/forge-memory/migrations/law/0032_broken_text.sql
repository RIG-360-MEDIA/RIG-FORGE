-- Typed text of a broken font: the words are nonsense and, where signs of another script stand inside a word, figures appear that are not on the page.
-- The mark lies beside the piece; the piece is never changed. kind 'none' takes a mark back, so that the step can be run again without removing anything.
CREATE TABLE broken_text (
  piece_id bigint PRIMARY KEY REFERENCES piece ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('false figures', 'broken words', 'none')),
  way text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON broken_text TO forge_worker;

CREATE FUNCTION broken_texts (pass text, ids bigint[])
  RETURNS TABLE (piece_id bigint, kind text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  RETURN QUERY
  SELECT p.id, k.kind
  FROM (SELECT DISTINCT unnest(ids) AS i) u
    JOIN piece p ON p.id = u.i
    JOIN broken_text k ON k.piece_id = p.id AND k.kind <> 'none'
    JOIN reading r ON r.id = p.reading_id AND r.live
  WHERE may_look (me, r.hash);
END
$$;

REVOKE EXECUTE ON FUNCTION broken_texts FROM PUBLIC;

GRANT EXECUTE ON FUNCTION broken_texts TO forge_chat;
