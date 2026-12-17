# Claude Code token usage

Records how many tokens Claude Code uses and estimates the electricity and emissions behind them with published methods.

## Usage

**Transcript**:
A Claude Code session log on disk, one JSON entry per line; the source of every usage figure.
_Avoid_: log file, session file

**Session**:
One Claude Code conversation; its main transcript plus any subagent transcripts.

**Request**:
One API call to a model, identified by its request id. A transcript may spread one request over several lines; it still counts once.
_Avoid_: model call, message, usage line

**Synthetic request**:
A transcript entry Claude Code writes itself, with model `<synthetic>`; not a model call, so never counted.

**Token type**:
One of input, output, cache write, cache read. Cache write and cache read are the domain names for the transcript's `cache_creation_input_tokens` and `cache_read_input_tokens`.

**Token counts**:
The number of tokens of each token type, for one model over a set of requests.

**Usage store**:
The record of every request seen so far, with its session, model, time and token counts.
_Avoid_: database, DB, ledger

## Estimation

**Method**:
A published way of turning token counts into electricity and emissions (Couch, ClaudeCarbon, Watershed).
_Avoid_: model (means the Claude model), methodology

**Estimate**:
What a method returns for some token counts: any of electricity (kWh), operational emissions (location- or market-based), embodied and training emissions. A missing figure means the method does not cover it.

**Cache-read sweep**:
Every method recomputed with a cache read counted as 0.01, 0.1 and 0.25 of an input token. Its lowest and highest values are the uncertainty range.
