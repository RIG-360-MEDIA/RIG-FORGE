"""Copy clusters (plan P2 ST2.05.01, AR2-08): exact copies by normalised text
hash are merged; near copies (MinHash, Jaccard >= 0.9) are proposals only,
and a near pair whose figures differ is NEVER merged."""
import csv
import io

from forge_ingest import near_dup as N

BASE = ("The minimum front setback for plots above 500 square metres shall be 6.0 metres and the maximum ground "
        "coverage shall be 40 percent of the plot area. Parking shall be provided at 1.5 equivalent car spaces per "
        "100 square metres of built up area. Height shall not exceed 15 metres without fire clearance from the "
        "competent authority, and basements shall be set back from the property line on all sides. ")


def unit(doc, i, text, state):
    return {"docId": doc, "chunkIndex": i, "text": text, "state": state}


def test_identical_texts_one_cluster_with_every_document():
    units = [unit(f"bis-{s}", 0, BASE, f"State {s}") for s in range(36)] + [unit("other", 0, "Something else entirely about lifts.", "UP")]
    res = N.build_clusters(units)
    exact = [c for c in res["clusters"] if c["method"] == "exact"]
    assert len(exact) == 1
    c = exact[0]
    assert len(c["docIds"]) == 36 and len(c["states"]) == 36
    assert c["status"] == "confirmed" and c["confirmedBy"] == "rule:exact-hash"
    assert c["textHash"] == N.text_hash(BASE)


def test_whitespace_and_unicode_forms_are_the_same_text():
    nfd = "भवन की ऊँचाई" + chr(0x0915) + chr(0x093C)
    nfc = "भवन  की ऊँचाई" + chr(0x0958) + "\n"
    assert N.text_hash(nfd) == N.text_hash(nfc)
    res = N.build_clusters([unit("a", 0, nfd, "UK"), unit("b", 0, nfc, "UP")])
    assert [c["method"] for c in res["clusters"]] == ["exact"]


def test_differs_only_in_a_figure_is_never_merged():
    other = BASE.replace("1.5 equivalent", "2.0 equivalent")
    assert N.jaccard(N.shingles(BASE), N.shingles(other)) >= 0.9
    res = N.build_clusters([unit("bis-uk", 0, BASE, "Uttarakhand"), unit("bis-up", 0, other, "Uttar Pradesh")])
    merged = [c for c in res["clusters"] if c["status"] in ("confirmed", "proposed")]
    assert merged == []
    flagged = [c for c in res["clusters"] if c["status"] == "differs_in_figures"]
    assert len(flagged) == 1 and sorted(flagged[0]["docIds"]) == ["bis-uk", "bis-up"]
    assert N.figure_diff_check(res["clusters"], res["texts"]) == []


def test_near_copy_without_figure_change_is_a_proposal():
    other = BASE.replace("competent authority", "competent Authority concerned")
    res = N.build_clusters([unit("a", 0, BASE, "UK"), unit("b", 0, other, "UP")])
    near = [c for c in res["clusters"] if c["method"] == "minhash"]
    assert len(near) == 1
    assert near[0]["status"] == "proposed" and near[0]["confirmedBy"] is None
    assert near[0]["jaccard"] >= 0.9


def test_unrelated_texts_no_cluster():
    res = N.build_clusters([unit("a", 0, BASE, "UK"), unit("b", 0, "Fire tenders need 6 m wide access roads on two sides.", "UP")])
    assert res["clusters"] == []


def test_figures_hindi_digits_and_separators():
    assert N.figures("FAR 1.5, plot 2,000 sqm, १५ मीटर") == N.figures("FAR 1.5, plot 2000 sqm, 15 मीटर")
    assert N.figures("1.5") != N.figures("2.0")


def test_figure_diff_check_catches_a_bad_merge():
    texts = {("a", 0): "coverage 40 percent", ("b", 0): "coverage 45 percent"}
    bad = [{"id": "x", "method": "minhash", "status": "confirmed", "members": [{"docId": "a", "chunkIndex": 0}, {"docId": "b", "chunkIndex": 0}]}]
    assert N.figure_diff_check(bad, texts) == ["x"]


def test_review_list_is_by_document_pair():
    a2 = BASE.replace("competent authority", "competent Authority concerned")
    second = "Rain water harvesting is mandatory for every plot of 300 square metres and above, with a recharge pit of the size given in the table below and a filter chamber before it."
    second2 = second.replace("filter chamber", "filter Chamber")
    res = N.build_clusters([unit("a", 0, BASE, "UK"), unit("a", 1, second, "UK"), unit("b", 0, a2, "UP"), unit("b", 1, second2, "UP")])
    rows = N.review_rows(res["pairs"])
    assert len(rows) == 1 and rows[0]["docA"] == "a" and rows[0]["docB"] == "b" and rows[0]["pairs"] == 2
    buf = io.StringIO()
    N.write_review_csv(rows, buf)
    assert next(csv.reader(io.StringIO(buf.getvalue())))[:3] == ["docA", "docB", "pairs"]
