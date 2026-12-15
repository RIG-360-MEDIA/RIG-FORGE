"""Plan ST6.06.01 / ST6.06.03: python test_acl_projection.py (no dependencies).

Every NAS point carries its folder keys (acl_folders); the projection fails
when they are missing; boost fields are taken only when auto or approved;
the collection is created with its sparse vector and every payload index
before the first upsert. Folder keys must equal lib/nas/acl-filter.ts
folderKeys (tests/unit/nas-acl-filter.test.ts holds the same cases)."""
import unittest

import nas_projection as P

# Shared with tests/unit/nas-acl-filter.test.ts (keep identical).
FOLDER_KEY_CASES = [
    ("WD-Projects", "\\\\HR\\\\Salaries\\\\2024.xlsx",
     ["*|/", "*|/hr", "*|/hr/salaries", "*|/hr/salaries/2024.xlsx",
      "wd-projects|/", "wd-projects|/hr", "wd-projects|/hr/salaries", "wd-projects|/hr/salaries/2024.xlsx"]),
    ("nas1", "/A//b/./c.pdf", ["*|/", "*|/a", "*|/a/b", "*|/a/b/c.pdf", "nas1|/", "nas1|/a", "nas1|/a/b", "nas1|/a/b/c.pdf"]),
]


def unit(**kw):
    u = {"text": "Ground floor plan, plot 12, FAR 1.8", "kind": "text", "page": 3, "page_end": 3, "lang": "en",
         "script": "Latn", "quality": "ok", "parent_id": "p1", "prefix": "Sharma residence | drawing"}
    u.update(kw)
    return u


META = {"organizationId": "trijya", "server": "nas1", "path": "/Projects/Sharma/A-101.pdf", "docId": "doc-1",
        "fileName": "A-101.pdf"}


class AclProjection(unittest.TestCase):
    def test_folder_keys_match_the_typescript_filter(self):
        for server, path, want in FOLDER_KEY_CASES:
            self.assertEqual(sorted(P.folder_keys(server, path)), sorted(want))

    def test_every_point_has_acl_folders(self):
        p = P.project_unit(unit(), META, {})
        self.assertIn("nas1|/projects/sharma", p["acl_folders"])
        self.assertEqual(p["docId"], "doc-1")
        self.assertEqual(p["page"], 3)
        self.assertEqual(len(p["textHash"]), 64)

    def test_projection_fails_closed(self):
        for bad in ({**META, "server": ""}, {**META, "path": ""}, {**META, "docId": None}):
            with self.assertRaises(P.ProjectionError):
                P.project_unit(unit(), bad, {})
        with self.assertRaises(P.ProjectionError):
            P.project_unit(unit(page=None), META, {})  # PDF units carry a page anchor

    def test_boosts_only_from_auto_or_approved_fields(self):
        fields = {
            "doc_type": {"value": "drawing", "review_status": "auto"},
            "date_doc": {"value": "2021-03-04", "review_status": "proposed"},
            "project_id": {"value": "TRJ-2019-014", "review_status": "proposed"},
            "drawing_no": {"value": "A-101", "review_status": "approved"},
        }
        p = P.project_unit(unit(), META, fields)
        self.assertEqual(p["doc_type"], "drawing")
        self.assertEqual(p["drawing_no"], "A-101")
        self.assertIsNone(p["date_doc"])
        self.assertIsNone(p["project_id"])  # a proposed project match is never a boost
        approved = {**fields, "project_id": {"value": "TRJ-2019-014", "review_status": "approved"}}
        self.assertEqual(P.project_unit(unit(), META, approved)["project_id"], "TRJ-2019-014")
        auto_project = {**fields, "project_id": {"value": "TRJ-2019-014", "review_status": "auto"}}
        self.assertIsNone(P.project_unit(unit(), META, auto_project)["project_id"])  # projects need a person

    def test_build_invariants(self):
        good = P.project_unit(unit(), META, {})
        bad = dict(good, acl_folders=[])
        nodoc = dict(good, docId=None)
        self.assertEqual(P.invariant_violations([good]), [])
        self.assertEqual(len(P.invariant_violations([good, bad, nodoc])), 2)

    def test_collection_created_with_indexes_before_any_upsert(self):
        calls = []
        P.create_collection(lambda m, path, body=None: calls.append((m, path, body)) or {}, "nas__e5__struct__20261215", 1024)
        self.assertEqual(calls[0][0:2], ("PUT", "/collections/nas__e5__struct__20261215"))
        self.assertIn("bm25", calls[0][2]["sparse_vectors"])
        indexed = [c[2]["field_name"] for c in calls[1:] if "/index" in c[1]]
        self.assertEqual(sorted(indexed), sorted(P.PAYLOAD_INDEXES))
        for f in ("docId", "doc_type", "project_id", "date_doc", "lang", "kind", "acl_folders", "textHash", "copyCount"):
            self.assertIn(f, P.PAYLOAD_INDEXES)
        self.assertFalse(any("points" in c[1] for c in calls))

    def test_live_collection_names_refused(self):
        for name in ("nas_documents_e5", "nas_live", "trijya_bylaws_e5", "nas__e5__struct"):
            with self.assertRaises(P.ProjectionError):
                P.create_collection(lambda *a, **k: {}, name, 1024)


if __name__ == "__main__":
    unittest.main()
