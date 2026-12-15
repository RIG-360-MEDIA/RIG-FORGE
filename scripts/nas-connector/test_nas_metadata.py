"""Plan ST6.05.02: python test_nas_metadata.py (no dependencies).

Forty fixture documents (file name + first-page text, made for the test, no
client data) with hand labels for the fields the rules must find; fields not
labelled must not be guessed."""
import unittest

import nas_metadata as M

TB = "DRG. NO.: {no}\nTITLE: {title}\nSCALE 1:100\nREV: {rev} 12/03/2022\nDRAWN BY: AK  CHECKED BY: PS\n{stage}"
LETTER = "Ref. No.: {ref}\nDated: {date}\nTo,\n{to}\nSubject: {sub}\nDear Sir,\nPlease find enclosed the drawings.\nYours faithfully,"
CONTRACT = ("THIS AGREEMENT is made on {date} between {a} (the Client) and {b}, Architects.\nThe professional fee "
            "payable shall be Rs. {fee}/- (lump sum).\nIN WITNESS WHEREOF the parties have signed.")

# (file name, text, {field: expected value})
DOCS = [
    ("A-101 Ground floor plan.pdf", TB.format(no="TRJ/A/101", title="GROUND FLOOR PLAN", rev="R2", stage="GOOD FOR CONSTRUCTION"),
     {"doc_type": "drawing", "drawing_no": "TRJ/A/101", "revision": "R2", "sheet_title": "GROUND FLOOR PLAN", "stage": "gfc",
      "discipline": "architecture", "revision_date": "2022-03-12"}),
    ("S-201.pdf", TB.format(no="S-201", title="FOOTING LAYOUT", rev="C1", stage="TENDER"),
     {"doc_type": "drawing", "drawing_no": "S-201", "revision": "C1", "discipline": "structure", "stage": "tender"}),
    ("E-05 lighting.pdf", TB.format(no="E-05", title="LIGHTING LAYOUT FIRST FLOOR", rev="0", stage="WORKING DRAWING"),
     {"doc_type": "drawing", "drawing_no": "E-05", "revision": "0", "discipline": "electrical", "stage": "working"}),
    ("PL-12.pdf", TB.format(no="PL-12", title="WATER SUPPLY SCHEME", rev="R0", stage="SUBMISSION"),
     {"doc_type": "drawing", "discipline": "plumbing", "stage": "submission"}),
    ("site plan.pdf", TB.format(no="TRJ-SP-01", title="SITE PLAN", rev="A", stage="CONCEPT"),
     {"doc_type": "drawing", "drawing_no": "TRJ-SP-01", "revision": "A", "stage": "concept", "sheet_title": "SITE PLAN"}),
    ("LS-02.pdf", TB.format(no="LS-02", title="LANDSCAPE PLAN", rev="R1", stage="AS BUILT"),
     {"doc_type": "drawing", "discipline": "landscape", "stage": "as_built"}),
    ("elevation.dwg", "", {"doc_type": "drawing"}),
    ("section AA.pdf", "SECTION AA\nSCALE 1:50\nNORTH", {"doc_type": "drawing"}),
    ("letter to MDDA.pdf", LETTER.format(ref="TRJ/MDDA/2021/045", date="04.03.2021", to="The Vice Chairman, MDDA",
                                         sub="Submission of revised building plans"),
     {"doc_type": "letter", "reference_no": "TRJ/MDDA/2021/045", "date_doc": "2021-03-04", "date_kind": "letter_date",
      "to": "The Vice Chairman, MDDA", "subject": "Submission of revised building plans"}),
    ("reply.pdf", LETTER.format(ref="UK/HUD/22-23/118", date="15 July 2022", to="M/s Trijya Architects",
                                sub="Approval of layout"),
     {"doc_type": "letter", "reference_no": "UK/HUD/22-23/118", "date_doc": "2022-07-15", "subject": "Approval of layout"}),
    ("patra.pdf", "पत्रांक: 452/नि.प्रा./2020\nदिनांक: १२.०५.२०२०\nविषय: भवन मानचित्र की स्वीकृति के संबंध में\nमहोदय,\n"
                  "आपके द्वारा प्रस्तुत मानचित्र स्वीकृत किया गया है।",
     {"doc_type": "letter", "reference_no": "452/नि.प्रा./2020", "date_doc": "2020-05-12", "lang_primary": "hi",
      "subject": "भवन मानचित्र की स्वीकृति के संबंध में"}),
    ("fee letter.pdf", LETTER.format(ref="TRJ/2023/07", date="2023-01-09", to="Mr. R. Sharma", sub="Fee for design services"),
     {"doc_type": "letter", "date_doc": "2023-01-09", "reference_no": "TRJ/2023/07"}),
    ("MoM 3 Feb.pdf", "MINUTES OF THE MEETING held on 3rd February 2023 at site\nSubject: Coordination meeting\nPresent: client, architect",
     {"doc_type": "minutes", "date_doc": "2023-02-03", "subject": "Coordination meeting"}),
    ("karyavritt.pdf", "बैठक का कार्यवृत्त\nदिनांक 05/06/2021\nविषय: परियोजना की समीक्षा", {"doc_type": "minutes", "date_doc": "2021-06-05"}),
    ("Agreement Sharma residence.pdf", CONTRACT.format(date="1st April 2021", a="Mr. Rajesh Sharma", b="M/s Trijya Architects", fee="5,00,000"),
     {"doc_type": "contract", "parties": ["Mr. Rajesh Sharma", "M/s Trijya Architects"], "fee_amount": 500000,
      "contract_date": "2021-04-01", "signed": True}),
    ("contract hotel.pdf", CONTRACT.format(date="March 15, 2020", a="ABC Hotels Pvt Ltd", b="Trijya", fee="12,50,000.50"),
     {"doc_type": "contract", "fee_amount": 1250000.5, "date_doc": "2020-03-15", "parties": ["ABC Hotels Pvt Ltd", "Trijya"]}),
    ("work order 17.pdf", "WORK ORDER No. 17\nDate: 10-10-2019\nThe work of interior design is awarded. Amount payable Rs 75,000",
     {"doc_type": "contract", "fee_amount": 75000, "date_doc": "2019-10-10"}),
    ("deed draft.docx", "Draft for discussion only.", {"doc_type": "contract"}),
    ("anubandh.pdf", "यह अनुबंध दिनांक 01.01.2022 को किया गया।", {"doc_type": "contract", "date_doc": "2022-01-01", "lang_primary": "hi"}),
    ("Area statement block A.xlsx", "Plot area: 1,200 sq m\nBuilt-up area: 2,150.5 sq m\nProposed FAR: 1.79",
     {"doc_type": "area_statement", "plot_area": 1200, "built_up_area": 2150.5, "far": 1.79}),
    ("area calc.xlsx", "Plot Area = 5000 sq ft\nPermissible FAR = 2.0\nAchieved FAR = 1.85",
     {"doc_type": "area_statement", "plot_area": 464.52, "far": 1.85}),
    ("Area chart.pdf", "AREA STATEMENT\nSite area : 800 sqm\nFAR : 1.5", {"doc_type": "area_statement", "plot_area": 800, "far": 1.5}),
    ("bill of quantities.xlsx", "Item | Qty | Rate", {"doc_type": "spreadsheet"}),
    ("attendance.csv", "name,date\nA,2021-01-01", {"doc_type": "spreadsheet"}),
    ("notes.txt", "call the client about the stair width", {"doc_type": "notes"}),
    ("scan001.pdf", "", {"doc_type": "scan"}),
    ("CamScanner 01-02-2022.pdf", "", {"doc_type": "scan"}),
    ("IMG_2031.jpg", "", {"doc_type": "photo"}),
    ("site photo.png", "", {"doc_type": "photo"}),
    ("random.pdf", "The quick brown fox jumps over the lazy dog many times in this short note.", {"doc_type": None}),
    ("report.pdf", "Report on soil investigation\n12 March 2021\nThe bearing capacity is adequate for the proposed building.",
     {"date_doc": "2021-03-12", "date_kind": "first_date_in_text", "lang_primary": "en"}),
    ("hindi report.pdf", "मिट्टी परीक्षण की रिपोर्ट १२ मार्च २०२१ को प्रस्तुत की गई और भवन के लिए उपयुक्त पाई गई।",
     {"date_doc": "2021-03-12", "lang_primary": "hi"}),
    ("no date.pdf", "A short note without any date in it at all, about stairs and ramps.", {"date_doc": None}),
    ("bad date.pdf", "Ref no: 31/02/2021 is not a date; dated 31.02.2021 either.", {"date_doc": None}),
    ("A-102.pdf", TB.format(no="A-102", title="FIRST FLOOR PLAN", rev="R3", stage=""),
     {"drawing_no": "A-102", "revision": "R3", "stage": None}),
    ("A-102 old.pdf", TB.format(no="A-102", title="FIRST FLOOR PLAN", rev="R1", stage=""), {"drawing_no": "A-102", "revision": "R1"}),
    ("I-07.pdf", TB.format(no="ID-07", title="TOILET DETAILS", rev="B", stage="PRELIMINARY"),
     {"discipline": "interior", "stage": "schematic", "revision": "B"}),
    ("mixed.pdf", "Ref. No.: TRJ/2024/01\nDated: 2 Jan 2024\nSubject: Revised site plan / संशोधित स्थल योजना\nDear Sir,",
     {"doc_type": "letter", "date_doc": "2024-01-02", "scripts": ["Deva", "Latn"]}),
    ("C-01 road.pdf", TB.format(no="C-01", title="ROAD SECTION", rev="R0", stage="TENDER"), {"discipline": "civil"}),
    ("WO hotel.pdf", "WORK ORDER\nconsideration Rs. 2,00,000 and later Rs. 50,000 as fee", {"doc_type": "contract", "fee_amount": 200000}),
]


class NasMetadata(unittest.TestCase):
    def test_forty_documents(self):
        self.assertEqual(len(DOCS), 40)
        for name, text, want in DOCS:
            got = M.extract(name, text)
            for field, value in want.items():
                with self.subTest(doc=name, field=field):
                    f = got.get(field)
                    self.assertIsNotNone(f, f"{field} missing")
                    self.assertEqual(f.value, value)
                    if value is None:
                        self.assertEqual(f.review_status, "unknown")

    def test_every_field_has_provenance(self):
        got = M.extract(*DOCS[0][:2])
        f = got["drawing_no"]
        self.assertEqual((f.source, f.review_status, f.extracted_by), ("text", "auto", M.EXTRACTED_BY))
        s, e = f.source_span
        self.assertEqual(DOCS[0][1][s:e], "TRJ/A/101")
        self.assertTrue(f.extracted_at)
        self.assertIn('"review_status": "auto"', M.to_json(got))

    def test_fee_is_verified_against_the_text_and_ambiguous_fees_are_only_proposed(self):
        one = M.extract(*DOCS[14][:2])["fee_amount"]
        self.assertEqual(one.review_status, "auto")
        s, e = one.source_span
        self.assertEqual(DOCS[14][1][s:e].replace(",", ""), "500000")
        two = M.extract(*DOCS[39][:2])["fee_amount"]
        self.assertEqual(two.review_status, "proposed")

    def test_mtime_is_a_low_confidence_date(self):
        f = M.extract("x.pdf", "no dates here at all, nothing to find", mtime=1_600_000_000)["date_doc"]
        self.assertEqual((f.value, f.source, f.review_status), ("2020-09-13", "mtime", "proposed"))

    def test_latest_revision_by_drawing_number(self):
        docs = [{"id": 1, "drawing_no": "A-102", "revision": "R3"}, {"id": 2, "drawing_no": "A-102", "revision": "R1"},
                {"id": 3, "drawing_no": "a-102", "revision": None}, {"id": 4, "drawing_no": "S-201", "revision": "C1"},
                {"id": 5, "drawing_no": "S-201", "revision": "B2"}, {"id": 6, "drawing_no": "E-05", "revision": "10"},
                {"id": 7, "drawing_no": "E-05", "revision": "9"}]
        self.assertEqual(M.mark_latest(docs), {1: True, 2: False, 3: False, 4: True, 5: False, 6: True, 7: False})


if __name__ == "__main__":
    unittest.main()
