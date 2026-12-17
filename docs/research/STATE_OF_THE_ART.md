# Estimating the energy, CO₂ and water footprint of agentic coding for an individual or a small team

*State of the art, December 2026*

## How to read this

- **Sources.** Every source in §12 was read in full: 16 arXiv papers, the OpenAI and Watershed reports, 5 web articles and 3 GitHub methodology repos. Each figure below cites its source with a page (p.) or section number.
- **Detailed extracts.** For each source, the verbatim quotes are in `findings/g1_water.md` … `findings/g5_practitioner.md`, next to this file.
- **[derived]** marks arithmetic done for this review on a source's own numbers. The source does not state these figures.
- **Status of the sources.** Almost everything here is a 2025–2026 preprint, company report or blog. Only ML.ENERGY (NeurIPS 2025 D&B), SweetSpot (ICPE '26), TokenPowerBench (AAAI 2026), AgentStop (CAIS '26) and Ruf et al. (CIKM 2026 workshop) have passed peer review. Company figures (OpenAI, Google) have not been checked by a third party.
- **Notation.** Wh/1k = watt-hours per thousand tokens. MTok = million tokens. IT energy = energy drawn by the servers. Facility energy = IT energy × PUE.

---

## 1. Key findings

1. **No provider publishes energy per token for agentic coding.** The closest is OpenAI's 2026 report: it measures energy, water and CO₂ per query for a sample of ChatGPT **and Codex** traffic, but gives no Codex-only figure ([OpenAI] p.1, p.9). Anthropic publishes nothing. Every Claude Code estimate is therefore built from someone else's model.
2. **Token counts are the right activity data, but one constant factor per token is not.** About 85–96% of agentic-coding tokens are cache reads and about 0.4–1% are output ([Hausfather] §tokens; [Librarian] Table 1 p.2; [Bai] p.9). How cache reads are weighted moves the result about 6× ([Watershed] fn 54 + [Hausfather]).
3. **Nobody has measured the energy of a cache read in a production service.** The evidence covers a wide range:
   - Anthropic's price ratio gives **0.1×** a fresh input token (used by Couch, ClaudeCarbon and Hausfather).
   - OpenAI gives cached tokens **zero** weight when sharing out measured GPU energy ([OpenAI] fn 4 p.7).
   - A local GPU measurement gives **0.045–0.084×** [derived from Librarian Table 2 p.3].
   - An analytical model gives **0.09–0.66×**, depending on how many output tokens follow [derived from SIMPLE].
   - Hausfather brackets it at **1–25%**.
4. **Context length matters, but how much is disputed.** Every output token has to read the whole cached context.
   - Analytical models predict up to **11.8×** more energy per output token at 68K context than at 5K ([SIMPLE] Table 8).
   - TokenPowerBench measures about 3× going from 2K to 10K context.
   - The Blackwell agent measurements find only **1.0–1.5×** at a batch size of one ([Blackwell] p.5).
5. **How requests are served moves energy per token more than anything a user controls.** Going from 1 to 16 requests per second cuts energy per token 6–11×. A sequential agent uses 32–105× the energy per output token of a batched server ([Blackwell] p.4–5). Non-production benchmarks overstate production energy 4–20× ([Watershed] p.12, citing Oviedo et al.).
6. **System boundaries are worth a factor of about 2–5.**
   - GPU-only telemetry misses 48–80% of agent energy on a workstation ([Blackwell] p.1) and 41–45% in Luo et al. ([Quantized] p.4).
   - Google scales accelerator energy by 1.72 to get the full server ([Google] p.7).
   - Then PUE adds 1.09–1.56.
7. **Published personal and team figures agree within about one order of magnitude.**
   - Heavy individual use: **~1.3–3 kWh per developer-day** at the data centre ([Couch]; [Hausfather]; [AGU] 3.25 kWh, range 2.29–4.44).
   - TokWatt's reference value is **2,150 Wh** per developer-day (range 1,200–5,900) ([TokWatt] Table 4).
   - In CO₂: **~1 kgCO₂e per developer-day** on a US-average grid ([AGU] 1.05 kg; Hausfather 370 kg/yr ≈ 1.0 kg/day [derived]).
8. **Water is dominated by water used to generate the electricity, which most estimates leave out.**
   - On-site cooling water at AWS is about 0.18 L/kWh. Off-site water from electricity generation is about 5.11 L/kWh ([Jegham] Table 1).
   - OpenAI finds that including generation water makes the footprint 5–9× larger, and it advises against adding on-site and off-site water, because they come from different watersheds ([OpenAI] p.14).
   - Hydropower accounting alone moves OpenAI's median indirect water from 0.91 to 0.55 mL ([OpenAI] Table 1).
9. **Report per task as well as per token.** Cheaper per token can be dearer per finished task: 4-bit models use 6–16% less energy per token but a median of 66% more per completed task on the tasks where the two disagree ([Quantized] p.2–3). A model that resolves 3.2× more tasks has about 3.3× more carbon per resolved task ([Ruf] p.7).
10. **Give ranges and label the boundary.** Short-chat estimates span 100× until they are brought to a common boundary; after that they agree within 1.8× ([TokWatt] p.7). Agent figures are "the least certain values in the database" ([TokWatt] p.9).

---

## 2. The estimation chain

Every method in the literature is a version of this chain:

```
activity (tokens, per request) ─► IT energy ─► facility energy ─► CO₂e   (location / market)
                                                 │             └► water  (on-site / off-site)
                                                 └► + embodied, + training (separate lines)
```

Three families of methods do the "tokens → IT energy" step.

| Family | Formula | Used by | Strength | Weakness |
|---|---|---|---|---|
| **A. Factors per token** | E = Σ_type tokens_type × EI_type | Watershed Activity Tier (p.23); Couch; ClaudeCarbon; EcoLogits (via Ruf) | Needs only token logs; transparent | Factors are borrowed from other models and services; constant per token |
| **B. Throughput × power** | E = (T / R) × P × u × PUE | AGU poster (`numerical/README.md`); CNaught (Jegham chain); Jegham Eq. 1–3 | Physical; measurable on open models | R and P come from open models, often at batch size one; usually ignores cache |
| **C. Sharing out measured fleet energy** | E_req = E_engine,h × A_req / ΣA (A = active tokens) | OpenAI (p.8–9); Google (p.5–6) | Measured production data, full boundary | Only providers can do it; median and mean differ by ~9× ([OpenAI] Table 1) |

For an individual or a small team, **family A, refined with evidence from B and C, is the only practical option.** The rest of this document follows that chain.

---

## 3. Step 1: activity data (what to count)

**Count every request, by token type.** Claude Code transcripts (`~/.claude/projects/**/*.jsonl`) and its OpenTelemetry metrics report four counts per request: input, output, cache write (`cache_creation_input_tokens`) and cache read (`cache_read_input_tokens`). Bai et al. compute cost from exactly these four classes (Appendix B).

**Typical token mix:**

| Source | Cache read | Cache write | Fresh input | Output |
|---|---|---|---|---|
| Hausfather, 8 weeks, 3.2B tokens, ~14,000 calls | 96% | — | — | 0.4% |
| Librarian, SWE-bench Verified on vLLM ([Librarian] Table 1 p.2) | 85–96% | — | — | ~1% |
| GitHub Copilot traces (Liu et al., via [SIMPLE] p.16) | ~93% of a 68K median context | — | — | median 247 tokens per request |
| AGU own measurements | — | — | — | ≤1% |
| OpenHands, SWE-bench Verified ([Bai] Fig. 1) | dominant | — | — | input:output ≈ 154 : 1 |

**Pitfalls:**

- **Count only output tokens and you miss >99% of the tokens** ([Ruf] p.7). Ruf et al. therefore call their figures lower bounds.
- **Assume an output share and you get it badly wrong.** CNaught's 25% output assumption is 250–600× above the 0.04–0.1% its own validation source reports, and inflates its estimate 8–13× (g5 §CNaught).
- **Count each request once.** Transcripts can spread one request over several lines; de-duplicate by `requestId` ([Couch]).
- **Include subagent transcripts and drop synthetic entries.**
- **Don't double-count context growth or retries.** Token logs already include the accumulated context and every retry, so applying a context-growth or rejection factor on top would count them twice ([ACEM] p.11).
- **Expect large variance.** The same task varies about 2× between runs on average, and up to 30× at the extreme ([Bai] Fig. 2b, abstract). Models differ by >1.5M tokens on the same tasks ([Bai] p.1). Difficulty is a weak predictor (Kendall τb = 0.32, [Bai] p.6). Estimate from logs; don't predict.
- **Thinking tokens behave like output tokens.** Energy per token with thinking on changes by ≤1.6% at equal output length; thinking adds energy by producing more tokens (+76–184% tokens, +76–200% energy per problem) ([Blackwell] p.1). Turning thinking off cut SWE task energy by 74% ([Blackwell]).

---

## 4. Step 2: tokens → IT energy

### 4.1 Published factors

All values below are IT or server energy before PUE unless stated otherwise.

| Source | Fresh input | Output | Cache write | Cache read | Basis |
|---|---|---|---|---|---|
| Watershed, hyperscaler (Table 2 p.24) | 0.32 Wh/1k | 0.96 Wh/1k | no default | no default (fn 54: discount it) | Google's 0.24 Wh median prompt, assumed 500-token prompt, 3:1 decode:prefill ratio (Splitwise) |
| Watershed, unknown provider | 0.70 | 2.1 | — | — | same, more conservative |
| Watershed, simplified | 0.80 for all tokens (PUE 1.45) | | | | blended |
| Couch | 0.39 Wh/1k | 1.95 | 0.49 (1.25× input) | 0.039 (0.1× input) | Epoch's modelled GPT-4o 100K-context query (40 Wh), output = 5× input by price |
| ClaudeCarbon v1.2 | Haiku 0.083 / Sonnet 0.278 / Opus 0.556 Wh/1k, same for every type | | 1.25× | 0.1× | middle of a "0.4–4 J/token" research range, scaled by price |
| EcoLogits (via [Ruf] p.5) | not used | GPT-4.1-mini 0.48, GPT-5.3-codex 2.43, Claude Opus 4.6 6.68 Wh/1k | — | — | EcoLogits model |
| Librarian, measured, GPU only, vLLM (Table 2 p.3) | 6.4–34 mJ/token (A3B/B200 to 27B/B200) | 660–3,512 mJ/token | — | 0.54–2.04 mJ/token | regression on SWE-bench turns, R² ≥ 0.979 |
| Quantized agents, measured CPU+GPU, batch size 1 (Table 5) | included in output | 2.4–12 J/token | — | — | A100, llama.cpp |
| Blackwell, measured whole server, sequential agents (Table I) | included | 10.1–36.3 J per output token | — | — | 2× RTX PRO 6000, vLLM |

**Implied average Wh/1k over a real Claude Code mix** (96% cache read, 3.5% cache write, 0.1% fresh input, 0.4% output; computed in g5 from Hausfather's mix):

| Method | Wh/1k tokens |
|---|---|
| Watershed hyperscaler, cache discounted | 0.054 |
| Watershed hyperscaler, cache counted as full input | 0.355 |
| Couch | 0.063 |
| ClaudeCarbon, Opus / Sonnet / Haiku | 0.097 / 0.048 / 0.014 |
| AGU chain (3.25 kWh / 35.1M tokens) | 0.093 |
| CNaught, as published | 0.70 |

Without CNaught, the per-token methods agree within about 2× on the average. That agreement mostly reflects a shared assumption: almost all of them use the same 0.1× cache-read weight. It is not independent confirmation.

### 4.2 Weights by token type

| Ratio | Price-based (what current tools use) | Physical evidence |
|---|---|---|
| **Cache read / fresh input** | 0.1× | OpenAI: **0** (fn 4 p.7). Librarian measured: **0.045–0.084×** [derived]. SIMPLE model: **0.09 / 0.32 / 0.66×** at 50 / 247 / 1000 output tokens [derived, Llama-8B]. Hausfather bounds: 1–25%. Blackwell: with 95–97% cache hits, prefill is only 0.7–1.4% of task energy (p.4) |
| **Cache write / fresh input** | 1.25× | **1.0×**: a cache write is an ordinary prefill. SIMPLE p.16: prefill scales with τ_in − τ_c. No paper measures it separately (g2, g3) |
| **Output / fresh input** | 5× (Couch, price); 3× (Watershed, Splitwise); 1× (ClaudeCarbon) | **32–103×**, GPU only, low batch [derived, Librarian]. About **1.3–1.4×** for well-batched H100 serving of small dense models [derived, SIMPLE and SweetSpot]. Depends strongly on how requests are served |

**Two ways of booking the same cost.** Reading the cached context while generating can be charged to each cached token (the Librarian regression) or to the output tokens through a context × output term (SIMPLE). Use one or the other, never both.

### 4.3 Context length

The SIMPLE law (Eq. 21; fitted on H100 with TensorRT-LLM for dense 1–9B models; R² 0.969):

```
E = θ1·d²·L·(τin − τc)                          prefill, uncached tokens only
  + θ2·d·L·R·(τin·τout + τout²/2)               reading the KV cache, full context
  + (θ0 + θ3·d·L)·τout                           base cost per output token
```

- **Applying it to Claude Code logs, per request** ([derived], g2 §2):
  - τin = input + cache_write + cache_read
  - τc = cache_read
  - τout = output
- **Effect** (Llama-3.1-8B, 247 output tokens; [SIMPLE] Table 8):
  - 5K fresh context costs 138 J.
  - 68K fresh context costs 1,788 J.
  - 68K context with 63K cached costs 669 J: caching cuts prefill by 93%, but the KV-cache term, 86% of what remains, is unaffected.
- **Limits:**
  - Claude's architecture (d, L, R) is not public, so only the shape carries over. The coefficients would have to be scaled to a published anchor.
  - SIMPLE's measurements stop at 8,192 total tokens, so the 68K results are extrapolations (g2).
  - Measured effects are smaller: about 3× from 2K to 10K for a 70B model ([TokenPowerBench]), and only 1.0–1.5× in Blackwell's single-stream agents.
  - **Taken together, a context term is justified, but its coefficient is uncertain by about 1–10×** (g2 verdict e).

### 4.4 Model size

- **Measured ratios between models:**
  - Llama 3.1 70B vs 8B: about 7.3× energy per generation on datacenter GPUs with batching ([ML.ENERGY] Table 4 p.25).
  - 1B → 70B: 7.3× per token ([TokenPowerBench]).
  - Dense 32B vs MoE with 3B active parameters: about 7× per token ([AGU] exp2).
- **MELODI's "two orders of magnitude" is overstated.** Its own tables show 17–25×, and the comparison is confounded by different hardware (g4).
- Energy scales roughly with **active** parameters. A mixture-of-experts model like Mixtral 8×7B costs about the same per token as a dense 8B model ([TokenPowerBench]).
- Claude model sizes are not public. The only per-model Claude factors available are price ratios (ClaudeCarbon; EcoLogits via Ruf: Opus 4.6 = 6.68 Wh per 1k output tokens), or Jegham's estimates from API latency:
  - Claude-3.7 Sonnet: 0.95 / 2.99 / 5.67 Wh for short / medium / long queries.
  - Claude-3.5 Haiku: 0.98 / 4.46 / 8.01 Wh ([Jegham] Table 4 p.8).
  - In Jegham's estimates Haiku is not cheaper than Sonnet, which illustrates how weak this inference is.

### 4.5 How requests are served (batching)

| Effect | Size | Source |
|---|---|---|
| 1 → 16 requests per second | 6.2× (Qwen 27B) to 11.1× (gpt-oss) less energy per token | [Blackwell] p.4–5 |
| Sequential agent vs batched server | 32–105× more energy per output token | [Blackwell] |
| Batch 4 → 8 → 16 | −45%, then −43% | [Jegham] p.18 |
| Saturated batch (64 concurrent requests) vs 1 | about 5× less | [AGU] exp2 |
| Serving configuration alone | about 3.7× | [ML.ENERGY] Table 5 |
| Non-production benchmarks vs production | 4–20× too high | [Watershed] p.12 (Oviedo et al.; open-weight models) |

Claude Code requests are served by Anthropic's batched production fleet. **Measurements of local or single-stream agents (Blackwell, Quantized, AgentStop, Librarian, Scout) are upper bounds on energy per token, not central values.**

---

## 5. Step 3: system boundary (host, idle, PUE)

| Component | Size | Source |
|---|---|---|
| Accelerators → full server (CPU, DRAM) + idle + overhead | Google median prompt: 0.14 accelerators + 0.06 CPU/DRAM + 0.02 idle + 0.02 overhead = 0.24 Wh; full / accelerators ≈ 1.72× | [Google] Table 1 p.6, p.7 |
| GPU-only telemetry misses | 48.4–80.1% of system energy (workstation, sequential agents) | [Blackwell] p.1 |
| | 41–45% | [Quantized] p.4, citing Luo et al. |
| Subtracting idle | removes 38–74% of gross GPU energy | [Scout] p.26 |
| Model loading | 1.5–2.9 kJ, about as much as a short attempt | [Quantized] p.24 |
| PUE | Google fleet 1.09; AWS 1.14; Azure 1.12; Watershed hyperscaler 1.10, unknown 1.56, US average 1.45; ClaudeCarbon 1.2 | [Google] p.8; [Jegham] Table 1; [Watershed] Table 2 |
| OpenAI boundary | includes "CPUs, memory, networking, cooling, electrical losses, and idle or unavailable capacity" | [OpenAI] p.1 |
| TokWatt harmonisation | GPU-only figures × 1.72; figures without facility overhead × 1.13 | [TokWatt] p.6 |

Most estimates leave out the **client device, networking and tool execution** (running tests, Docker): Watershed, ClaudeCarbon, OpenAI, Ruf. Ruf et al. exclude container and test energy and call their results lower bounds (p.1). Quantized Agents recommends counting the tests the agent runs while working (p.19).

---

## 6. Step 4: CO₂

**Formula:** CO₂e = facility kWh × grid intensity, plus embodied and training emissions as separate lines ([Watershed] p.23; [Jegham] Eq. 5; [OpenAI] p.9).

**Grid intensity values in use (gCO₂e/kWh):**

| Value | What it is | Source |
|---|---|---|
| 341 | US average (eGRID 2024) | [Watershed] |
| 384 | US average (EPA 2024) | [ClaudeCarbon] |
| 349.7 | EPA operational | [AGU] |
| 325 | life-cycle mix (IPCC × US shares) | [AGU] |
| 287 | AWS | [Jegham] Table 1 |
| 345 / 94 | Google 2024, location / market | [Google] p.6 |
| 25.6 | Sweden | [Ruf] |

Market-based emissions at Google sites are **89% lower** than location-based ([OpenAI] p.6). Report both, and use location-based as the headline for a personal footprint unless the provider discloses market-based data for its region ([Watershed]).

**Embodied hardware emissions:** 0.017 / 0.025 kgCO₂e/MTok (hyperscaler / unknown) ([Watershed] Table 2). The derivation (H100 at 164 kgCO₂e, 4 years, 50% utilisation) gives 0.017 only without the stated 25–40% uplift for hosts and buildings (g5 #7).

**Training:**

- Watershed: 0.1 / 0.5 kgCO₂e/MTok. Training's share of the total swings from 5% to 83% depending on the assumed lifetime token count.
- OpenAI: 2.43 Wh per query for one flagship model, and it "recommend[s] against explicitly combining it with inference" (p.12).
- Keep training as a separate line.

**On a very clean grid the embodied term can dominate.** For Opus at Sweden's 25.6 g/kWh it is about 870 of 1,936 mg per task [derived, Ruf].

---

## 7. Step 5: water

**The formula, from OpenAI p.8–9, consistent with Jegham Eq. 4:**

```
W_direct   = E_IT       × WUE_site            (on-site cooling, L/kWh)
W_indirect = E_facility × WI_grid             (water to generate the electricity, L/kWh)
```

- **Report these separately; don't add them.** OpenAI says they "should not be considered together. They may exist in entirely different watersheds" (p.14). Jegham does add them.
- **Google reports only W_direct** (water = (E_total − E_overhead) × WUE, with WUE 1.15 L/kWh; [Google] p.6). Hugging Face criticises this omission ([HF]).

**Factors:**

| Factor | Value | Source |
|---|---|---|
| On-site WUE, AWS (Anthropic, Meta) | 0.18 L/kWh | [Jegham] Table 1 (modelled) |
| On-site WUE, Azure | 0.30 L/kWh | [Jegham] |
| On-site WUE, Google fleet | 1.15 L/kWh | [Google] p.6 |
| Off-site water, AWS / Azure | 5.11 / 4.35 L/kWh | [Jegham] Table 1 (WRI guidance) |
| Grid water by source | coal 1.96, gas 0.95, nuclear 1.89, oil 2.02, **hydro 42.74 (gross)**, solar 0.03, wind 0.00 L/kWh | [OpenAI] Table A1 p.17 |
| Watershed | WUE as an optional disclosure only (example 0.12 L/kWh), no default | [Watershed] p.39 |
| Scout | an assumed grid intensity of 1–3 L/kWh | [Scout] p.23 |

**Example:** the AWS factors give about 0.16 L/kWh on-site and 5.11 L/kWh off-site [derived]. A heavy developer-day of ~3 kWh would then use **~0.5 L on-site and ~15 L off-site** [derived]. The off-site figure depends heavily on how hydropower is counted ([OpenAI] Table 1: 0.91 → 0.55 mL per median query without hydro).

**Published water figures per query** give a sense of scale:

| Source | Water per query | Boundary |
|---|---|---|
| OpenAI ChatGPT + Codex, median / mean | 0.002 / 0.97 mL direct; 0.91 / 11 mL indirect (US) | [OpenAI] Table 1 |
| Google Gemini, median | 0.26 mL | on-site only. The 0.12 mL narrow figure counts accelerators only and uses only the top-10% most efficient data centres; the paper's text says 0.15 mL while Table 2 says 0.12 |
| Mistral, 400-token response | 45 mL | life-cycle, direct and indirect not separated ([OpenAI] p.4; [HF]) |

---

## 8. Functional units and reporting

- **Report several units.** Energy can be reported "for the end-to-end benchmarking run, for each generated response, or for each token generated", and per-token reporting "may ignore model- and task-specific characteristics" ([ML.ENERGY] p.3).
- **Five recommended practices** ([Quantized] p.19):
  1. Report energy per completed task alongside energy per token.
  2. Charge failed attempts to the completed ones: E = Ō⁺ + Ō⁻(1−p)/p (p.6).
  3. Repeat attempts and compare differences with run-to-run noise.
  4. State the boundary and whether model loading is included.
  5. Count the tests the agent runs while working, but not the final scoring.
- **Label each value's provenance and boundary.** Mark it as measured, estimated, assumed or unknown, and treat missing parts as making the total a lower bound, not zero ([Scout]). TokWatt flags five boundary components: accelerators, host, idle, facility, embodied (Table 2 p.5).
- **Give ranges or distributions.** AGU uses Monte Carlo and reports P10–P90 as "conditional scenario ranges, not confidence intervals". ACEM recommends Monte Carlo or Bayesian cost distributions (p.19).
- **Units that work for an individual or small team:**
  - per request and per session: for diagnosis
  - per day or week: for trends
  - per merged PR or commit: as an output unit, used cautiously, as in CNaught
  - per task or resolved task: when comparing models or agent setups

**Reference values for sanity checks** (facility energy unless stated):

| Unit | Value | Source |
|---|---|---|
| Short chat answer | 0.34 Wh (0.16–0.99) | [TokWatt] Table 4 |
| ChatGPT + Codex query, median / P90 / mean | 0.33 / 2.7 / 2.9 Wh | [OpenAI] Table 1 |
| Coding-agent session | 321 Wh (41–1,200) | [TokWatt] |
| Couch median session | 41 Wh (24 requests, 592k tokens) | [Couch] |
| Prompt typed into Claude Code (all calls it triggers) | ~150 Wh (60–290) | [Hausfather] |
| SWE-bench task, API models, output tokens only | 2.3–41.7 Wh | [Ruf] Table 2 (lower bound) |
| SWE-bench task, local 30B-A3B 4-bit on an M1 Max | 2.7 Wh | [AgentStop] Table 2 |
| SWE-bench episode, local GPU only | 2.9–34 Wh | [Librarian] [derived] |
| Developer-day | 1.3 kWh ([Couch]); 3.0 kWh ([Hausfather]); 3.25 kWh, 2.29–4.44 ([AGU]); 2.15 kWh, 1.2–5.9 ([TokWatt]) | |
| Developer-day, CO₂ | ~1.0 kg ([Hausfather] [derived]); 1.05 kg, 0.72–1.46 ([AGU]) | |
| Commit (CNaught) | 613 g CO₂e (blog); 0.42 kg (repo). Output share probably inflated | [CNaught] |

---

## 9. Recommended method for an individual or small team

### Tier 1: what is defensible now

1. **Activity data.**
   - Read per-request counts of the four token types from transcripts or OpenTelemetry.
   - De-duplicate by request id, include subagents, and keep the model name and session id.
   - For a team, aggregate centrally without showing individuals.
2. **IT energy from type-specific factors, with a central value and a range.**
   - Output and fresh input: anchor on Watershed's hyperscaler factors (0.96 / 0.32 Wh/1k). Use Couch (1.95 / 0.39) and Watershed's unknown-provider factors (2.1 / 0.70) as the upper side.
   - Cache write: **1.0× fresh input** (the 1.25× premium is pricing, not physics).
   - Cache read: central **0.1× fresh input**, swept over **0.01–0.25×** ([Hausfather]). The physical evidence (0–0.084×, rising with output length in SIMPLE) supports this bracket. Report the result of the sweep, not just the spread between methods that share the same assumption.
3. **Facility energy.** Multiply by PUE 1.10–1.2 for a hyperscaler, or ≤1.56 if unknown. Note whether host and idle energy are already inside the factor: Watershed's factors are derived from Google's 0.24 Wh, which includes them.
4. **CO₂.** Location-based with a regional factor if the serving region is known, otherwise 341 g/kWh. Show market-based only if the provider discloses it.
5. **Water.** Report direct (E_IT × WUE_site, about 0.18 L/kWh for AWS) and indirect (E_facility × about 5.1 L/kWh) as two separate numbers, with the hydropower caveat.
6. **Embodied and training** as separate lines with their large stated uncertainty. Not part of the headline figure.
7. **Report** per day, per session and per task or PR, all with ranges and a boundary label.

### Tier 2: refinements the evidence supports, though nobody has yet calibrated them for Claude

- A **context × output term** per request, the KV-cache term in SIMPLE. Its coefficient is uncertain by about 1–10×, so present it as a sensitivity.
- **Factors per model.** Scale with active parameters where they are known; otherwise use price ratios as a sensitivity only.
- **A serving-regime note.** Factors from local or single-stream measurements are upper bounds for a batched cloud service.

### What a user cannot know

- the hardware and model size behind each Claude model
- batch sizes and utilisation
- the data-centre region per request
- the real energy of a cache read
- the provider's PUE, WUE and market-based grid factor

Until providers disclose energy per token type, as OpenAI has started to do per query, **expect the result to be uncertain by about one order of magnitude** (ClaudeCarbon says 2–4× either way; the Hausfather range is 70–330 kWh, i.e. 0.4–1.9× of 170 kWh).

---

## 10. Open gaps in the literature

1. No measured production energy for a cache read, from any provider (g2, g3, g4, g5).
2. No Anthropic disclosure of anything. OpenAI's Codex data is blended with ChatGPT (p.9).
3. Context-length effects in batched production serving at 50–200K tokens are unmeasured. SIMPLE extrapolates beyond 8K, and Blackwell is single-stream.
4. No study converts agentic-coding energy to water with measured provider WUE.
5. Tool execution, CI and client-side energy are almost never included.
6. Per-task figures for frontier API agents rest only on EcoLogits estimates ([Ruf]).

---

## 11. What this means for `claude-code-energy-estimation`

The repo already does most of what the literature asks: four token types, de-duplication, subagents, three methods with a range, and documented boundaries. Changes the evidence supports:

1. Add a **cache-read sweep (0.01 / 0.1 / 0.25)** as the main uncertainty band. All three methods share 0.1×, so the spread between them understates the uncertainty. *Done in the local reports (December 2026); not in the Grafana dashboard.*
2. Make the **cache-write weight 1.0×** (or show it as a sensitivity). *Done for the Watershed variants (December 2026). Couch and ClaudeCarbon keep their published 1.25×.*
3. Add **water** (direct and indirect, separately) and a **per-session view**. Optionally add a context × output sensitivity term.
4. Fixes to `METHODS_COMPARISON.md` and the code found when checking them against the originals (g5 §6):
   - The Watershed worked example's 5.4 t / 3.7 t **already include** the 1.8 t of training, so "plus 1.8 t training" double counts it.
   - The detailed example uses PUE 1.45, not 1.10.
   - The comment in `watershed.ts` saying the simplified example has no embodied or training emissions is wrong.
   - `watershed.ts` applies embodied and training emissions to cache-weighted tokens, whereas the paper defines them on (I + O). That changes those two lines by about 6–7×.
   - `--cache full` is described as "Watershed", but Watershed's footnote 54 recommends a discount.
   - Minor:
     - The 0.1 / 1.25 cache weights in the Watershed variant come from Couch and ClaudeCarbon, not from Watershed.
     - The Oviedo 4–20× applies to open-weight, non-production benchmarks.
     - The Sonnet fallback for unknown model names is the repo's own choice, not ClaudeCarbon's.
     - Google's figures: 33× is the reduction in energy per prompt, and 44× (total) or 47× (Scope 2) the reduction in emissions per prompt ([Google] p.1, p.7). Watershed's "47-fold reduction in the energy cost" mixes them up (p.6).

---

## 12. Sources (all read in full)

| Key | Source | Kind |
|---|---|---|
| OpenAI | Chun, Donnelly, Mohammad, Gaubert, *Inference Water and Energy Use*, OpenAI, 9 Dec 2026. https://cdn.openai.com/pdf/inference-energy-and-water-use.pdf | Company report; method reviewed by Watershed, data not audited |
| Google | Elsworth et al., *Measuring the environmental impact of delivering AI at Google Scale*, arXiv:2508.15734 (2025). https://arxiv.org/pdf/2508.15734; blog: https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference | Company preprint, not third-party verified |
| Jegham | Jegham et al., *How Hungry is AI? Benchmarking Energy, Water, and Carbon Footprint of LLM Inference*, arXiv:2505.09598 v6. https://arxiv.org/pdf/2505.09598 | Preprint, modelled |
| HF | Luccioni & Alves da Costa, *What kind of environmental impacts are AI companies disclosing?*, Hugging Face, Sept 2025. https://huggingface.co/blog/sasha/environmental-impact-disclosures | Blog |
| Blackwell | Luo et al., *Where Does the Energy Go? Profiling LLM Agent Inference on Blackwell GPUs*, arXiv:2609.29707 v2. https://arxiv.org/pdf/2609.29707 | Preprint, measured |
| SIMPLE | Pizzini Cavagna et al., *The SIMPLE Law for Energy Cost of LLM Inference*, arXiv:2611.03330 v2. https://arxiv.org/pdf/2611.03330 | Preprint, measured + model |
| SweetSpot | Pizzini Cavagna et al., *SweetSpot: An Analytical Model for Predicting Energy Efficiency of LLM Inference*, arXiv:2602.05695 (ICPE '26). https://arxiv.org/pdf/2602.05695 | Peer-reviewed |
| TokenPowerBench | Niu et al., *TokenPowerBench*, arXiv:2512.03024 (AAAI 2026). https://arxiv.org/pdf/2512.03024 | Peer-reviewed |
| Ruf | Ruf, de Mailly Nesle, Detyniecki, *Toward Sustainable Agentic AI: Carbon Tradeoffs Across Iterative Self-Refinement and Tool-Augmented Coding*, arXiv:2611.12128 (GREEN-AI @ CIKM 2026). https://arxiv.org/pdf/2611.12128 | Workshop paper, estimated |
| Quantized | Abkin et al., *Measuring the Energy Cost of Completing Tasks with Quantized Language-Model Agents*, arXiv:2610.32417 v3. https://arxiv.org/pdf/2610.32417 | Preprint, measured |
| AgentStop | Pham et al., *AgentStop*, arXiv:2605.15206 (CAIS '26). https://arxiv.org/pdf/2605.15206 | Peer-reviewed, measured |
| Librarian | Cho et al., *Long Live the Librarian!*, arXiv:2605.27787. https://arxiv.org/pdf/2605.27787 | Preprint, measured |
| Scout | Shahid & Imteaj, *Scout*, arXiv:2611.36822 v2. https://arxiv.org/pdf/2611.36822 | Preprint; short educational requests, not agents |
| TokWatt | Bahi, *TokWatt*, arXiv:2610.39846. https://arxiv.org/pdf/2610.39846 | Preprint, compilation of published figures |
| MELODI | Husom et al., *The Price of Prompting*, arXiv:2407.16893 v2. https://arxiv.org/pdf/2407.16893 | Preprint, measured |
| ML.ENERGY | Chung et al., *The ML.ENERGY Benchmark*, arXiv:2505.06371 (NeurIPS 2025 D&B). https://arxiv.org/pdf/2505.06371 | Peer-reviewed, measured |
| Bai | Bai et al., *How Do AI Agents Spend Your Money?*, arXiv:2604.22750 v3. https://arxiv.org/pdf/2604.22750 | Preprint, token usage |
| ACEM | El-Ramly, *ACEM: A Cost Estimation Model for Agentic Software Engineering*, arXiv:2608.02582 | Preprint, not validated |
| Watershed | Bistline et al., *Estimating GHG Emissions from AI Use: Framework for Corporate-Level Measurement* (defaults June 2026). https://cdn.sanity.io/files/3ogo9b9g/production/a5c1f64ca5864e61b47e6384ee4d0ed31bc861f4.pdf | White paper |
| Couch | Couch, *Electricity use of AI coding agents*, 20 Jan 2026. https://simonpcouch.com/blog/2026-01-20-cc-impact/ | Blog |
| Hausfather | Hausfather, *The real energy use of agentic AI*, The Climate Brink, 5 Aug 2026. https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai | Blog |
| CNaught | CNaught blog, 27 May 2026 (https://www.cnaught.com/blog/ai-coding-agents-are-emitting-250-000-tonnes-of-carbon-emissions-each-year-heres-how-we-got-there) and https://github.com/CNaught-Inc/coding-agent-emissions/blob/main/METHODOLOGY.md | Blog + repo |
| ClaudeCarbon | metztim, *ClaudeCarbon METHODOLOGY.md* v1.2. https://github.com/metztim/claude-carbon/blob/main/METHODOLOGY.md | App methodology |
| AGU | Zhang, Cheng, Huang, Dai, Kovscek (Stanford), *What Should We Count? Token Accounting for the Carbon Footprint of Agentic AI*, AGU 2026 poster. https://github.com/geoz-lab/swe_token_energy (poster `AGU_Token/AGU26_Token_GeoZhang.png`, `numerical/README.md`, `exp2_results`) | Poster + reproducible repo |

Cited only second-hand, not read: Liu et al., *Agentic coding in the wild: GitHub Copilot traces* (arXiv:2608.00101, via SIMPLE); SWEnergy (via Librarian); Oviedo et al. 2026 (via Watershed); Epoch AI's GPT-4o estimates (via Couch).

