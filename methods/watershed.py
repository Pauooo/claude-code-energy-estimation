"""
Watershed, "Estimating GHG Emissions from AI Use: Framework for
Corporate-Level Measurement", Activity Tier (defaults as of June 2026)
https://cdn.sanity.io/files/3ogo9b9g/production/a5c1f64ca5864e61b47e6384ee4d0ed31bc861f4.pdf

    Electricity (kWh)  = (I x EI_in + O x EI_out) x PUE
    Operational kgCO2e = Electricity x GI / 1000
    Embodied kgCO2e    = E_emb   x (I + O)        [per MTok]
    Training kgCO2e    = E_train x (I + O)        [reported separately]

The paper gives no factor for cached tokens. Options used here:
  opts.cache        "discount" (0.1x read, 1.25x write, as Couch and ClaudeCarbon)
                    or "full" (cached tokens count as normal input)
  opts.grid         location-based gCO2e/kWh (default: the variant's GRID)
  opts.grid_market  market-based gCO2e/kWh (default: same as location, as the paper says)
Cached tokens are weighted the same way for embodied and training.
"""
from .tokens import M, sum_models

# EI in Wh per million tokens before PUE; E_emb and E_train in kgCO2e/MTok;
# grid in gCO2e/kWh. Table 2 of the paper.
VARIANTS = {
    "watershed-hyperscaler": {
        "ei_in": 320, "ei_out": 960, "pue": 1.10,
        "grid": 341,  # paper: regional factor for serving region; US average as fallback
        "e_emb": 0.017, "e_train": 0.1,
    },
    "watershed-unknown": {
        "ei_in": 700, "ei_out": 2100, "pue": 1.56,
        "grid": 341, "e_emb": 0.025, "e_train": 0.5,
    },
    # Simplified tier: one blended factor, US-average PUE (LBNL). The paper's
    # simplified example has no embodied/training; hyperscaler values used here.
    "watershed-simplified": {
        "ei_in": 800, "ei_out": 800, "pue": 1.45,
        "grid": 341, "e_emb": 0.017, "e_train": 0.1,
    },
}

CACHE_WEIGHTS = {
    "discount": {"cache_write": 1.25, "cache_read": 0.1},
    "full": {"cache_write": 1.0, "cache_read": 1.0},
}


def estimate(tok, f, cache="discount", grid=None, grid_market=None):
    w = CACHE_WEIGHTS[cache]
    gi_loc = grid if grid is not None else f["grid"]
    gi_mkt = grid_market if grid_market is not None else gi_loc
    # Cached prompt tokens are prefill work, so they use the input factor.
    i = tok["input"] + w["cache_write"] * tok["cache_write"] + w["cache_read"] * tok["cache_read"]
    o = tok["output"]
    kwh = (i * f["ei_in"] + o * f["ei_out"]) / M * f["pue"] / 1000
    mtok = (i + o) / M
    return {
        "kwh": kwh,
        "op_loc": kwh * gi_loc / 1000,
        "op_mkt": kwh * gi_mkt / 1000,
        "embodied": mtok * f["e_emb"],
        "training": mtok * f["e_train"],
    }


def estimates(counts_by_model, opts):
    tok = sum_models(counts_by_model)
    return {
        name: estimate(tok, f, opts.cache, opts.grid, opts.grid_market)
        for name, f in VARIANTS.items()
    }
