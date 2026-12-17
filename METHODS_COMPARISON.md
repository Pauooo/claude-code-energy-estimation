# Estimating electricity (and emissions) from token use: three methods compared

| # | Source | Author | Date | Kind |
|---|---|---|---|---|
| A | [Estimating GHG Emissions from AI Use: Framework for Corporate-Level Measurement](https://cdn.sanity.io/files/3ogo9b9g/production/a5c1f64ca5864e61b47e6384ee4d0ed31bc861f4.pdf) | John Bistline (Watershed), with contributors from Watershed, Stanford and Tsinghua | Defaults "as of June 2026" | White paper: a corporate GHG accounting framework |
| B | [Electricity use of AI coding agents](https://simonpcouch.com/blog/2026-01-20-cc-impact/) | Simon P. Couch | 20 Jan 2026 | Blog post: "napkin math" for one person's Claude Code use |
| C | [ClaudeCarbon METHODOLOGY.md](https://github.com/metztim/claude-carbon/blob/main/METHODOLOGY.md) | metztim (ClaudeCarbon app) | v1.2, 18 Dec 2025 | Methodology for a small app that shows Claude Code energy and CO2 |

---

## A. Watershed white paper

**Goal.** A standard way for companies to report Scope 3 emissions from AI services they buy. Unit: **kgCO2e per million tokens**, always reported next to electricity (kWh).

**System boundary (widest of the three).** Active accelerator power, host CPU/memory/NIC (10-20% of server power), idle and reserved capacity, data-centre overhead through PUE, amortised embodied hardware, and amortised training (reported as a separate line). User devices are out of scope.

**Three tiers, from least to most precise:**

1. **Spend Tier.** `emissions = AI spend ($) × 0.134 kgCO2e/$` (Open CEDA, BEA sector 518200, data processing and hosting). The paper calls this a provisional backstop; it overestimates for premium-priced frontier APIs.
2. **Activity Tier** (the one that fits this project):

   ```
   Electricity (kWh) = (I × EI_in + O × EI_out) × PUE
   Operational + embodied (kgCO2e) = Electricity × GI / 1000 + E_emb × (I + O)
   Training (kgCO2e, separate line) = E_train × (I + O)
   ```

   Default factors (Table 2):

   | Parameter | Hyperscaler | Unknown provider |
   |---|---|---|
   | EI_in (prefill) | 0.32 Wh / 1k tokens | 0.70 Wh / 1k tokens |
   | EI_out (decode) | 0.96 Wh / 1k tokens | 2.1 Wh / 1k tokens |
   | PUE | 1.10 | 1.56 |
   | Grid intensity, location-based | regional factor | 341 gCO2e/kWh (US average, eGRID 2024) |
   | Grid intensity, market-based | provider-disclosed | 341 (falls back to location) |
   | Embodied hardware E_emb | 0.017 kgCO2e/MTok | 0.025 kgCO2e/MTok |
   | Training E_train | 0.1 kgCO2e/MTok | 0.5 kgCO2e/MTok |

   Where the factors come from: EI_in is the 0.24 Wh median Gemini prompt (Google, Elsworth et al. 2025), an assumed 500-token prompt, and a 3:1 decode-to-prefill energy ratio (Splitwise, Patel et al. 2024). Embodied: H100 at 164 kgCO2e, 4-year life, 50% utilisation, 2.4 billion tokens per accelerator-year, plus 25-40% for hosts, racks and buildings. The paper does not show the calculation, and 0.017 cannot be reproduced from these inputs: 164 kg / 4 yr / 2,400 MTok = 0.017 *before* the 25-40% uplift, 0.021-0.024 after it. Training: 10,000 tCO2e (scaled from the Llama 3.3 model card) spread over 10^14 lifetime tokens.

   A "simplified" variant uses one blended factor of 0.80 Wh / 1k tokens, PUE 1.45 (US average, LBNL) and 341 gCO2e/kWh.
3. **Provider Tier.** Use the provider's own kgCO2e/MTok. Only Google publishes anything close (0.24 Wh and 0.03 gCO2e per median Gemini prompt).

**Cached tokens.** No default factor and no default magnitude. Footnote 54 says that where cache hits are reported, the prefill term "can be disaggregated" because cached input costs less energy, and that a blended factor overstates agentic workloads. Footnote 48 adds that constant per-token factors undercount long-context work.

**Worked example (fictional company, $100k/yr, 17,600 MTok).** Spend Tier 13.4 t; simplified Activity 9.1 t; detailed Activity 5.4 t location-based and 3.7 t market-based; Provider Tier 4.5 t / 3.2 t. The Activity totals already include embodied and the 1.8 t of training: operational + embodied alone comes to 3.75 t / 2.03 t, and 1.8 t is 32% of 5.5 t and 47% of 3.8 t, the shares the paper gives (p. 30). The simplified 9.1 t likewise needs embodied and training (6.96 + 0.30 + 1.76 t). Both Activity examples use **PUE 1.45** (US average, LBNL), not the hyperscaler 1.10, and the detailed one uses an eGRID RFCE grid factor (282 g/kWh location-based, 141 market-based), so the `watershed-hyperscaler` variant (PUE 1.10, 341 g/kWh) will not reproduce them. Training is 32-56% of the total, and its share depends heavily on the lifetime-token guess (5-83% between 10^13 and 10^15).

**Stated limitations.** Non-production benchmarks may overstate production inference energy by 4-20×, mainly because they assume batch size one and omit production optimisations such as batching, KV caching, speculative decoding and hardware co-design (Oviedo et al. 2026, which studies open-weight models). Frontier providers disclose almost nothing. Training amortisation and the location- vs market-based grid choice are unsettled.

---

## B. Simon Couch blog post

**Goal.** Estimate how much electricity the author's own Claude Code sessions use, compared with the often-quoted "0.3 Wh per median query".

**Boundary.** Electricity only. No CO2, no water, no PUE stated, no training, no embodied emissions. The author says the energy mix "largely determines how problematic this is" but does not model it.

**Method.**

1. Start from Epoch AI's GPT-4o per-query estimates for three context sizes: 0.3 Wh (short), 2.5 Wh (~10k input tokens), 40 Wh (~100k input tokens), each with ~530 output tokens.
2. Split each query into input and output energy by assuming **output costs 5× input per token**, which is Anthropic's price ratio.
3. Choose the most pessimistic case (100k context), since Claude Code works with large contexts. That gives:

   | Token type | Wh per MTok | How it was set |
   |---|---|---|
   | Input | 390 | Solved from 40 Wh = 100k × in + 530 × 5 in |
   | Output | 1,950 | 5 × input |
   | Cache write | ~490 | 1.25 × input (Anthropic price ratio) |
   | Cache read | 39 | 0.1 × input (Anthropic price ratio) |

4. `Wh = Σ tokens_type × factor_type / 1e6`, with token counts read from the Claude Code JSONL logs (`~/.claude/projects/`) and de-duplicated by `requestId`. The same project does this in `local/transcripts.ts`.

**Assumptions it names.** Claude Opus 4.5 uses about as much energy per token as GPT-4o. Energy scales with API price. The cache factors are guesses ("I have no idea if these are reasonable").

**Results.** Median session (24 requests, ~592k tokens) ≈ 41 Wh, about 138 median queries. Median day ≈ 1.3 kWh. Cross-check: 1.3 kWh per ~$17.50 of spend, scaled to Anthropic's ~$10B revenue, gives ~85 MW of inference, consistent with outside estimates of Anthropic's capacity.

---

## C. ClaudeCarbon methodology

**Goal.** A user-facing app that shows estimated Claude Code energy and CO2 as household comparisons (LED bulb, phone charge). It says plainly that it aims for "transparency, not precision".

**Boundary.** Inference plus data-centre overhead (PUE). It excludes training, embodied hardware, networking and the client machine.

**Method.**

1. **Tokens.** Without usage data the app estimates them: `tokens = characters / 4` and `output = input × 2.5` (`Methodology.json` sets 4.0 instead). The app also reads the usage fields of Claude Code's local session logs, and then weights cache tokens: `effective input = input + 0.1 × cache_read + 1.25 × cache_create`, again from Anthropic's price ratios.
2. **One energy factor per model, the same for input and output:**

   | Model | J/token | Wh per MTok (before PUE) | Confidence |
   |---|---|---|---|
   | Haiku | 0.3 | 83 | Low (price ratio to Sonnet) |
   | Sonnet | 1.0 | 278 | Medium (middle of a 0.4-4 J/token research range) |
   | Opus | 2.0 | 556 | Low (price ratio to Sonnet) |

   ClaudeCarbon gives no factor for other models. This project assigns them by name. The mapping is this project's assumption, not ClaudeCarbon's:

   | Name contains, as whole words | Counts as |
   |---|---|
   | `mini`, `nano` or `flash` | Haiku |
   | `gpt` and then `pro` | Opus |
   | none of these | Sonnet |

   The first matching row applies, so a GPT "pro mini" counts as Haiku. "Gemini" does not match `mini`. A name that contains `haiku`, `sonnet` or `opus` always uses that family.
3. `Wh = tokens × J/token × PUE / 3600`, with **PUE = 1.2**.
4. `gCO2e = Wh × 384 / 1000`, using **384 gCO2e/kWh** (US grid average, EPA 2024, location-based, no renewable credits).

**Stated accuracy.** Within 2-4× either way (elsewhere the same document says 2-5×, and "2× too high or 2× too low"); the order of magnitude is reliable but absolute values are not. The token estimate alone is ±30-50%. The authors say not to use it for offsets or compliance reporting.

---

## Comparison table

| | A. Watershed (Activity Tier) | B. Couch | C. ClaudeCarbon |
|---|---|---|---|
| Purpose | Corporate Scope 3 reporting | Personal back-of-envelope estimate | Awareness app |
| Output | kWh **and** kgCO2e (location and market-based) | Wh only | Wh and gCO2e |
| Functional unit | kgCO2e per MTok, kWh per MTok | Wh per MTok | J per token |
| Token source | Provider usage logs / invoices | Claude Code JSONL logs, de-duplicated by request ID | Characters ÷ 4 (or API fields if available) |
| Input vs output split | Yes, 1 : 3 (prefill vs decode, from Splitwise) | Yes, 1 : 5 (from Anthropic pricing) | No, same energy per token |
| Per-model factors | Recommended, but defaults are generic | No, one set taken from GPT-4o | Yes: Haiku 0.3 / Sonnet 1 / Opus 2 J/token |
| Input energy, Wh/MTok incl. PUE | 352 (hyperscaler) / 1,092 (unknown) | 390 (no PUE stated) | 667 (Opus), 333 (Sonnet), 100 (Haiku) |
| Output energy, Wh/MTok incl. PUE | 1,056 / 3,276 | 1,950 | Same as input |
| Cache read | No default; says to discount cached input (this project borrows 0.1× from B and C) | 0.1 × input = 39 Wh/MTok | 0.1 × input |
| Cache write | No default (this project counts it as input, 1.0×) | 1.25 × input ≈ 490 Wh/MTok | 1.25 × input |
| PUE | 1.10 hyperscaler / 1.56 unknown / 1.45 simplified | Not applied | 1.2 |
| Grid intensity | Regional factor (this project defaults to the 341 g/kWh US fallback); market-based reported too | None | 384 g/kWh, US average |
| Host, idle capacity | Inside the boundary (partly through the Gemini base number) | Not discussed | Not included |
| Embodied hardware | 0.017-0.025 kgCO2e/MTok of all tokens | No | No |
| Training | Separate line, 0.1-0.5 kgCO2e/MTok of all tokens | No | No |
| Where the base number comes from | Google's measured Gemini median prompt (0.24 Wh) | Epoch AI modelled GPT-4o queries | Research range for "similar-scale" LLMs, scaled by price |
| Stated uncertainty | Orders of magnitude between published studies; benchmarks 4-20× too high | "Napkin math"; chooses the pessimistic case on purpose | 2-4× either way |

### Main differences

- **What the base number is.** A starts from a *measured* production figure (Google, 0.24 Wh). B starts from a *modelled* figure (Epoch, GPT-4o) and takes the long-context worst case. C starts from a generic J/token range. These choices account for most of the spread.
- **Input/output ratio.** A uses 3:1 (hardware argument), B 5:1 (price argument), C 1:1. In Claude Code, output is under 1% of tokens, so this matters less than the cache treatment.
- **Cache reads drive the total.** In Claude Code logs, cache reads are typically well over 90% of all tokens. B and C discount them to 10%. A gives no factor, so applying A naively (cache read = full input) multiplies the result by about 6.
- **Scope.** Only A covers emissions beyond electricity (embodied, training) and treats location- vs market-based grid factors properly. B stops at electricity.

---

## Open choices when applying them

1. How to treat cache reads. Every source uses Anthropic's 0.1× price ratio or nothing; none has a measured value. This project keeps 0.1× as the central value and also reports every method at 0.01× and 0.25×, the bracket Hausfather uses.
2. Whether to use model-specific factors (C) or one set for all models (A, B).
3. Which grid factor to use: US average (341 or 384 g/kWh), a regional factor, or market-based.
4. Whether to add A's embodied and training lines for a full footprint. This project computes them on all tokens, unweighted, as the paper defines them on (I + O); the paper gives no cache rule for them.
5. Which model family to assume for unknown model names. Only ClaudeCarbon needs one. This project picks Haiku, Opus or Sonnet from the size in the name, as section C describes, and uses Sonnet when the name gives no size.
