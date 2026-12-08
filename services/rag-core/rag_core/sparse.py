"""BM25 as Qdrant sparse vectors (gap C4, plan ST2.4.1).

The scheme Qdrant documents for BM25 with sparse vectors (and that its
fastembed Bm25 model uses): the collection's sparse vector has the IDF
modifier, so Qdrant computes IDF from the collection at query time; a passage
stores only the BM25 term-frequency part

    tf * (k1 + 1) / (tf + k1 * (1 - b + b * dl / avgdl))

and a question stores 1.0 per distinct term. The score is then the classic
BM25 sum. Tokens come from textnorm.tokenize (Indic-aware), not Qdrant's own
tokenizer, which has no Hindi stemmer or stopwords (R01 2.5, R03 2.1).

Token ids: the first 4 bytes of blake2b(token), unsigned (Qdrant sparse
indices are u32). Stable across processes and Python versions, unlike hash().
"""
from __future__ import annotations

import hashlib
from collections import Counter

from .textnorm import tokenize

K1 = 1.2
B = 0.75
SCHEME = "bm25-v1:textnorm-v1:blake2b32:k1=1.2:b=0.75"


def token_id(token: str) -> int:
    return int.from_bytes(hashlib.blake2b(token.encode("utf-8"), digest_size=4).digest(), "big")


def _pairs(weights: dict[int, float]) -> dict:
    idx = sorted(weights)
    return {"indices": idx, "values": [round(weights[i], 6) for i in idx]}


def query_vector(text: str) -> dict:
    """1.0 per distinct term (IDF is applied by Qdrant)."""
    return _pairs({token_id(t): 1.0 for t in set(tokenize(text))})


def document_vector(text: str, avgdl: float) -> dict:
    tokens = tokenize(text)
    if not tokens:
        return {"indices": [], "values": []}
    dl = len(tokens)
    norm = K1 * (1 - B + B * dl / max(avgdl, 1.0))
    weights: dict[int, float] = {}
    for tok, tf in Counter(tokens).items():
        i = token_id(tok)
        # Two tokens hashing to one id (rare at 32 bits) add up, as one term would.
        weights[i] = weights.get(i, 0.0) + tf * (K1 + 1) / (tf + norm)
    return _pairs(weights)
