"""Unit tests for the text side of rag-core (no models, no network).
Run: python -m unittest discover -s tests   (from services/rag-core)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["RAG_XLIT_INDICXLIT"] = "0"  # rule-based fallback only: deterministic, no download

from rag_core import langid, sparse, textnorm, xlit  # noqa: E402


class Normalize(unittest.TestCase):
    def test_nukta_and_chandrabindu(self):
        self.assertEqual(textnorm.normalize("ज़मीन"), "जमीन")
        self.assertEqual(textnorm.normalize("ज़मीन"), "जमीन")  # precomposed ज़
        self.assertEqual(textnorm.normalize("ऊँचाई"), "ऊंचाई")

    def test_digits_and_abbreviations(self):
        self.assertEqual(textnorm.normalize("२०० वर्ग मीटर"), "200 वर्ग मीटर")
        self.assertEqual(textnorm.normalize("F.A.R. 1.5"), "far 1.5")
        self.assertEqual(textnorm.normalize("एफ0ए0आर0"), "एफएआर")
        self.assertEqual(textnorm.normalize("एफ.ए.आर."), "एफएआर")

    def test_devanagari_words_stay_whole(self):
        self.assertEqual(textnorm.split_tokens("आवासीय भूखंड का क्षेत्रफल"), ["आवासीय", "भूखंड", "का", "क्षेत्रफल"])

    def test_numbers_keep_decimals(self):
        self.assertEqual(textnorm.split_tokens("FAR 1.75 on 200sqm"), ["FAR", "1.75", "on", "200", "sqm"])


class Tokenize(unittest.TestCase):
    def test_hindi_stopwords_and_stems(self):
        toks = textnorm.tokenize("आवासीय भवनों के लिए अधिकतम ऊंचाई")
        self.assertNotIn("के", toks)
        self.assertNotIn("लिए", toks)
        self.assertIn("भवन", toks)  # भवनों -> भवन (Lucene light stemmer)

    def test_domain_words_not_dropped(self):
        self.assertIn("वर्ग", textnorm.tokenize("200 वर्ग मीटर"))

    def test_same_tokens_for_spelling_variants(self):
        self.assertEqual(textnorm.tokenize("एफ0ए0आर0"), textnorm.tokenize("एफ.ए.आर."))
        self.assertEqual(textnorm.tokenize("ज़मीन"), textnorm.tokenize("जमीन"))

    def test_english_stopwords(self):
        toks = textnorm.tokenize("What is the maximum FAR for a plot")
        self.assertNotIn("the", toks)
        self.assertIn("far", toks)


class Sparse(unittest.TestCase):
    def test_query_vector_ones_and_sorted(self):
        v = sparse.query_vector("FAR FAR plot")
        self.assertEqual(len(v["indices"]), 2)
        self.assertEqual(v["indices"], sorted(v["indices"]))
        self.assertTrue(all(x == 1.0 for x in v["values"]))

    def test_document_vector_bm25_tf(self):
        short = sparse.document_vector("setback setback plot", avgdl=10)
        longer = sparse.document_vector("setback setback plot " + "x " * 30 + " ".join(f"w{i}" for i in range(30)), avgdl=10)
        sid = sparse.token_id(textnorm.tokenize("setback")[0])
        s1 = dict(zip(short["indices"], short["values"]))[sid]
        s2 = dict(zip(longer["indices"], longer["values"]))[sid]
        self.assertGreater(s1, s2)  # length normalisation
        self.assertLess(s1, sparse.K1 + 1)  # saturation bound

    def test_ids_are_u32_and_stable(self):
        i = sparse.token_id("far")
        self.assertTrue(0 <= i < 2**32)
        self.assertEqual(i, sparse.token_id("far"))

    def test_empty(self):
        self.assertEqual(sparse.document_vector("के लिए", avgdl=5), {"indices": [], "values": []})


class LangId(unittest.TestCase):
    def test_english(self):
        self.assertEqual(langid.tag("What is the maximum FAR for a residential plot?")["queryLang"], "en")

    def test_hindi(self):
        self.assertEqual(langid.tag("आवासीय भूखंड के लिए अधिकतम एफएआर कितना है?")["queryLang"], "hi")

    def test_romanised_hindi(self):
        r = langid.tag("dehradun mein 200 varg meter aawasiya bhukhand ka adhiktam far kitna hai")
        self.assertEqual(r["queryLang"], "hi-Latn")
        self.assertTrue(r["romanisedHindi"])

    def test_hinglish_latin(self):
        self.assertTrue(langid.tag("Dehradun me 200 sq m residential plot ka max FAR kitna hai?")["romanisedHindi"])

    def test_mixed_script(self):
        self.assertEqual(langid.tag("Dehradun में FAR कितना है")["queryLang"], "hinglish")

    def test_other_scripts(self):
        self.assertEqual(langid.tag("ಗರಿಷ್ಠ ಎಫ್‌ಎಆರ್ ಎಷ್ಟು")["queryLang"], "kn")
        self.assertEqual(langid.tag("அதிகபட்ச தள பரப்பு விகிதம்")["queryLang"], "ta")
        self.assertEqual(langid.tag("कमाल एफएसआय किती आहे")["queryLang"], "mr")


class Xlit(unittest.TestCase):
    def test_dictionary_sentence(self):
        c = xlit.candidates("aawasiya bhukhand ka adhiktam far kitna hai")["candidates"]
        self.assertTrue(c)
        self.assertIn("आवासीय भूखंड का अधिकतम एफएआर कितना है", c[0])

    def test_english_words_kept_in_first_candidate(self):
        c = xlit.candidates("residential plot ka setback kitna hai")["candidates"]
        self.assertTrue(c[0].startswith("residential"))
        self.assertTrue(any("प्लॉट" in x for x in c))

    def test_rule_based_fallback(self):
        self.assertIn("कमरा", xlit.rule_based("kamra"))
        self.assertIn("सीमा", xlit.rule_based("seema"))

    def test_english_only_gives_nothing_unchanged(self):
        r = xlit.candidates("12 34")
        self.assertEqual(r["candidates"], [])


if __name__ == "__main__":
    unittest.main()
