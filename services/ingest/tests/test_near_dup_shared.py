"""RT-B-11: #39 (page fingerprints for the ingest skip) and #43 (copy
clusters) ship ONE near_dup.py, identical on both branches, so neither
overwrites the other when both merge. This file is identical on both too."""
from forge_ingest import near_dup as N


def test_both_parts_are_in_the_one_module():
    for name in ("fingerprints", "containment", "Registry"):      # Part 2 (#39)
        assert hasattr(N, name), name
    for name in ("shingles", "build_clusters", "figure_diff_check", "main"):  # Part 1 (#43)
        assert hasattr(N, name), name


def test_the_ingest_part_needs_no_registry_module():
    # Part 2 must work on a branch without forge_ingest.projection (#41).
    assert N.fingerprints(["x" * 300]) and N.containment(["a"], ["a"]) == 1.0
