"""Clean context prefix (plan ST2.06.02): the struct v2 chunker never builds a
prefix from raw extracted titles; the prefix comes from the projection
(approved registry fields) and a garbled one stops the file."""
import pytest

from forge_ingest import garble
from forge_ingest import struct_v2 as S
from forge_ingest.layout import HEADING, TEXT, Block

GARBLED_BIS = "मानकीकृत वनमााण एिं भिन वनयमािली"  # the garbled BIS SP 73 Hindi title seen in 44,907 prefixes


def test_detector():
    assert garble.garbled(f"[{GARBLED_BIS} | Uttarakhand]")
    assert not garble.garbled("[Uttarakhand Building Bye-laws | Uttarakhand | principal | 2016 | 3.2 Setbacks]")
    assert not garble.garbled("[उत्तराखण्ड भवन उपविधि | Uttarakhand]")
    assert garble.count(["[ok]", f"[{GARBLED_BIS}]", ""]) == 1


def test_chunker_prefix_is_empty_until_projection():
    res = S.chunk_blocks([Block(HEADING, 1, GARBLED_BIS), Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots.")])
    assert all(u.prefix == "" for u in res.units)


def test_apply_prefixes_takes_projection_prefix():
    res = S.chunk_blocks([Block(HEADING, 1, "3.2 Setbacks"), Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots.")])
    pls = [{"contextPrefix": "[UK Bye-laws | Uttarakhand | 3.2 Setbacks]"} for _ in res.units]
    S.apply_prefixes(res.units, pls)
    assert res.units[0].prefix == "[UK Bye-laws | Uttarakhand | 3.2 Setbacks]"
    assert res.units[0].embed_text.startswith("[UK Bye-laws")


def test_garbled_prefix_raises():
    res = S.chunk_blocks([Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots.")])
    with pytest.raises(S.GarbledPrefixError):
        S.apply_prefixes(res.units, [{"contextPrefix": f"[{GARBLED_BIS}]"}])


def test_prefix_not_embedded_when_switched_off(monkeypatch):
    monkeypatch.setenv("FORGE_EMBED_PREFIX", "0")
    res = S.chunk_blocks([Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots.")])
    S.apply_prefixes(res.units, [{"contextPrefix": "[UK]"}])
    assert res.units[0].prefix == "[UK]"
    assert not res.units[0].embed_text.startswith("[UK]")


def test_lang_and_script_per_unit():
    res = S.chunk_blocks([Block(TEXT, 1, "Setbacks shall be as in the table below for all residential plots."),
                          Block(HEADING, 2, "5.1 ऊँचाई"), Block(TEXT, 2, "भवन की अधिकतम ऊँचाई सड़क की चौड़ाई के डेढ़ गुना से अधिक नहीं होगी।")])
    langs = [(u.lang, u.script) for u in res.units]
    assert langs == [("en", "Latn"), ("hi", "Deva")]


def _cases():
    import json
    import pathlib
    return json.loads((pathlib.Path(__file__).parent / "fixtures" / "garble-cases.json").read_text(encoding="utf-8"))


def test_detector_shared_cases():
    """The S2.06 build stopped 26 Hindi files on real words: "भिन\\b" matched
    inside "विभिन्न"/"भिन्न" because a virama is not a word character. The same
    cases drive the TS port (tests/unit/garble.test.ts)."""
    c = _cases()
    assert [s for s in c["garbled"] if not garble.garbled(s)] == []
    assert [s for s in c["clean"] if garble.garbled(s)] == []
