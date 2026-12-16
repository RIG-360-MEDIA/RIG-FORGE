"""T1 (16 Dec): the per-word transliteration cache (RAG_XLIT_CACHE). No model.
Run: python -m unittest discover -s tests   (from services/rag-core)"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["RAG_XLIT_INDICXLIT"] = "0"

from rag_core import xlit  # noqa: E402


class XlitCache(unittest.TestCase):
    def setUp(self):
        self._saved = (xlit.CACHE_WORDS, xlit._ask_worker_uncached)
        xlit._cache.clear()
        self.asked = []

        def fake(words, k):
            self.asked.append(list(words))
            return {w: [w.upper()] for w in words if w != "down"}

        xlit._ask_worker_uncached = fake

    def tearDown(self):
        xlit.CACHE_WORDS, xlit._ask_worker_uncached = self._saved
        xlit._cache.clear()

    def test_off_by_default_every_call_reaches_the_worker(self):
        xlit.CACHE_WORDS = 0
        xlit._ask_worker(["plot", "kitna"], 3)
        xlit._ask_worker(["plot", "kitna"], 3)
        self.assertEqual(self.asked, [["plot", "kitna"], ["plot", "kitna"]])

    def test_cached_words_skip_the_worker_and_answers_are_the_same(self):
        xlit.CACHE_WORDS = 100
        first = xlit._ask_worker(["plot", "kitna"], 3)
        second = xlit._ask_worker(["kitna", "hai"], 3)
        self.assertEqual(self.asked, [["plot", "kitna"], ["hai"]])
        self.assertEqual(second, {"kitna": ["KITNA"], "hai": ["HAI"]})
        self.assertEqual(first["plot"], ["PLOT"])

    def test_words_the_worker_did_not_answer_are_not_cached(self):
        xlit.CACHE_WORDS = 100
        xlit._ask_worker(["down"], 3)
        xlit._ask_worker(["down"], 3)
        self.assertEqual(self.asked, [["down"], ["down"]])

    def test_bounded_oldest_out(self):
        xlit.CACHE_WORDS = 2
        xlit._ask_worker(["a1", "b2", "c3"], 3)
        self.assertEqual(len(xlit._cache), 2)
        self.assertNotIn(("a1", 3), xlit._cache)


if __name__ == "__main__":
    unittest.main()
