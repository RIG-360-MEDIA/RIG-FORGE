"""Gap A10: python test_qdrant_policy.py (no dependencies)."""
import os
import unittest

from qdrant_policy import qdrant_call_allowed as ok


class QdrantProxyPolicy(unittest.TestCase):
    def setUp(self):
        os.environ.pop("QDRANT_PROXY_COLLECTIONS", None)

    def test_forge_calls_pass(self):
        for m, p in [
            ("GET", "collections/nas_documents_e5/exists"),
            ("GET", "collections/nas_documents_e5"),
            ("POST", "collections/nas_documents_e5/points/search"),
            ("POST", "collections/nas_documents_e5/points/scroll"),
            ("POST", "collections/nas_documents_e5/points"),
            ("POST", "collections/nas_documents_e5/points/delete"),
            ("PUT", "collections/nas_documents_e5/points"),
            ("PUT", "collections/nas_documents_e5/index"),
            ("POST", "collections/trijya_bylaws_e5/points/payload"),  # set_payload (registry sync)
            ("PUT", "collections/dev_nas_documents_e5"),
        ]:
            self.assertTrue(ok(m, p)[0], f"{m} {p}")

    def test_destructive_calls_refused(self):
        for m, p in [
            ("DELETE", "collections/nas_documents_e5"),
            ("PUT", "collections/nas_documents_e5"),  # recreate a live collection
            ("PATCH", "collections/nas_documents_e5"),
            ("POST", "collections/nas_documents_e5/snapshots"),
            ("DELETE", "collections/nas_documents_e5/snapshots/x.snapshot"),
            ("POST", "collections/aliases"),
            ("POST", "snapshots"),
            ("PUT", "collections/nas_documents_e5/points/payload"),
            ("POST", "collections/nas_documents_e5/points/payload/clear"),
            ("POST", "collections/nas_documents_e5/points/payload/delete"),
            ("PUT", "collections/trijya_bylaws_e5/points/payload"),  # overwrite
            ("DELETE", "collections/nas_documents_e5/index/path"),
            ("GET", "cluster"),
            ("GET", "telemetry"),
            ("POST", "collections/../snapshots"),
            ("GET", ""),
        ]:
            self.assertFalse(ok(m, p)[0], f"{m} {p}")

    def test_collection_allow_list(self):
        os.environ["QDRANT_PROXY_COLLECTIONS"] = "nas_documents_e5,trijya_bylaws_e5"
        self.assertTrue(ok("POST", "collections/trijya_bylaws_e5/points/search")[0])
        self.assertFalse(ok("POST", "collections/other_product/points/search")[0])


if __name__ == "__main__":
    unittest.main()
