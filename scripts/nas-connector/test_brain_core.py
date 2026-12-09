"""RC1/RC5: python test_brain_core.py. The brain route forwards answers to the
27B on TRIJYA-7 without ever answering from a truncated prompt, never sends
num_ctx (a reload would stall Collect), and refuses instead of hanging when
busy. Fake Ollama calls; no network, no model."""
import asyncio
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["BRAIN_NUM_CTX"] = "12288"
os.environ["BRAIN_MAX_PREDICT"] = "2500"
os.environ["BRAIN_MAX_CONCURRENCY"] = "1"
import brain_core as core  # noqa: E402

core.QUEUE_WAIT_S = 0.2


def body(text="What is the FAR?", **kw):
    b = {"model": "x", "messages": [{"role": "system", "content": "Answer from the passages."}, {"role": "user", "content": text}], **kw}
    return json.dumps(b).encode()


def run(coro):
    return asyncio.run(coro)


async def direct(f, *a):
    return f(*a)


def fake(prompt_tokens=None, content="FAR is 1.5 [1].", status=200, done_reason="stop"):
    seen = []

    def call(req):
        seen.append(req)
        if status != 200:
            return status, {"error": "boom"}
        n = prompt_tokens if prompt_tokens is not None else int(core.prompt_bytes(req) / 4)
        return 200, {"message": {"content": content}, "prompt_eval_count": n, "eval_count": 7, "done_reason": done_reason}
    return call, seen


class Translate(unittest.TestCase):
    def test_request_shape(self):
        req, predict = core.to_ollama({"messages": [
            {"role": "developer", "content": "rules"},
            {"role": "user", "content": [{"type": "text", "text": "a"}, {"type": "image_url", "image_url": {}}, {"type": "text", "text": "b"}]},
        ], "max_tokens": 99999, "temperature": 0, "seed": 7})
        self.assertEqual(req["messages"], [{"role": "system", "content": "rules"}, {"role": "user", "content": "ab"}])
        self.assertIs(req["think"], False)
        self.assertIs(req["stream"], False)
        self.assertEqual(predict, 2500)
        self.assertNotIn("num_ctx", req["options"])   # never force a reload of the shared model
        self.assertEqual(req["options"]["temperature"], 0.0)
        self.assertEqual(req["options"]["seed"], 7)

    def test_json_schema_becomes_format(self):
        schema = {"type": "object", "properties": {"a": {"type": "string"}}}
        req, _ = core.to_ollama({"messages": [{"role": "user", "content": "x"}],
                                 "response_format": {"type": "json_schema", "json_schema": {"name": "a", "schema": schema}}})
        self.assertEqual(req["format"], schema)

    def test_tools_and_odd_roles_refused(self):
        with self.assertRaises(ValueError):
            core.to_ollama({"messages": [{"role": "user", "content": "x"}], "tools": [{"type": "function"}]})
        with self.assertRaises(ValueError):
            core.to_ollama({"messages": [{"role": "tool", "content": "x"}]})
        with self.assertRaises(ValueError):
            core.to_ollama({"messages": []})


class Truncation(unittest.TestCase):
    def test_budget_refuses_before_calling(self):
        call, seen = fake()
        big = "The floor area ratio shall be 1.5. " * 2000       # ~70 KB
        status, payload, _ = run(core.handle(body(big), call=call, run=direct))
        self.assertEqual(status, 413)
        self.assertEqual(payload["error"]["type"], "context_length_exceeded")
        self.assertEqual(seen, [])

    def test_budget_counts_the_output(self):
        text = "x" * 45000                                       # ~10,000 tokens by the safe estimate
        self.assertTrue(core.fits(core.to_ollama({"messages": [{"role": "user", "content": text}], "max_tokens": 1000})[0], 1000))
        self.assertFalse(core.fits(core.to_ollama({"messages": [{"role": "user", "content": text}], "max_tokens": 2500})[0], 2500))

    def test_hindi_context_of_the_app_fits(self):
        # The app's bylaws context: up to 12,000 characters of passages plus
        # about 8,000 of instructions; all-Hindi passages are the worst case.
        req, predict = core.to_ollama({"messages": [{"role": "system", "content": "r" * 8000}, {"role": "user", "content": "क" * 12000}], "max_tokens": 4000})
        self.assertTrue(core.fits(req, predict))

    def test_cut_prompt_is_withheld(self):
        # The server reports fewer tokens than the text can possibly have.
        call, _ = fake(prompt_tokens=500)
        status, payload, _ = run(core.handle(body("passage text " * 600), call=call, run=direct))
        self.assertEqual(status, 413)
        self.assertIn("truncated", payload["error"]["message"])
        self.assertEqual(core.stats["truncated"] >= 1, True)

    def test_half_context_signature(self):
        req, _ = core.to_ollama({"messages": [{"role": "user", "content": "y" * 27000}]})
        self.assertTrue(core.was_cut(req, 12288 // 2 + 2))
        self.assertFalse(core.was_cut(req, 12288 // 2 + 900))

    def test_tables_are_counted_safely(self):
        # Measured 9 Dec: this table text is 3,960 characters and 3,311 tokens
        # (every digit and column gap is a token); a per-character rate said 1,320.
        table = "Up to 150   65   1.75   3.0   1.5\n150-300   60   2.00   3.0   2.0\n" * 60
        req, _ = core.to_ollama({"messages": [{"role": "user", "content": table}]})
        self.assertGreaterEqual(core.estimate_over(req), 3311)
        self.assertLessEqual(core.estimate_under(req), 3311)
        self.assertFalse(core.was_cut(req, 3311 + 12))

    def test_missing_count_is_not_trusted(self):
        req, _ = core.to_ollama({"messages": [{"role": "user", "content": "short"}]})
        self.assertTrue(core.was_cut(req, None))
        self.assertFalse(core.was_cut(req, 12))

    def test_real_ratios_pass(self):
        # Measured 9 Dec: Hindi 5.7 bytes/token, English 3.6 bytes/token.
        # Measured 9 Dec: Hindi 2.1-2.3 characters per token, English 3.6-4.2.
        for text, cpt in (("क" * 6000, 2.3), ("ab" * 9000, 4.2)):
            req, _ = core.to_ollama({"messages": [{"role": "user", "content": text}]})
            self.assertFalse(core.was_cut(req, int(len(text) / cpt)))


class Flow(unittest.TestCase):
    def test_answer_and_stream(self):
        call, seen = fake()
        status, payload, stream = run(core.handle(body(stream=True, max_tokens=500), call=call, run=direct))
        self.assertEqual(status, 200)
        self.assertTrue(stream)
        self.assertEqual(payload["choices"][0]["message"]["content"], "FAR is 1.5 [1].")
        self.assertEqual(payload["choices"][0]["finish_reason"], "stop")
        self.assertEqual(seen[0]["options"]["num_predict"], 500)
        chunks = list(core.sse(payload))
        self.assertEqual(chunks[-1], "data: [DONE]\n\n")
        first = json.loads(chunks[0][6:])
        last = json.loads(chunks[1][6:])
        self.assertEqual(first["choices"][0]["delta"]["content"], "FAR is 1.5 [1].")
        self.assertEqual(last["choices"][0]["finish_reason"], "stop")
        self.assertIn("usage", last)

    def test_length_is_reported(self):
        call, _ = fake(done_reason="length")
        status, payload, _ = run(core.handle(body(), call=call, run=direct))
        self.assertEqual(payload["choices"][0]["finish_reason"], "length")

    def test_upstream_failure(self):
        call, _ = fake(status=500)
        status, payload, _ = run(core.handle(body(), call=call, run=direct))
        self.assertEqual(status, 502)
        self.assertEqual(payload["error"]["type"], "upstream_error")

    def test_bad_json(self):
        status, _, _ = run(core.handle(b"{not json", call=fake()[0], run=direct))
        self.assertEqual(status, 400)

    def test_busy_returns_503_not_a_hang(self):
        async def scenario():
            core._slots = asyncio.Semaphore(1)
            await core._slots.acquire()                      # another answer holds the only slot
            try:
                return await core.handle(body(), call=fake()[0], run=direct)
            finally:
                core._slots.release()
        status, payload, _ = run(scenario())
        self.assertEqual(status, 503)
        self.assertEqual(payload["error"]["type"], "server_busy")
        core._slots = None


if __name__ == "__main__":
    unittest.main()
