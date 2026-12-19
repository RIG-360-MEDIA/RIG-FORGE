"""OCR engine interface, adapters and routing (plan AR3-04, ST3.03.01).

Contract tests run on RECORDED engine outputs (no GPU, no live model); the
Tesseract adapter reads a real rendered page because CI installs Tesseract.
"""
import io
import json
import os
import shutil
import time

import pytest

from forge_ingest import ocr_engines as E

PNG = b"\x89PNG fake page bytes"


def _recorded():
    return E.RecordedEngine("paddleocr_vl", {
        E.page_key(PNG): {"text": "FAR 1.8\nPlot 1500 sqm", "words": [["FAR", [10, 10, 40, 20], 96.0]], "confidence": 93.0},
    }, version="1.8-recorded")


def test_contract_result_shape():
    r = _recorded().read(PNG)
    assert isinstance(r, E.EngineResult)
    assert r.engine == "paddleocr_vl" and r.version == "1.8-recorded"
    assert r.text.startswith("FAR 1.8")
    assert r.words[0] == E.Word("FAR", (10.0, 10.0, 40.0, 20.0), 96.0)
    assert not r.catastrophic


def test_unrecorded_page_is_an_error_not_an_empty_success():
    with pytest.raises(KeyError):
        _recorded().read(b"other page")


def test_catastrophic_results():
    assert E.EngineResult("x", "1", "", (), None, 90.0, 0.1).catastrophic  # empty
    assert E.EngineResult("x", "1", "plot area 150", (), None, 12.0, 0.1).catastrophic  # low confidence
    loop = "\n".join(["setback 3 m"] * 40)
    assert E.EngineResult("x", "1", loop, (), None, None, 0.1).catastrophic  # repetition loop


def test_routing_default_is_tesseract_everywhere():
    routing = E.load_routing(None)
    for route in ("ocr", "convert", "drawing"):
        assert E.engine_for(route, "latin", routing) == "tesseract"


def test_routing_follows_the_decision_file(tmp_path):
    decision = {"version": "e1-test", "routes": {"*": "tesseract", "ocr": "paddleocr_vl", "ocr:devanagari": "qwen3_vl"}}
    path = tmp_path / "e1-decision.json"
    path.write_text(json.dumps(decision))
    routing = E.load_routing(str(path))
    assert E.engine_for("ocr", "devanagari", routing) == "qwen3_vl"
    assert E.engine_for("ocr", "latin", routing) == "paddleocr_vl"
    assert E.engine_for("convert", "devanagari", routing) == "tesseract"


def test_routing_rejects_unknown_engine(tmp_path):
    path = tmp_path / "bad.json"
    path.write_text(json.dumps({"routes": {"*": "some_cloud_ocr"}}))
    with pytest.raises(ValueError):
        E.load_routing(str(path))


def test_vlm_endpoint_must_be_on_our_network():
    for url in ("http://127.0.0.1:8080/v1", "http://100.72.225.89:8000/v1", "http://10.0.0.5:9000", "http://localhost:8000"):
        assert E.validate_private_endpoint(url) == url
    for url in ("https://api.example.com/v1", "http://8.8.8.8:80", "ftp://127.0.0.1", "http://169.254.169.254/latest"):
        with pytest.raises(E.RefusedEndpoint):
            E.validate_private_endpoint(url)


def test_vlm_adapter_parses_an_openai_style_reply(monkeypatch):
    sent = {}

    def fake_post(url, body, timeout):
        sent["url"], sent["body"] = url, body
        return {"choices": [{"message": {"content": "भवन की ऊंचाई 15 मीटर"}}]}

    eng = E.VlmHttpEngine("qwen3_vl", "http://127.0.0.1:8000/v1", "qwen3-vl-8b", post=fake_post)
    r = eng.read(PNG)
    assert r.text == "भवन की ऊंचाई 15 मीटर" and r.engine == "qwen3_vl" and r.words == ()
    assert sent["url"].endswith("/chat/completions")
    assert sent["body"]["model"] == "qwen3-vl-8b"
    assert "base64" in json.dumps(sent["body"])


def test_vlm_unreachable_raises_engine_unavailable():
    def down(url, body, timeout):
        raise OSError("connection refused")

    eng = E.VlmHttpEngine("paddleocr_vl", "http://127.0.0.1:9/v1", "m", post=down)
    with pytest.raises(E.EngineUnavailable):
        eng.read(PNG)


def test_vlm_out_of_memory_is_reported_as_oom():
    def oom(url, body, timeout):
        raise E.HttpError(500, "CUDA out of memory. Tried to allocate 2.00 GiB")

    with pytest.raises(E.EngineOOM):
        E.VlmHttpEngine("qwen3_vl", "http://127.0.0.1:8000/v1", "m", post=oom).read(PNG)


def test_paid_adapter_refuses_non_public_pages_and_when_off(tmp_path):
    counter = tmp_path / "paid-count.txt"
    off = E.PaidEngine("paid_x", enabled=False, cap_pages=10, counter_path=str(counter))
    with pytest.raises(E.RefusedPage):
        off.read(PNG, doc_public=True)
    on = E.PaidEngine("paid_x", enabled=True, cap_pages=10, counter_path=str(counter))
    with pytest.raises(E.RefusedPage):  # a NAS page is never public
        on.read(PNG, doc_public=False)
    counter.write_text("10")
    with pytest.raises(E.RefusedPage):  # cap reached
        on.read(PNG, doc_public=True)


def test_timeout_turns_into_page_timeout():
    class Slow:
        name, version = "slow", "1"

        def read(self, png, **kw):
            time.sleep(2)

    with pytest.raises(E.PageTimeout):
        E.read_with_timeout(Slow(), PNG, timeout_s=0.2)


def test_build_engine_names():
    assert isinstance(E.build_engine("tesseract", tesseract_cmd="x", lang="eng"), E.TesseractEngine)
    with pytest.raises(ValueError):
        E.build_engine("nope")


@pytest.mark.skipif(not shutil.which("tesseract"), reason="tesseract not installed")
def test_tesseract_adapter_reads_a_rendered_page():
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("L", (1400, 300), 255)
    d = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("DejaVuSans.ttf", 48)
    except OSError:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 48)
    d.text((40, 100), "Front setback 4.5 m plot 1500", fill=0, font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    eng = E.TesseractEngine(cmd=shutil.which("tesseract"), lang="eng")
    r = eng.read(buf.getvalue())
    assert "1500" in r.text and "4.5" in r.text
    assert r.words and all(len(w.bbox) == 4 for w in r.words)
    assert r.engine == "tesseract" and r.version
