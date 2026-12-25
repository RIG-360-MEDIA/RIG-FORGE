-- "as per Table 7" in a clause, and "In rule 12 ... shall be substituted" in a later paper. Both are kept from piece to piece.
-- refers (core) holds the pointer itself: the words, and what they name. refers_to holds every place in the library it can mean; none: we know that something is missing.
-- All rows hang on the live reading of a paper. A copy of the database carries them; after a new reading forge_memory.read.links writes them again.
CREATE TABLE refers_to (
  from_piece bigint NOT NULL,
  said text NOT NULL,
  to_piece bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  place int NOT NULL CHECK (place >= 0), -- 0 is the nearest place with this number; a second one means the number stands twice
  other_paper boolean NOT NULL DEFAULT FALSE,
  PRIMARY KEY (from_piece, said, to_piece),
  FOREIGN KEY (from_piece, said) REFERENCES refers ON DELETE CASCADE
);

CREATE INDEX ON refers_to (to_piece);

-- What a changing paper alters, instruction by instruction. new_text: the passage only holds the new words of the instruction before it.
CREATE TABLE change_tie (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('clause', 'table', 'schedule', 'annexure', 'appendix', 'form')),
  number text NOT NULL CHECK (number <> ''),
  action text NOT NULL CHECK (action IN ('replace', 'insert', 'delete', 'change', 'new_text')),
  said text NOT NULL,
  UNIQUE (piece_id, kind, number)
);

CREATE TABLE change_tie_to (
  tie_id bigint NOT NULL REFERENCES change_tie ON DELETE CASCADE,
  to_piece bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  PRIMARY KEY (tie_id, to_piece)
);

CREATE INDEX ON change_tie_to (to_piece);

-- All links of one paper at once: the new set takes the place of the old one, or nothing changes. Only the live reading of that paper is touched.
CREATE FUNCTION save_links (h text, points jsonb, ties jsonb)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  live_one bigint;
  made int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('links' || h));
  SELECT id INTO live_one FROM reading WHERE hash = h AND live;
  IF live_one IS NULL THEN
    RAISE EXCEPTION 'this paper is not read yet';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (SELECT (x ->> 'piece')::bigint AS i FROM jsonb_array_elements(points) x UNION SELECT (x ->> 'piece')::bigint FROM jsonb_array_elements(ties) x) q
      LEFT JOIN piece p ON p.id = q.i AND p.reading_id = live_one
    WHERE p.id IS NULL) THEN
    RAISE EXCEPTION 'a link starts in another paper';
  END IF;
  DELETE FROM refers f USING piece p WHERE p.id = f.from_piece AND p.reading_id = live_one;
  DELETE FROM change_tie t USING piece p WHERE p.id = t.piece_id AND p.reading_id = live_one;
  INSERT INTO refers (from_piece, said, to_item, to_clause)
  SELECT DISTINCT ON ((x ->> 'piece')::bigint, left(x ->> 'said', 200)) (x ->> 'piece')::bigint, left(x ->> 'said', 200), (x ->> 'item')::bigint, x ->> 'label'
  FROM jsonb_array_elements(points) x;
  GET DIAGNOSTICS made = ROW_COUNT;
  INSERT INTO refers_to (from_piece, said, to_piece, place, other_paper)
  SELECT (x ->> 'piece')::bigint, left(x ->> 'said', 200), (t ->> 0)::bigint, min((t ->> 1)::int), COALESCE((x ->> 'other')::boolean, FALSE)
  FROM jsonb_array_elements(points) x CROSS JOIN LATERAL jsonb_array_elements(x -> 'to') t
    JOIN piece p ON p.id = (t ->> 0)::bigint
  GROUP BY 1, 2, 3, 5
  ON CONFLICT DO NOTHING;
  WITH new AS (
    INSERT INTO change_tie (piece_id, kind, number, action, said)
    SELECT DISTINCT ON ((x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number') (x ->> 'piece')::bigint, x ->> 'kind', x ->> 'number', x ->> 'action', left(x ->> 'said', 200)
    FROM jsonb_array_elements(ties) x
    RETURNING id, piece_id, kind, number)
  INSERT INTO change_tie_to (tie_id, to_piece)
  SELECT DISTINCT n.id, p.id
  FROM jsonb_array_elements(ties) x
    JOIN new n ON n.piece_id = (x ->> 'piece')::bigint AND n.kind = x ->> 'kind' AND n.number = x ->> 'number'
    CROSS JOIN LATERAL jsonb_array_elements_text(x -> 'to') t
    JOIN piece p ON p.id = t::bigint;
  RETURN made + jsonb_array_length(ties);
END
$$;

-- What comes along with a passage, both ways. Only ids come out: the words are opened through open_rules like everything else.
-- names: this passage says "as per Table 7". named_by: that one points at this passage. An empty piece_id: the pointer is there, its target is not in the library.
CREATE FUNCTION comes_along (pass text, ids bigint[], most int DEFAULT 6)
  RETURNS TABLE (for_piece bigint, piece_id bigint, way text, said text, several boolean, other_paper boolean)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
DECLARE
  me text[] := who_is (pass);
BEGIN
  IF COALESCE(cardinality(ids), 0) > 40 THEN
    RAISE EXCEPTION 'too many passages at once';
  END IF;
  RETURN QUERY
  WITH asked AS MATERIALIZED (
    SELECT p.id AS i, p.seq, p.reading_id AS r
    FROM (SELECT DISTINCT unnest(ids) AS i) u JOIN piece p ON p.id = u.i JOIN reading z ON z.id = p.reading_id AND z.live
    WHERE may_look (me, z.hash)),
  points AS NOT MATERIALIZED (
    SELECT f.from_piece AS a, f.said AS words, f.to_clause AS label, t.to_piece AS b, t.place, COALESCE(t.other_paper, FALSE) AS far, f.to_item AS item
    FROM refers f LEFT JOIN refers_to t ON t.from_piece = f.from_piece AND t.said = f.said),
  both_ways AS (
    SELECT s.i, x.b AS other, 'names'::text AS w, x.words, x.far, x.place, x.label, 0 AS away
    FROM asked s JOIN points x ON x.a = s.i
    WHERE x.b IS NOT NULL OR x.item IS NULL
    UNION ALL
    SELECT s.i, x.a, 'named_by', x.words, x.far, x.place, x.label, abs(p.seq - s.seq)
    FROM asked s JOIN points x ON x.b = s.i JOIN piece p ON p.id = x.a),
  allowed AS (
    SELECT b.* FROM both_ways b
      LEFT JOIN piece p ON p.id = b.other LEFT JOIN reading z ON z.id = p.reading_id
    WHERE b.other IS NULL OR (z.live AND may_look (me, z.hash))),
  best AS (
    SELECT b.*, row_number() OVER (PARTITION BY b.i, b.w ORDER BY b.other IS NULL, b.place, b.label NOT LIKE 'table %', b.away, b.words, b.other) AS n FROM allowed b)
  SELECT b.i, b.other, b.w, b.words,
    EXISTS (SELECT 1 FROM refers_to q WHERE q.from_piece = CASE WHEN b.w = 'names' THEN b.i ELSE b.other END AND q.said = b.words AND q.place > 0), b.far
  FROM best b
  WHERE b.n <= least(greatest(most, 1), 20)
  ORDER BY b.i, b.w, b.n;
END
$$;

-- A clause, table or annexure never comes without the later paper that alters it, and an alteration never without the later one that alters the same spot again.
-- Papers whose instructions could not be tied are taken as before: every passage of a page that names the clause.
CREATE OR REPLACE FUNCTION rule_changes (pass text, ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (for_piece bigint, piece_id bigint, clause text)
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
BEGIN
  PERFORM who_is (pass);
  RETURN QUERY
  WITH mine AS MATERIALIZED (
    SELECT p.id AS piece, r.hash AS file,
      -- "10" inside Annexure IX is not rule 10; a passage there answers to its annexure only
      CASE WHEN p.heading ~* '(^|> )\W*(annexures?|appendix|schedule|form|परिशिष्ट|अनुसूची|अनुलग्नक|प्ररूप)\W{0,6}(no\.?\W{0,3})?([ivx]+|[a-z]|[0-9०-९]+)\M' THEN NULL
      ELSE COALESCE(p.clause_key, (
        SELECT b.clause_key FROM piece b
        WHERE b.reading_id = p.reading_id AND b.seq < p.seq AND b.clause_key IS NOT NULL
        ORDER BY b.seq DESC LIMIT 1)) END AS key,
      a.id AS part, a.family, a.place_id AS place, a.role, part_text_day (a) AS day
    FROM (SELECT DISTINCT unnest(ids) AS i) u
      JOIN piece p ON p.id = u.i
      JOIN reading r ON r.id = p.reading_id AND r.live
      JOIN paper_part a ON a.id = part_at (r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id))
    WHERE a.role IN ('main', 'consolidated', 'change')),
  laws AS MATERIALIZED (
    SELECT DISTINCT m.part, m.family, m.place, m.day FROM mine m),
  changer AS MATERIALIZED (
    SELECT l.part, c.id, c.hash, c.page_from, z.id AS reading,
      EXISTS (SELECT 1 FROM change_tie t JOIN piece q ON q.id = t.piece_id WHERE q.reading_id = z.id) AS tied
    FROM laws l
      JOIN paper_part c ON c.newer IS NULL AND c.role = 'change' AND c.family = l.family AND c.place_id = l.place AND c.id <> l.part
      JOIN reading z ON z.hash = c.hash AND z.live
      CROSS JOIN LATERAL part_standing (c.id, d) s
    WHERE s.code = 'change' AND COALESCE(part_text_day (c) > l.day, TRUE)),
  own AS MATERIALIZED (
    SELECT m.piece, m.part, 'clause'::text AS kind, m.key AS number FROM mine m WHERE m.role <> 'change' AND m.key IS NOT NULL
    UNION
    SELECT m.piece, m.part, t.kind, t.number FROM mine m JOIN change_tie t ON t.piece_id = m.piece WHERE m.role = 'change'),
  ties AS MATERIALIZED (
    SELECT c.part, t.id, t.piece_id AS piece, t.kind, t.number, t.said, l.page
    FROM changer c JOIN piece q ON q.reading_id = c.reading JOIN change_tie t ON t.piece_id = q.id
      CROSS JOIN LATERAL (SELECT min(x.page) AS page FROM piece_place x WHERE x.piece_id = q.id) l
    WHERE c.tied AND part_at (c.hash, l.page) = c.id),
  old_way AS MATERIALIZED (
    SELECT DISTINCT m.piece, c.reading, t.page AS n, t.clause AS touched
    FROM mine m JOIN changer c ON c.part = m.part AND NOT c.tied JOIN part_touch t ON t.part_id = c.id
    WHERE m.role <> 'change' AND m.key IS NOT NULL AND touches (t.clause, m.key))
  SELECT o.piece, t.piece, t.said
  FROM own o JOIN ties t ON t.part = o.part AND t.kind = o.kind AND CASE WHEN o.kind = 'clause' THEN touches (t.number, o.number) ELSE t.number = o.number END
  UNION
  SELECT m.piece, t.piece, t.said
  FROM mine m JOIN change_tie_to x ON x.to_piece = m.piece JOIN ties t ON t.id = x.tie_id AND t.part = m.part
  WHERE t.kind <> 'clause'
  UNION
  SELECT w.piece, q.id, w.touched
  FROM old_way w JOIN piece q ON q.reading_id = w.reading JOIN piece_place l ON l.piece_id = q.id AND l.page = w.n;
END
$$;

REVOKE ALL ON refers_to, change_tie, change_tie_to FROM PUBLIC;

GRANT SELECT ON refers_to, change_tie, change_tie_to TO forge_worker, forge_checker, forge_tester;

REVOKE EXECUTE ON FUNCTION save_links, comes_along, rule_changes FROM PUBLIC;

GRANT EXECUTE ON FUNCTION save_links, tidy_family, plain_digits TO forge_worker;

GRANT EXECUTE ON FUNCTION comes_along, rule_changes TO forge_chat;
