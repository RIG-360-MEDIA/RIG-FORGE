"""Rule extractors for registry metadata (plan P2 ST2.03.01, AR2-04): state,
city, notification number, dates, year, instrument kind and authoritative
language from a document's first pages, each with a page/character span and a
confidence. Fixtures are gazette and title-page headers in the shapes the
library holds (English, Hindi, mixed). Field-level accuracy is reported."""
from collections import Counter

import pytest

from forge_ingest import metadata as M

# (first pages, expected fields; a field absent from `want` must NOT be proposed)
FIXTURES = [
    (["GOVERNMENT OF UTTARAKHAND\nHousing Department\nNotification No. 1294/V-2/2016-55(Housing)/2014\nDehradun, dated 12th March, 2016\nUttarakhand Building Construction and Development Bye-laws, 2016"],
     {"jurisdictionState": "Uttarakhand", "jurisdictionCity": "Dehradun", "notificationNo": "1294/V-2/2016-55(Housing)/2014", "gazetteDate": "2016-03-12", "year": 2016, "instrumentKind": "principal"}),
    (["उत्तर प्रदेश शासन\nआवास एवं शहरी नियोजन अनुभाग-3\nसंख्या: 2133/आठ-3-2018\nलखनऊ, दिनांक 07 जनवरी, 2022\nशासनादेश"],
     {"jurisdictionState": "Uttar Pradesh", "jurisdictionCity": "Lucknow", "notificationNo": "2133/आठ-3-2018", "gazetteDate": "2022-01-07", "instrumentKind": "government_order"}),
    (["MINISTRY OF HOUSING AND URBAN AFFAIRS\nModel Building Bye-Laws, 2016\nTown and Country Planning Organisation, New Delhi"],
     {"year": 2016, "instrumentKind": "model"}),  # a model text has no jurisdiction (the issuing office's city is not one)
    (["DRAFT\nHaryana Building Code, 2017\nNotification S.O. 1234, dated 07.04.2017"],
     {"jurisdictionState": "Haryana", "notificationNo": "S.O. 1234", "gazetteDate": "2017-04-07", "year": 2017, "instrumentKind": "draft"}),
    (["उत्तराखण्ड शासन\nआवास अनुभाग-2\nप्रारूप\nभवन निर्माण एवं विकास उपविधि, 2025"],
     {"jurisdictionState": "Uttarakhand", "year": 2025, "instrumentKind": "draft"}),
    (["Dehradun Master Plan 2041 (MP 2041 Dehradun)\nMussoorie Dehradun Development Authority"],
     {"jurisdictionState": "Uttarakhand", "jurisdictionCity": "Dehradun", "instrumentKind": "principal"}),
    (["GREATER NOIDA INDUSTRIAL DEVELOPMENT AUTHORITY\nBuilding Regulations, 2010 (Amended 2018)\nFor plot 2000 sqm and above the ground coverage shall be 40%"],
     {"jurisdictionState": "Uttar Pradesh", "jurisdictionCity": "Greater Noida", "year": 2010, "instrumentKind": "principal"}),
    (["Set up of the committee\nThe Authority shall set up a single window for approvals.\nGeneral Development Control Regulations"],
     {"instrumentKind": "principal"}),
    (["GOVERNMENT OF MAHARASHTRA\nUrban Development Department\nNotification No. TPS-1818/CR-236/18/UD-13\nMumbai, dated 2nd December, 2020\nUnified Development Control and Promotion Regulations for Maharashtra State\nThe English version shall prevail."],
     {"jurisdictionState": "Maharashtra", "jurisdictionCity": "Mumbai", "notificationNo": "TPS-1818/CR-236/18/UD-13", "gazetteDate": "2020-12-02", "instrumentKind": "principal", "authoritativeLanguage": "en"}),
    (["THE GAZETTE OF INDIA : EXTRAORDINARY\nG.S.R. 512(E), dated the 30th April, 2026\nThe National Building Code of India 2016 is withdrawn with effect from 30 April 2026."],
     {"notificationNo": "G.S.R. 512(E)", "gazetteDate": "2026-04-30", "effectiveFrom": "2026-04-30", "instrumentKind": "notification"}),
    (["Government of Karnataka\nAmendment to the Bangalore Mahanagara Palike Building Bye-laws, 2003\nNo. UDD 245 BEM 2019, Bengaluru, dated 15-06-2019"],
     {"jurisdictionState": "Karnataka", "jurisdictionCity": "Bengaluru", "notificationNo": "UDD 245 BEM 2019", "gazetteDate": "2019-06-15", "year": 2003, "instrumentKind": "amendment"}),
    (["CIRCULAR\nJaipur Development Authority\nNo. JDA/2021/455\nDate: 2021-08-09"],
     {"jurisdictionState": "Rajasthan", "jurisdictionCity": "Jaipur", "notificationNo": "JDA/2021/455", "gazetteDate": "2021-08-09", "instrumentKind": "circular"}),
    (["Compiled Building Bye-laws of Uttarakhand (as amended up to 2024)\nCompiled by MDDA"],
     {"jurisdictionState": "Uttarakhand", "instrumentKind": "consolidation"}),
    (["हिमाचल प्रदेश सरकार\nनगर एवं ग्राम योजना विभाग\nअधिसूचना\nशिमला-2, दिनांक 15 सितम्बर, 2016\nहिन्दी पाठ मान्य होगा।"],
     {"jurisdictionState": "Himachal Pradesh", "jurisdictionCity": "Shimla", "gazetteDate": "2016-09-15", "instrumentKind": "notification", "authoritativeLanguage": "hi"}),
    (["Building bye-laws of the U.P. Housing and Development Board\nThis shall come into force with effect from 1st April, 2019.\nLucknow Development Authority"],
     {"jurisdictionState": "Uttar Pradesh", "jurisdictionCity": "Lucknow", "effectiveFrom": "2019-04-01", "instrumentKind": "principal"}),
    (["BUREAU OF INDIAN STANDARDS\nSP 73 : 2023\nStandardized Development and Building Regulations 2023 (Model)"],
     {"year": 2023, "instrumentKind": "model"}),
    (["The Kerala Municipality Building Rules, 2019\nThiruvananthapuram, 8th November, 2019\nG.O.(P) No. 150/2019/LSGD"],
     {"jurisdictionState": "Kerala", "jurisdictionCity": "Thiruvananthapuram", "notificationNo": "G.O.(P) No. 150/2019/LSGD", "gazetteDate": "2019-11-08", "year": 2019, "instrumentKind": "government_order"}),
    (["Gujarat\nComprehensive General Development Control Regulations - 2017\nAhmedabad Urban Development Authority\nNotification dated 12-10-2017"],
     {"jurisdictionState": "Gujarat", "jurisdictionCity": "Ahmedabad", "gazetteDate": "2017-10-12", "year": 2017, "instrumentKind": "principal"}),
    (["उत्तर प्रदेश\nभवन निर्माण एवं विकास उपविधि-2008\nसंशोधन\nदिनांक ०३ मार्च, २०११"],
     {"jurisdictionState": "Uttar Pradesh", "gazetteDate": "2011-03-03", "year": 2008, "instrumentKind": "amendment"}),
    (["Delhi Development Authority\nUnified Building Bye Laws for Delhi 2016\nNew Delhi, 22nd March 2016"],
     {"jurisdictionState": "Delhi", "jurisdictionCity": "Delhi", "gazetteDate": "2016-03-22", "year": 2016, "instrumentKind": "principal"}),
    (["Table 4: Setbacks\nPlot area 500 to 1000 sq m\nFront 6.0 m, Rear 3.0 m"],
     {}),
    (["Punjab Urban Planning and Development Building Rules, 2021\nChandigarh, the 27th August, 2021\nNo. 12/22/2021-1HG2/1234"],
     {"jurisdictionState": "Punjab", "jurisdictionCity": "Chandigarh", "notificationNo": "12/22/2021-1HG2/1234", "gazetteDate": "2021-08-27", "year": 2021, "instrumentKind": "principal"}),
]


def _values(props):
    by = {}
    for p in props:
        by.setdefault(p["field"], p)
    return {k: v["value"] for k, v in by.items()}


@pytest.mark.parametrize("pages,want", FIXTURES, ids=[f"fx{i:02d}" for i in range(len(FIXTURES))])
def test_fixture(pages, want):
    got = _values(M.extract(pages))
    for field, value in want.items():
        assert got.get(field) == value, f"{field}: got {got.get(field)!r}, want {value!r}"
    extra = set(got) - set(want)
    assert not extra, f"proposed fields not expected: {sorted(extra)} -> {[got[f] for f in sorted(extra)]}"


def test_field_accuracy_report(capsys):
    right, total = Counter(), Counter()
    for pages, want in FIXTURES:
        got = _values(M.extract(pages))
        for f in set(want) | set(got):
            total[f] += 1
            right[f] += int(got.get(f) == want.get(f))
    with capsys.disabled():
        print("\nfield accuracy on fixtures: " + ", ".join(f"{f} {right[f]}/{total[f]}" for f in sorted(total)))
    assert all(right[f] / total[f] >= 0.95 for f in total)


def test_every_proposal_has_a_span_that_quotes_the_page():
    for pages, _ in FIXTURES:
        for p in M.extract(pages):
            s = p["sourceSpan"]
            assert pages[s["page"] - 1][s["start"]:s["end"]] == s["quote"] and s["quote"].strip()
            assert 0 < p["confidence"] <= 1 and p["source"] == "rule"


def test_adversarial_cases():
    assert "jurisdictionState" not in _values(M.extract(["Set up a committee. Then set UP the board? No: setup."])) or \
        _values(M.extract(["Set up a committee."])).get("jurisdictionState") is None
    assert _values(M.extract(["MP 2041 Dehradun"])).get("jurisdictionState") == "Uttarakhand"
    assert "year" not in _values(M.extract(["Plot 2000 sqm and above: coverage 40%"]))
    assert _values(M.extract(["Plot 2000 sqm"])).get("gazetteDate") is None


def test_unique_hit_is_high_confidence_conflict_is_low():
    hi = [p for p in M.extract(["Government of Uttarakhand\nUttarakhand Bye-laws"]) if p["field"] == "jurisdictionState"][0]
    lo = [p for p in M.extract(["Government of Uttarakhand\nas adopted from Uttar Pradesh rules\nUttarakhand"]) if p["field"] == "jurisdictionState"][0]
    assert hi["confidence"] >= 0.9 and lo["confidence"] < 0.9 and lo["value"] == "Uttarakhand"
