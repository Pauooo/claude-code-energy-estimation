"""
One module per estimation method. Each module exposes:

    estimates(counts_by_model, opts) -> {method_name: result}

counts_by_model  {model_name: {"input", "output", "cache_write", "cache_read": int}}
opts             argparse namespace from emissions.py (methods use what they need)
result           dict with any of these keys; a missing key means "not covered":
                 kwh       electricity at the data centre (incl. PUE if the method has one)
                 op_loc    operational kgCO2e, location-based
                 op_mkt    operational kgCO2e, market-based
                 embodied  kgCO2e from hardware manufacturing
                 training  kgCO2e from amortised model training
"""
from . import claudecarbon, couch, watershed

MODULES = [couch, claudecarbon, watershed]
