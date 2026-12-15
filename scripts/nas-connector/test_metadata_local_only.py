"""Plan ST6.05.02 / D-08: python test_metadata_local_only.py (no dependencies).
The metadata LLM endpoint must be one of our own hosts; NAS text never goes
to a cloud model."""
import unittest

import nas_metadata as M


class LocalOnly(unittest.TestCase):
    def test_cloud_endpoints_refused(self):
        for url in ("https://api.openai.com/v1", "https://openrouter.ai/api/v1", "http://8.8.8.8:8000/v1",
                    "http://169.254.169.254/v1", "file:///etc/passwd", ""):
            with self.assertRaises(M.RefusedEndpoint, msg=url):
                M.LocalLlm(url, "m")

    def test_local_endpoints_accepted(self):
        for url in ("http://127.0.0.1:8080/v1", "http://localhost:11434/v1", "http://100.72.225.89:8000/v1", "http://192.168.1.20:8000"):
            self.assertEqual(M.LocalLlm(url, "m").endpoint, url.rstrip("/"))

    def test_answer_outside_the_closed_list_is_unknown(self):
        def say(word):
            return lambda url, body: {"choices": [{"message": {"content": word}}]}

        llm = M.LocalLlm("http://127.0.0.1:8080/v1", "qwen", post=say("Contract."))
        f = llm.doc_type("x.pdf", "text")
        self.assertEqual((f.value, f.review_status, f.source), ("contract", "proposed", "llm"))
        f = M.LocalLlm("http://127.0.0.1:8080/v1", "qwen", post=say("invoice")).doc_type("x.pdf", "text")
        self.assertEqual((f.value, f.review_status), (None, "unknown"))


if __name__ == "__main__":
    unittest.main()
