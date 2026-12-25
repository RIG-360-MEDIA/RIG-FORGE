-- READY FIGURES. One entry for one figure and one case: "front gap, plots above 100 and up to 200 sq m, homes: 1.5 m", with its page, row and column.
-- The entry itself is a fact with its conditions (core/0002). Here stands what a fact does not hold: the cell it came from, what the program's checks said, and on what
-- ground it stands. The state a reader sees: proposed by AI -> checked by a program (figure.checked) -> checked by a person (fact approved by two people); replaced; wrong.
--
-- An entry never outlives its ground. figure_grounds() says in one line on what an entry stands: the live reading, the card and standing of the paper, the later changes, the
-- second look at the table, the mark of a broken font. Whatever touches one of these compares that line in the same transaction, and the reader's door compares it once more,
-- because a law that starts tomorrow touches nothing in this database.

INSERT INTO unit
VALUES ('ratio', 'ratio', 1),
  ('percent', 'ratio', 0.01),
  ('ecs', 'ecs', 1);

INSERT INTO fact_type (id, pack_id, label, mode, unit, min_ok, max_ok, proof_from)
VALUES ('rules.front_gap', 'rules', 'Front gap', 'rule', 'm', 0, 60, '{law}'),
  ('rules.side_gap', 'rules', 'Side gap', 'rule', 'm', 0, 60, '{law}'),
  ('rules.rear_gap', 'rules', 'Rear gap', 'rule', 'm', 0, 60, '{law}'),
  ('rules.far', 'rules', 'Floor area ratio', 'rule', 'ratio', 0.05, 33, '{law}'),
  ('rules.height', 'rules', 'Greatest height', 'rule', 'm', 2, 400, '{law}'),
  ('rules.ground_cover', 'rules', 'Greatest ground cover', 'rule', 'percent', 1, 100, '{law}'),
  ('rules.parking', 'rules', 'Parking places', 'rule', 'ecs', 0, 50, '{law}'),
  ('rules.parking_share', 'rules', 'Area for parking', 'rule', 'percent', 1, 200, '{law}');

INSERT INTO condition_type (fact_type, name, kind, unit, choices, required)
SELECT t.id, c.name, c.kind, c.unit, c.choices::text[], FALSE
FROM fact_type t
  CROSS JOIN (VALUES ('plot', 'range', 'sqm', NULL), ('width', 'range', 'm', NULL), ('depth', 'range', 'm', NULL), ('road', 'range', 'm', NULL),
    ('height', 'range', 'm', NULL), ('floors', 'range', 'pcs', NULL),
    ('old_new', 'choice', NULL, '{old,new}'),
    ('kind', 'choice', NULL, '{first side,second side,basic,with extra}'),
    ('zone', 'choice', NULL, '{residential,commercial,industrial,agriculture,green,public,institutional,recreational,mixed}')) c (name, kind, unit, choices)
WHERE t.pack_id = 'rules';

-- The names of the uses are those of the program (answer/uses.py); "not residential" is a rule for everything but homes. A test compares both lists.
INSERT INTO condition_type (fact_type, name, kind, choices)
SELECT t.id, 'use', 'choice', u.names || ARRAY(SELECT 'not ' || n FROM unnest(u.names) n)
FROM fact_type t
  CROSS JOIN (SELECT '{residential,house,row house,group housing,farm house,hostel,hotel,commercial,mercantile,shop,office,restaurant,fuel station,public,institutional,educational,school,college,medical,hospital,clinic,assembly,marriage hall,cinema,religious,industrial,factory,it building,storage,hazardous,mixed use}'::text[] AS names) u
WHERE t.pack_id = 'rules';

CREATE FUNCTION in_unit (v numeric, from_unit text, to_unit text)
  RETURNS numeric
  LANGUAGE sql
  STABLE
  SET search_path = public, pg_temp
  AS $$
  SELECT v * a.factor / b.factor FROM unit a JOIN unit b ON b.base = a.base WHERE a.id = from_unit AND b.id = to_unit
$$;

-- A figure is approved in the unit in which the page prints it: 10 ft stays 10 ft, 150 % of the plot stays 150 %. Only its kind and its size are held against the type.
DO $x$
DECLARE
  was text := pg_get_functiondef('approve_fact_core(text,bigint)'::regprocedure);
  now_is text := replace(replace(was, 'f.unit <> t.unit', 'in_unit (1, f.unit, t.unit) IS NULL'),
    'f.num < t.min_ok OR f.num > t.max_ok', 'in_unit (f.num, f.unit, t.unit) < t.min_ok OR in_unit (f.num, f.unit, t.unit) > t.max_ok');
BEGIN
  IF position('in_unit (1' IN now_is) = 0 OR position('in_unit (f.num' IN now_is) = 0 THEN
    RAISE EXCEPTION 'approve_fact_core has another shape than expected';
  END IF;
  EXECUTE now_is;
END
$x$;

-- A piece the program has gone through. done = false: something under it has moved, it is to be read again. said: what the model called its rows and columns, kept so that a
-- change of the program does not ask the model again. asked: the fingerprint of that question.
CREATE TABLE figure_run (
  piece_id bigint PRIMARY KEY REFERENCES piece ON DELETE CASCADE,
  hash text NOT NULL,
  ground text NOT NULL,
  way text NOT NULL,
  asked text NOT NULL DEFAULT '',
  said jsonb,
  done boolean NOT NULL DEFAULT TRUE,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON figure_run (hash);

-- A paper the program has gone through to its end, also one without any figure. Without this row nobody knows whether it holds another rule, and nothing beside it is told as ready.
CREATE TABLE figure_paper (
  hash text PRIMARY KEY,
  mark text NOT NULL, -- figure_paper_mark at that time
  counted bigint[] NOT NULL, -- its parts that counted then
  way text NOT NULL,
  done boolean NOT NULL DEFAULT TRUE,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE figure (
  fact_id bigint PRIMARY KEY REFERENCES fact ON DELETE CASCADE,
  type_id text NOT NULL REFERENCES fact_type,
  place_id bigint NOT NULL REFERENCES thing,
  hash text NOT NULL,
  run_piece bigint NOT NULL REFERENCES piece ON DELETE CASCADE, -- the table or clause that was read
  proof_piece bigint NOT NULL REFERENCES piece ON DELETE CASCADE, -- where the figure is printed: the same, or the later paper that changed it
  row_no int, -- counted from the first line of the table, headings and all, from 0. Empty for a clause
  col_no int,
  row_words text NOT NULL DEFAULT '',
  col_words text NOT NULL DEFAULT '',
  value numeric NOT NULL, -- in the unit of its type
  direction text NOT NULL CHECK (direction IN ('at least', 'at most')),
  per numeric CHECK (per > 0), -- one parking place for each 100 ...
  per_what text NOT NULL DEFAULT '', -- ... sq m of floor
  case_words text NOT NULL DEFAULT '', -- the chosen conditions in one line, for the wall below
  plot numrange NOT NULL DEFAULT '(,)',
  width numrange NOT NULL DEFAULT '(,)',
  depth numrange NOT NULL DEFAULT '(,)',
  road numrange NOT NULL DEFAULT '(,)',
  height numrange NOT NULL DEFAULT '(,)',
  floors numrange NOT NULL DEFAULT '(,)',
  checked boolean NOT NULL,
  why text[] NOT NULL DEFAULT '{}', -- what did not pass; empty when checked
  about text[] NOT NULL, -- while it is doubtful: every figure it may be (figures/doubt.py) ...
  cases jsonb NOT NULL, -- ... and the cases it may be a rule for, only as far as they are certain. []: for anybody
  changed_by bigint[] NOT NULL DEFAULT '{}', -- later passages that were worked in
  sign text NOT NULL, -- the same cell read the same way has the same sign
  way text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  old_because text,
  old_at timestamptz,
  CHECK (checked = (cardinality(why) = 0)),
  CHECK ((old_because IS NULL) = (old_at IS NULL)),
  CHECK ((row_no IS NULL) = (col_no IS NULL)),
  -- One paper never gives two figures for one case: steps that overlap may only say the same. The way of the PostgreSQL manual for ranges (8.17.10), with
  -- "<>" of btree_gist (F.8) so that a rule printed twice may stand twice.
  CONSTRAINT one_figure_for_one_case EXCLUDE USING gist (hash WITH =, place_id WITH =, type_id WITH =, case_words WITH =, plot WITH &&, width WITH &&, depth WITH &&, road WITH &&,
    height WITH &&, floors WITH &&, value WITH <>) WHERE (checked AND old_because IS NULL)
);

CREATE INDEX ON figure (place_id, type_id) WHERE old_because IS NULL;
CREATE INDEX ON figure (run_piece);
CREATE INDEX ON figure (hash);

-- Cells and sentences that seem to speak of a wanted figure and gave no entry at all, each with its reason. The list for a person, beside the entries with a "why".
CREATE TABLE figure_gap (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  piece_id bigint NOT NULL REFERENCES piece ON DELETE CASCADE,
  hash text NOT NULL,
  row_no int,
  col_no int,
  type_id text REFERENCES fact_type,
  printed text NOT NULL DEFAULT '',
  why text NOT NULL CHECK (why <> ''),
  about text[] NOT NULL,
  cases jsonb NOT NULL,
  way text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  gone boolean NOT NULL DEFAULT FALSE
);

CREATE INDEX ON figure_gap (piece_id) WHERE NOT gone;

CREATE INDEX ON figure_gap (hash) WHERE NOT gone;

CREATE TRIGGER no_loss
  BEFORE TRUNCATE ON figure
  FOR EACH STATEMENT
  EXECUTE FUNCTION no_loss ();

-- On what a passage stands today. code: its paper counts (latest, change) or why not. own_tie: only for a changing paper: is the rule it changes certain? changes: what later
-- papers do to it; sure = the change itself cites the rule (law/0030).
CREATE FUNCTION figure_grounds (ids bigint[], d date DEFAULT CURRENT_DATE)
  RETURNS TABLE (piece_id bigint, code text, role text, place_id bigint, from_day date, to_day date, own_tie text, changes jsonb, ground text)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  SET jit = off
  AS $$
  WITH mine AS MATERIALIZED (
    SELECT p.id AS piece, p.reading_id, p.seq, p.clause_key, r.hash, r.live, part_at (r.hash, (SELECT min(l.page) FROM piece_place l WHERE l.piece_id = p.id)) AS part
    FROM (SELECT DISTINCT unnest(ids) AS i) u JOIN piece p ON p.id = u.i JOIN reading r ON r.id = p.reading_id),
  parts AS MATERIALIZED (
    SELECT a.id, a.role, a.place_id, a.family, a.title, s.code, s.from_day, s.to_day, places_left_out (a.id) AS left_out
    FROM (SELECT DISTINCT mine.part FROM mine WHERE mine.part IS NOT NULL) q JOIN paper_part a ON a.id = q.part CROSS JOIN LATERAL part_standing (a.id, d) s),
  later AS MATERIALIZED (
    SELECT c.for_piece, c.piece_id AS by_piece, bool_or(t.id IS NOT NULL) AS sure, min(t.kind) AS kind, min(t.action) AS action, count(DISTINCT t.action) AS actions
    FROM rule_changes (make_pass (ARRAY['user:figures'], 1), (SELECT COALESCE(array_agg(mine.piece), '{}') FROM mine WHERE mine.live AND mine.part IS NOT NULL), d) c
      LEFT JOIN (change_tie t JOIN change_tie_to o ON o.tie_id = t.id) ON t.certain AND t.piece_id = c.piece_id AND o.to_piece = c.for_piece
    WHERE c.piece_id <> c.for_piece
    GROUP BY 1, 2),
  told AS (
    SELECT l.for_piece, jsonb_agg(jsonb_build_object('piece', l.by_piece, 'sure', l.sure, 'kind', l.kind, 'action', CASE WHEN l.actions = 1 THEN l.action END) ORDER BY l.by_piece) AS all_of
    FROM later l GROUP BY 1),
  q AS (
    SELECT m.*, COALESCE(x.code, 'not_sorted') AS standing, x.role AS part_role, x.place_id AS place, x.family, x.title, x.from_day AS f, x.to_day AS t, x.left_out,
      COALESCE(c.all_of, '[]') AS all_of,
      CASE WHEN x.role = 'change' THEN COALESCE((
        SELECT CASE WHEN bool_and(t.certain) THEN 'sure' ELSE 'unsure' END FROM change_tie t
        WHERE t.piece_id = (SELECT b.id FROM piece b WHERE b.reading_id = m.reading_id AND b.seq <= m.seq AND EXISTS (SELECT 1 FROM change_tie e WHERE e.piece_id = b.id) ORDER BY b.seq DESC LIMIT 1)), 'none')
      ELSE '' END AS tie,
      (SELECT w.words FROM clause_stopped (m.hash, m.piece, m.clause_key, d) w) AS stopped,
      (SELECT concat_ws('/', k.state, md5(k.body), md5(k.cells::text), k.only_for, k.title, k.unit, f.state) FROM table_look k LEFT JOIN table_look f ON f.piece_id = k.part_of WHERE k.piece_id = m.piece) AS look,
      (SELECT b.kind FROM broken_text b WHERE b.piece_id = m.piece AND b.kind <> 'none') AS broken
    FROM mine m LEFT JOIN parts x ON x.id = m.part LEFT JOIN told c ON c.for_piece = m.piece)
  SELECT q.piece, CASE WHEN NOT q.live THEN 'read again' WHEN q.stopped IS NOT NULL THEN 'stopped' ELSE q.standing END, q.part_role, q.place, q.f, q.t, q.tie, q.all_of,
    md5(jsonb_build_array(q.live, q.standing, q.part_role, q.place, q.family, q.title, q.f, q.t, q.left_out, q.tie, q.all_of, q.stopped, q.look, q.broken)::text)
  FROM q
$$;

CREATE FUNCTION figure_counted (h text)
  RETURNS bigint[]
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT COALESCE(array_agg(a.id ORDER BY a.id), '{}') FROM paper_part a CROSS JOIN LATERAL part_standing (a.id) s WHERE a.hash = h AND a.newer IS NULL AND s.code IN ('latest', 'change')
$$;

-- Everything of a paper that decides what is read in it at all: figure_grounds speaks only of pieces that were read, this one also of those that wait or are broken.
CREATE FUNCTION figure_paper_mark (h text)
  RETURNS text
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT md5(jsonb_build_array(figure_counted (h), (SELECT max(r.id) FROM reading r WHERE r.hash = h AND r.live),
    (SELECT jsonb_agg(jsonb_build_array(p.id, k.state, k.why, md5(k.body), md5(k.cells::text), b.kind) ORDER BY p.id)
     FROM reading r JOIN piece p ON p.reading_id = r.id LEFT JOIN table_look k ON k.piece_id = p.id LEFT JOIN broken_text b ON b.piece_id = p.id
     WHERE r.hash = h AND r.live AND (k.piece_id IS NOT NULL OR b.piece_id IS NOT NULL)))::text)
$$;

-- Every way an entry becomes old goes through here. An approved one too: two people approved it on a ground that is gone.
CREATE FUNCTION figures_old (facts bigint[], because text)
  RETURNS int
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  n int;
BEGIN
  UPDATE figure SET old_because = because, old_at = now() WHERE fact_id = ANY (facts) AND old_because IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE fact SET status = 'replaced' WHERE id = ANY (facts) AND status IN ('proposed', 'approved');
  -- an entry of another paper that was put aside because of one of these is looked at again
  UPDATE figure_run r SET done = FALSE
  FROM figure g JOIN figure o ON o.fact_id = ANY (facts) AND o.place_id = g.place_id AND o.type_id = g.type_id AND o.hash <> g.hash
  WHERE r.piece_id = g.run_piece AND r.done AND g.old_because IS NULL AND 'another paper says another figure' = ANY (g.why);
  RETURN n;
END
$$;

-- The papers that were touched in this transaction. Compared once, at its end, when all cards, ties and looks of the paper are in place (a deferred constraint trigger).
CREATE TABLE figure_touch (
  tx xid8 NOT NULL DEFAULT pg_current_xact_id (),
  hash text NOT NULL,
  PRIMARY KEY (tx, hash)
);

CREATE FUNCTION figure_settle ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
DECLARE
  pieces bigint[];
  moved bigint[];
BEGIN
  DELETE FROM figure_touch WHERE tx = NEW.tx AND hash = NEW.hash;
  UPDATE figure_paper p SET done = FALSE WHERE p.hash = NEW.hash AND p.done AND p.mark <> figure_paper_mark (p.hash);
  -- a paper can move its own entries, those of its law, and those of the laws it replaces, as its cards say now or said before
  WITH family AS (
    SELECT p.family AS f FROM paper_part p WHERE p.hash = NEW.hash
    UNION
    SELECT r.family FROM part_replaces r JOIN paper_part p ON p.id = r.part_id WHERE p.hash = NEW.hash)
  SELECT array_agg(r.piece_id) INTO pieces
  FROM figure_run r
  WHERE r.done AND (r.hash = NEW.hash OR r.hash IN (SELECT p.hash FROM paper_part p JOIN family ON family.f = p.family));
  IF pieces IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(r.piece_id) INTO moved
  FROM figure_run r LEFT JOIN figure_grounds (pieces) g ON g.piece_id = r.piece_id
  WHERE r.piece_id = ANY (pieces) AND r.ground IS DISTINCT FROM g.ground;
  UPDATE figure_run SET done = FALSE WHERE piece_id = ANY (moved);
  UPDATE figure_paper p SET done = FALSE WHERE p.done AND EXISTS (SELECT 1 FROM figure_run r WHERE r.hash = p.hash AND r.piece_id = ANY (moved));
  PERFORM figures_old ((SELECT array_agg(fact_id) FROM figure WHERE run_piece = ANY (moved) AND old_because IS NULL), 'its paper, a change to it or the reading of its page has moved');
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER figure_settle
  AFTER INSERT ON figure_touch DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION figure_settle ();

-- moved: the rows of this statement. The word given to the trigger says how the paper is found from them.
CREATE FUNCTION figure_touched ()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM figure_paper) THEN
    RETURN NULL;
  END IF;
  IF TG_ARGV[0] = 'hash' THEN
    INSERT INTO figure_touch (hash) SELECT DISTINCT m.hash FROM moved m ON CONFLICT DO NOTHING;
  ELSIF TG_ARGV[0] = 'part' THEN
    INSERT INTO figure_touch (hash) SELECT DISTINCT p.hash FROM moved m JOIN paper_part p ON p.id = m.part_id ON CONFLICT DO NOTHING;
  ELSIF TG_ARGV[0] = 'piece' THEN
    INSERT INTO figure_touch (hash) SELECT DISTINCT r.hash FROM moved m JOIN piece p ON p.id = m.piece_id JOIN reading r ON r.id = p.reading_id ON CONFLICT DO NOTHING;
  ELSE
    RAISE EXCEPTION 'figure_touched: % is no way to find a paper', TG_ARGV[0];
  END IF;
  RETURN NULL;
END
$$;

DO $x$
DECLARE
  one record;
BEGIN
  FOR one IN SELECT * FROM (VALUES
    ('reading', 'INSERT', 'hash'), ('reading', 'UPDATE', 'hash'),
    ('paper_part', 'INSERT', 'hash'), ('paper_part', 'UPDATE', 'hash'),
    ('paper_event', 'INSERT', 'hash'), ('paper_event', 'UPDATE', 'hash'),
    ('part_replaces', 'INSERT', 'part'), ('part_touch', 'INSERT', 'part'), ('part_not_in', 'INSERT', 'part'), ('part_note', 'INSERT', 'part'),
    ('change_tie', 'INSERT', 'piece'), ('change_tie', 'UPDATE', 'piece'), ('change_tie', 'DELETE', 'piece'),
    ('table_look', 'INSERT', 'piece'), ('table_look', 'UPDATE', 'piece'),
    ('broken_text', 'INSERT', 'piece'), ('broken_text', 'UPDATE', 'piece')) t (tab, event, way) LOOP
    EXECUTE format('CREATE TRIGGER %I AFTER %s ON %I REFERENCING %s TABLE AS moved FOR EACH STATEMENT EXECUTE FUNCTION figure_touched (%L)',
      'figure_touched_' || lower(one.event), one.event, one.tab, CASE one.event WHEN 'DELETE' THEN 'OLD' ELSE 'NEW' END, one.way);
  END LOOP;
END
$x$;

-- The papers that count today, with their place. only_place: this place and everything inside it.
CREATE FUNCTION figure_papers (only_place bigint DEFAULT NULL)
  RETURNS TABLE (hash text, page_from int, page_to int, place_id bigint, place text, state text, title text, role text, dated date)
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $$
  SELECT a.hash, a.page_from, a.page_to, a.place_id, t.name, COALESCE(u.name, t.name), a.title, a.role, part_text_day (a)
  FROM paper_part a
    JOIN reading r ON r.hash = a.hash AND r.live
    JOIN thing t ON t.id = a.place_id
    CROSS JOIN LATERAL (SELECT place_up (a.place_id) AS path) w
    LEFT JOIN thing u ON u.id = w.path[GREATEST(1, cardinality(w.path) - 1)] -- the last one is the country
    CROSS JOIN LATERAL part_standing (a.id) s
  WHERE a.newer IS NULL AND s.code IN ('latest', 'change') AND (only_place IS NULL OR only_place = ANY (w.path))
  ORDER BY t.name, a.hash, a.page_from
$$;

CREATE FUNCTION same_case (a figure, b figure)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  AS $$
  SELECT a.place_id = b.place_id AND a.type_id = b.type_id AND a.case_words = b.case_words AND a.plot && b.plot AND a.width && b.width AND a.depth && b.depth
    AND a.road && b.road AND a.height && b.height AND a.floors && b.floors
$$;

REVOKE ALL ON figure, figure_run, figure_paper, figure_gap, figure_touch FROM PUBLIC;

REVOKE EXECUTE ON FUNCTION in_unit, figure_grounds, figure_counted, figure_paper_mark, figures_old, figure_settle, figure_touched, figure_papers, same_case FROM PUBLIC;

GRANT SELECT ON figure, figure_run, figure_paper, figure_gap TO forge_worker;

GRANT EXECUTE ON FUNCTION figure_grounds, figure_paper_mark, figure_papers TO forge_worker;
