"""Plan ST6.06.02: python test_dedupe_acl.py (no dependencies).
Copies merge into one point only when every path shares the same folder
policies; deduplication never widens access."""
import unittest

import nas_projection as P

POLICIES = [
    {"id": "hr", "server": None, "pathPrefix": "/HR", "isActive": True},
    {"id": "acc", "server": "nas1", "pathPrefix": "/Accounts", "isActive": True},
    {"id": "old", "server": None, "pathPrefix": "/Projects", "isActive": False},
]
TEXT = "Salary structure for the design team, 2024"


class DedupeAcl(unittest.TestCase):
    def test_policy_group(self):
        self.assertEqual(P.policy_group("nas1", "/hr/x.pdf", POLICIES), ("hr",))
        self.assertEqual(P.policy_group("nas2", "/Accounts/x.pdf", POLICIES), ())  # policy is for nas1 only
        self.assertEqual(P.policy_group("nas1", "/Projects/x.pdf", POLICIES), ())  # inactive policy

    def test_copies_under_different_policies_stay_separate(self):
        units = [{"server": "nas1", "path": "/HR/pay.pdf", "text": TEXT},
                 {"server": "nas1", "path": "/Projects/team/pay.pdf", "text": TEXT},
                 {"server": "nas2", "path": "/Backup/pay.pdf", "text": TEXT}]
        clusters = P.copy_clusters(units, POLICIES)
        self.assertEqual(len(clusters), 2)
        hr = next(c for c in clusters if c.policy_group == ("hr",))
        self.assertEqual(hr.paths, (("nas1", "/HR/pay.pdf"),))
        open_ = next(c for c in clusters if c.policy_group == ())
        self.assertEqual(open_.paths, (("nas1", "/Projects/team/pay.pdf"), ("nas2", "/Backup/pay.pdf")))
        self.assertEqual(P.widened(clusters, POLICIES), [])

    def test_merged_point_keeps_every_path_folder(self):
        units = [{"server": "nas1", "path": "/A/x.pdf", "text": TEXT}, {"server": "nas2", "path": "/B/x.pdf", "text": " " + TEXT}]
        [c] = P.copy_clusters(units, POLICIES)
        keys = P.cluster_acl_folders(c)
        self.assertIn("nas1|/a", keys)
        self.assertIn("nas2|/b", keys)
        self.assertEqual(c.copy_count, 1)

    def test_widening_check_catches_a_bad_merge(self):
        bad = P.Cluster("h", ("hr",), (("nas1", "/HR/pay.pdf"), ("nas1", "/Projects/pay.pdf")))
        self.assertEqual(len(P.widened([bad], POLICIES)), 1)

    def test_duplicate_share_reported(self):
        units = [{"server": "s", "path": f"/p/{i}.pdf", "text": TEXT if i < 3 else f"text {i}"} for i in range(6)]
        clusters = P.copy_clusters(units, [])
        self.assertEqual(P.duplicate_share(units, clusters), 2 / 6)


if __name__ == "__main__":
    unittest.main()
