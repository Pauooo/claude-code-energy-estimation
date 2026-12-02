"""Token-type names and helpers shared by the method modules."""

M = 1e6  # tokens per MTok

TOKEN_TYPES = ["input", "output", "cache_write", "cache_read"]


def empty():
    return dict.fromkeys(TOKEN_TYPES, 0)


def sum_models(counts_by_model):
    """Add up the token counts of every model."""
    total = empty()
    for t in counts_by_model.values():
        for k in TOKEN_TYPES:
            total[k] += t[k]
    return total
