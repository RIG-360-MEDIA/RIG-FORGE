"""Two queues may name the same paper. Only one reader opens it, and a reader that is gone holds nothing back."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

pytest.importorskip("wordfreq")
from forge_memory.db import login  # noqa: E402
from forge_memory.read import run  # noqa: E402


def test_a_paper_is_read_by_one_reader_at_a_time(settings, library):
    with login(settings, library, "worker", autocommit=True) as first:
        assert run._mine(first, "a" * 64)
        with login(settings, library, "worker", autocommit=True) as second:
            assert not run._mine(second, "a" * 64)
            assert run._mine(second, "b" * 64)
    with login(settings, library, "worker", autocommit=True) as third:
        assert run._mine(third, "a" * 64)
