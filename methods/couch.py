"""
Simon Couch, "Electricity use of AI coding agents" (2026-01-20)
https://simonpcouch.com/blog/2026-01-20-cc-impact/

Electricity only: no PUE, no grid factor, so no CO2e.
Factors in Wh per million tokens, from Epoch AI's 100k-context GPT-4o case,
with output = 5 x input, cache write = 1.25 x input, cache read = 0.1 x input
(Anthropic price ratios). Same factors for every model.
"""
from .tokens import M, TOKEN_TYPES, sum_models

WH_PER_MTOK = {"input": 390, "output": 1950, "cache_write": 490, "cache_read": 39}


def estimates(counts_by_model, opts):
    tok = sum_models(counts_by_model)
    wh = sum(tok[t] * WH_PER_MTOK[t] for t in TOKEN_TYPES) / M
    return {"couch": {"kwh": wh / 1000}}
