-- The one kind of item the library holds: an official paper. What the paper is (rule, change, draft) is said by its cards.
INSERT INTO pack (id, version)
VALUES ('rules', 1);

INSERT INTO item_type (id, pack_id, label, authority)
VALUES ('rules.paper', 'rules', 'Official paper', 'law');

INSERT INTO prop_def (item_type, name, label, kind, can_filter)
VALUES ('rules.paper', 'address', 'Where it was found', 'text', FALSE),
  ('rules.paper', 'site', 'Official site', 'text', TRUE),
  ('rules.paper', 'state', 'State it was collected for', 'text', TRUE),
  ('rules.paper', 'printed_date', 'Date shown on the site', 'text', FALSE);
