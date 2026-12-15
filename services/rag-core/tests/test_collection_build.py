"""Versioned hybrid collection builder (plan ST1.02.03). No network: a fake
Qdrant records every call. Run: python -m unittest discover -s tests"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from rag_core import collection_build as cb  # noqa: E402

CONFIG_PATH = os.path.join(os.path.dirname(__file__), "..", "collections", "bylaws_hybrid_v1.json")


def point(pid, path, idx, text, **payload):
    base = {"organizationId": "trijya", "server": "bylaws", "path": path, "fileName": path.split("/")[-1],
            "chunkIndex": idx, "text": text}
    base.update(payload)
    return {"id": pid, "payload": base, "vector": [0.1, 0.2, 0.3]}


REG = {"docId": "d1", "familyId": "f1", "status": "notified", "effectiveFrom": "2022-01-01", "year": 2022,
       "dateSource": "title_page", "superseded": False, "supersededById": None, "supersededByName": None,
       "amendedByNames": [], "latestInFamily": True, "copyOf": None, "jurisdictionState": "Uttarakhand",
       "jurisdictionCity": "Dehradun", "docType": "bylaws", "registryReview": "approved",
       "jurisdictionStateVerified": True}


class FakeQdrant:
    """Records calls in order; serves a source collection by scroll."""

    def __init__(self, source_points, existing=("trijya_bylaws_e5",)):
        self.points = source_points
        self.existing = set(existing)
        self.log = []
        self.upserted = []

    def __call__(self, method, path, body=None, timeout=120):
        self.log.append((method, path))
        if path.endswith("/exists"):
            name = path.split("/")[2]
            return {"result": {"exists": name in self.existing}}
        if method == "GET" and path.startswith("/collections/"):
            return {"result": {"config": {"params": {"vectors": {"size": 3, "distance": "Cosine"}}}}}
        if path.endswith("/points/scroll"):
            return {"result": {"points": self.points, "next_page_offset": None}}
        if path.endswith("/points/count"):
            name = path.split("/")[2]
            n = len(self.points) if name in ("trijya_bylaws_e5",) else len(self.upserted)
            return {"result": {"count": n}}
        if method == "PUT" and path.endswith("/points?wait=true"):
            self.upserted.extend(body["points"])
            return {"result": {}}
        if method == "PUT" and path.count("/") == 2:
            self.existing.add(path.split("/")[2])
        return {"result": {}}


def config():
    with open(CONFIG_PATH, encoding="utf-8") as f:
        return json.load(f)


class TextHash(unittest.TestCase):
    def test_nfkc_whitespace_and_case_fold(self):
        a = cb.text_hash("FAR  1.5\nfor plots")
        self.assertEqual(a, cb.text_hash("far 1.5 for plots "))
        self.assertEqual(a, cb.text_hash("ＦＡＲ 1.5 for plots"))  # full-width letters fold under NFKC
        self.assertNotEqual(a, cb.text_hash("FAR 2.5 for plots"))

    def test_parity_constant_shared_with_typescript(self):
        # tests/unit/rag-v2/group.test.ts asserts the same hex for the same input.
        self.assertEqual(cb.text_hash("Setback  Front 3 m"), "f5b35fdd80a626271cbf6763900ca8cb6e3d359e4cb0bba01a25e140205d313f")


class Script(unittest.TestCase):
    def test_script_and_language(self):
        self.assertEqual(cb.script_of("आवासीय भूखंड"), "Deva")
        self.assertEqual(cb.script_of("residential plot"), "Latn")
        self.assertEqual(cb.script_of("FAR एफ.ए.आर. 1.5 residential आवासीय"), "mixed")
        self.assertEqual(cb.lang_of("आवासीय भूखंड का क्षेत्रफल"), "hi")
        self.assertEqual(cb.lang_of("residential plot area"), "en")


class Config(unittest.TestCase):
    def test_config_lists_every_filtered_field(self):
        c = config()
        idx = c["payload_indexes"]
        for f in ("organizationId", "path", "docId", "familyId", "status", "jurisdictionState",
                  "jurisdictionStateVerified", "textHash", "copyCluster", "lang", "superseded", "latestInFamily"):
            self.assertIn(f, idx)
        self.assertEqual(set(c["required_fields"]), {"docId", "textHash"})
        self.assertEqual(c["sparse"]["modifier"], "idf")

    def test_target_name_is_versioned_and_never_the_source(self):
        c = config()
        self.assertEqual(cb.target_name(c, "20261215"), "bylaws_hybrid_v1_20261215")
        with self.assertRaises(cb.BuildError):
            cb.target_name({**c, "name_prefix": c["source_collection"]}, "")


class Payload(unittest.TestCase):
    def test_registry_fields_text_hash_lang_script(self):
        p = cb.build_payload(point(1, "/bylaws/uk/a.pdf", 0, "FAR 1.5")["payload"], REG)
        self.assertEqual(p["docId"], "d1")
        self.assertTrue(p["jurisdictionStateVerified"])
        self.assertEqual(p["textHash"], cb.text_hash("FAR 1.5"))
        self.assertEqual(p["lang"], "en")
        self.assertEqual(p["script"], "Latn")
        self.assertEqual(p["text"], "FAR 1.5")  # ingest fields kept as they are

    def test_unverified_unless_the_export_says_so(self):
        reg = {k: v for k, v in REG.items() if k != "jurisdictionStateVerified"}
        p = cb.build_payload(point(1, "/a.pdf", 0, "x")["payload"], reg)
        self.assertFalse(p["jurisdictionStateVerified"])

    def test_copy_clusters_need_two_documents(self):
        pts = [{"payload": {"docId": "a", "textHash": "h1"}}, {"payload": {"docId": "b", "textHash": "h1"}},
               {"payload": {"docId": "a", "textHash": "h2"}}, {"payload": {"docId": "a", "textHash": "h2"}}]
        cb.assign_copy_clusters(pts)
        self.assertEqual(pts[0]["payload"]["copyCluster"], "h1")
        self.assertEqual(pts[1]["payload"]["copyCluster"], "h1")
        self.assertIsNone(pts[2]["payload"]["copyCluster"])  # repeated inside one document only


class Build(unittest.TestCase):
    def registry(self):
        return {("bylaws", "/bylaws/uk/a.pdf"): REG,
                ("bylaws", "/bylaws/uk/b.pdf"): {**REG, "docId": "d2", "jurisdictionStateVerified": False}}

    def test_point_without_registry_row_stops_the_build_and_lists_it(self):
        q = FakeQdrant([point(1, "/bylaws/uk/a.pdf", 0, "FAR 1.5"), point(2, "/bylaws/x/loose.pdf", 0, "ENS")])
        with self.assertRaises(cb.BuildError) as e:
            cb.build(config(), "20261215", q, self.registry())
        self.assertIn("/bylaws/x/loose.pdf", str(e.exception))
        self.assertFalse(any(m == "PUT" and "/points" in p for m, p in q.log))  # nothing written

    def test_owner_decided_unregistered_paths_get_a_stable_id(self):
        q = FakeQdrant([point(1, "/bylaws/uk/a.pdf", 0, "FAR 1.5"), point(2, "/bylaws/x/loose.pdf", 0, "ENS")])
        m = cb.build(config(), "20261215", q, self.registry(), unregistered_ok={"/bylaws/x/loose.pdf"})
        ids = sorted(p["payload"]["docId"] for p in q.upserted)
        self.assertEqual(ids[0], "d1")
        self.assertTrue(ids[1].startswith("unregistered:"))
        self.assertEqual(m["unregistered_stamped"], 1)

    def test_indexes_created_before_first_upsert_and_counts_verified(self):
        pts = [point(i, "/bylaws/uk/a.pdf" if i % 2 else "/bylaws/uk/b.pdf", i, f"clause {i} text") for i in range(1, 7)]
        q = FakeQdrant(pts)
        m = cb.build(config(), "20261215", q, self.registry())
        first_upsert = next(i for i, (mth, p) in enumerate(q.log) if mth == "PUT" and p.endswith("/points?wait=true"))
        index_calls = [i for i, (mth, p) in enumerate(q.log) if mth == "PUT" and "/index" in p]
        self.assertEqual(len(index_calls), len(config()["payload_indexes"]))
        self.assertTrue(all(i < first_upsert for i in index_calls))
        create = next(i for i, (mth, p) in enumerate(q.log) if (mth, p) == ("PUT", "/collections/bylaws_hybrid_v1_20261215"))
        self.assertTrue(create < min(index_calls))
        self.assertEqual(m["source_count"], 6)
        self.assertEqual(m["target_count"], 6)
        self.assertEqual(m["field_fill"]["docId"], 6)
        self.assertEqual(m["field_fill"]["jurisdictionStateVerified"], 3)
        for p in q.upserted:
            self.assertIn("bm25", p["vector"])
            self.assertTrue(p["vector"]["bm25"]["indices"])  # sparse not empty
            self.assertTrue(p["payload"]["textHash"])

    def test_dense_vector_is_the_source_vector(self):
        # t3 build 15 Dec: the dense vector went out as null (read from the wrong key); Qdrant refused the upsert.
        pts = [point(i, "/bylaws/uk/a.pdf" if i % 2 else "/bylaws/uk/b.pdf", i, f"clause {i} text") for i in range(1, 5)]
        q = FakeQdrant(pts)
        cb.build(config(), "20261215", q, self.registry())
        self.assertEqual(len(q.upserted), 4)
        for p in q.upserted:
            self.assertEqual(p["vector"][""], [0.1, 0.2, 0.3])

    def test_missing_or_wrong_size_source_vector_stops_before_any_write(self):
        pts = [point(i, "/bylaws/uk/a.pdf", i, f"clause {i} text") for i in range(1, 4)]
        pts[1]["vector"] = None
        q = FakeQdrant(pts)
        with self.assertRaises(cb.BuildError):
            cb.build(config(), "20261215", q, self.registry())
        self.assertFalse(any(mth == "PUT" for mth, _ in q.log))
        pts[1]["vector"] = [0.1, 0.2]
        q = FakeQdrant(pts)
        with self.assertRaises(cb.BuildError):
            cb.build(config(), "20261215", q, self.registry())
        self.assertFalse(any(mth == "PUT" for mth, _ in q.log))

    def test_existing_target_or_source_as_target_is_refused(self):
        q = FakeQdrant([point(1, "/bylaws/uk/a.pdf", 0, "x")], existing=("trijya_bylaws_e5", "bylaws_hybrid_v1_20261215"))
        with self.assertRaises(cb.BuildError):
            cb.build(config(), "20261215", q, self.registry())
        self.assertFalse(any(m in ("PUT", "DELETE") for m, _ in q.log))

    def test_too_many_empty_sparse_vectors_fail_the_build(self):
        pts = [point(i, "/bylaws/uk/a.pdf", i, "के लिए") for i in range(1, 4)]  # stopwords only: empty sparse
        q = FakeQdrant(pts)
        with self.assertRaises(cb.BuildError) as e:
            cb.build(config(), "20261215", q, self.registry())
        self.assertIn("sparse", str(e.exception))


class Alias(unittest.TestCase):
    def test_alias_swap_body_is_one_atomic_request(self):
        body = cb.alias_actions("bylaws_live", "bylaws_hybrid_v1_20261215", previous="trijya_bylaws_e5")
        self.assertEqual(body["actions"][0], {"delete_alias": {"alias_name": "bylaws_live"}})
        self.assertEqual(body["actions"][1], {"create_alias": {"collection_name": "bylaws_hybrid_v1_20261215", "alias_name": "bylaws_live"}})
        first = cb.alias_actions("bylaws_live", "trijya_bylaws_e5")
        self.assertEqual(len(first["actions"]), 1)


if __name__ == "__main__":
    unittest.main()
