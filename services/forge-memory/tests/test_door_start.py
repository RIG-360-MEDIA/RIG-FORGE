"""The door is started with few threads for the search model: with all of them a search takes many seconds as soon as the computer is busy."""

from __future__ import annotations

import re
from pathlib import Path

UNIT = (Path(__file__).parent.parent / "deploy" / "forge-door.service").read_text("utf-8")


def test_the_door_gets_four_threads_and_does_not_start_with_too_many():
    assert re.search(r"^Environment=OMP_NUM_THREADS=4$", UNIT, re.M)
    check = re.search(r"^ExecStartPre=/usr/bin/test (.+)$", UNIT, re.M)
    assert check and check[1] == "${OMP_NUM_THREADS} -ge 1 -a ${OMP_NUM_THREADS} -le 8"
    assert UNIT.index("ExecStartPre=") < UNIT.index("ExecStart=")
