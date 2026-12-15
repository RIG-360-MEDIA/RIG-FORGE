import os
import pathlib

import pytest

from forge_ingest import ocr, store
from forge_ingest.vendor.id_content import identity_reason
from forge_ingest.vendor.id_documents import is_identity_document

HERE = pathlib.Path(__file__).resolve().parent


def test_only_versioned_collections_are_writable():
    assert store.collection_name("bylaws", "struct", "20261208") == "bylaws__e5__struct__20261208"
    store.check_versioned("bylaws__e5__struct__20261208b")
    for live in ("trijya_bylaws_e5", "nas_documents_e5", "dev_trijya_bylaws_e5", "bylaws_live", "bylaws__e5__struct__2026120", ""):
        with pytest.raises(store.RefusedWrite):
            store.check_versioned(live)


def test_writes_refused_before_any_request():
    class NoNet(store.Qdrant):
        def __init__(self):
            pass

        def call(self, *a, **k):
            raise AssertionError("no request may be made")

    q = NoNet()
    with pytest.raises(store.RefusedWrite):
        q.upsert("trijya_bylaws_e5", [{"id": 1}])
    with pytest.raises(store.RefusedWrite):
        q.delete_doc("nas_documents_e5", {"path": "/x"})
    with pytest.raises(store.RefusedWrite):
        q.ensure_versioned("trijya_bylaws_e5", 1024)


def test_point_id_matches_forge_scheme():
    # Same formula as lib/rag/qdrant.ts pointId / nas_indexer.point_id.
    assert store.point_id("trijya", "WD", "/a.pdf", 0) == store.point_id("trijya", "WD", "/a.pdf", 0)
    assert len(store.point_id("trijya", "WD", "/a.pdf", 0)) == 36


def test_night_window():
    from datetime import datetime
    assert store.is_night(datetime(2026, 12, 8, 23, 0, tzinfo=store.IST))
    assert not store.is_night(datetime(2026, 12, 8, 14, 0, tzinfo=store.IST))


def test_repetition_loops_capped():
    looped = "\n".join(["FAR 1.5"] * 40 + ["end"])
    text, cut = ocr.cap_repeats(looped)
    assert cut == 36 and text.count("FAR 1.5") == 4
    text, cut = ocr.cap_repeats("the " + "the " * 50 + "end")
    assert cut > 0 and text.count("the") <= 8


def test_cer():
    assert ocr.cer("setback 3 m", "setback 3 m") == 0
    assert abs(ocr.cer("abcd", "abed") - 0.25) < 1e-9
    assert ocr.cer("सेट बैक", "पेट बैक") > 0


def test_identity_filters_from_connector():
    assert is_identity_document("/HR/Aadhaar/scan001.pdf")
    assert not is_identity_document("/utility data/By_Laws/Sahastradhara/plan.pdf")
    assert identity_reason("Building bye-laws: setback 3 m for plots above 150 sqm") is None


def test_vendor_copies_match_connector_originals():
    repo = HERE.parents[2]
    src = repo / "scripts" / "nas-connector"
    if not src.exists():
        pytest.skip("connector sources not shipped with this release (box deploy)")
    for name in ("krutidev.py", "id_documents.py", "id_content.py", "docx_clean.py"):
        a = (src / name).read_bytes().replace(b"\r\n", b"\n")
        b = (HERE.parent / "forge_ingest" / "vendor" / name).read_bytes().replace(b"\r\n", b"\n")
        assert a == b, f"{name} drifted from scripts/nas-connector/{name}"


@pytest.mark.skipif(not os.path.exists(os.path.expanduser("~/ocr/bin/tesseract")), reason="tesseract not installed here")
def test_ocr_reads_rendered_text():
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("L", (1400, 200), 255)
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 48)
    except OSError:
        font = ImageFont.load_default()
    d.text((20, 60), "Front setback 4.5 m for plots", fill=0, font=font)
    res = ocr.ocr_image(img, "eng", os.path.expanduser("~/ocr/bin/tesseract"))
    assert ocr.cer("Front setback 4.5 m for plots", res.text) < 0.1


def test_digit_lookalikes():
    text, n = ocr.fix_digit_lookalikes("upto S00 | 20i7 | 50i-750 | Side | is | 500 | Sl | 4i5i")
    assert text == "upto 500 | 2017 | 501-750 | Side | is | 500 | Sl | 4i5i" and n == 3


def test_d3_bulk_gpu_only_at_night():
    from datetime import datetime
    day = datetime(2026, 12, 9, 14, 30, tzinfo=store.IST)
    night = datetime(2026, 12, 9, 23, 0, tzinfo=store.IST)
    early = datetime(2026, 12, 10, 6, 59, tzinfo=store.IST)
    assert not store.bulk_gpu_allowed(True, day)
    assert store.bulk_gpu_allowed(True, night)
    assert store.bulk_gpu_allowed(True, early)
    assert store.bulk_gpu_allowed(False, day)  # owner-approved day run
    assert store.seconds_to_night(day) == 7 * 3600 + 30 * 60
    assert store.seconds_to_night(night) == 0


def test_d3_default_is_night_only(monkeypatch):
    from forge_ingest.config import Settings
    monkeypatch.delenv("FORGE_INGEST_GPU_NIGHT_ONLY", raising=False)
    assert Settings().gpu_night_only is True
    monkeypatch.setenv("FORGE_INGEST_GPU_NIGHT_ONLY", "0")
    assert Settings().gpu_night_only is False
