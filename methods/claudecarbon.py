"""
ClaudeCarbon, METHODOLOGY.md v1.2 (2025-12-18)
https://github.com/metztim/claude-carbon/blob/main/METHODOLOGY.md

Electricity and operational CO2e (location-based, US average).
One J/token factor per model family, the same for input and output.
Cache read counts 0.1x, cache write 1.25x (Anthropic price ratios).
No embodied hardware, no training.
"""
J_PER_TOKEN = {"haiku": 0.3, "sonnet": 1.0, "opus": 2.0}
DEFAULT_FAMILY = "sonnet"  # used when the model name matches none of the above
PUE = 1.2
GRID = 384  # gCO2e/kWh, US average (EPA 2024)


def family(model):
    name = model.lower()
    for f in J_PER_TOKEN:
        if f in name:
            return f
    return DEFAULT_FAMILY


def unknown_models(models):
    """Models that fall back to DEFAULT_FAMILY factors."""
    return sorted(m for m in models if not any(f in m.lower() for f in J_PER_TOKEN))


def estimates(counts_by_model, opts):
    joules = 0.0
    for model, t in counts_by_model.items():
        effective = t["input"] + t["output"] + 0.1 * t["cache_read"] + 1.25 * t["cache_write"]
        joules += effective * J_PER_TOKEN[family(model)]
    kwh = joules * PUE / 3600 / 1000
    return {"claudecarbon": {"kwh": kwh, "op_loc": kwh * GRID / 1000}}
