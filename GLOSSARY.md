# Token usage of Claude Code and GitHub Copilot

Records how many tokens Claude Code and GitHub Copilot use and estimates the electricity and emissions behind them with published methods.

## Usage

**Tool**:
The program whose usage is recorded: Claude Code, GitHub Copilot CLI or GitHub Copilot in VS Code.

**Transcript**:
A Claude Code session log on disk, one JSON entry per line; the source of every Claude Code usage figure in the local view.
_Avoid_: log file, session file

**Session**:
One conversation with a tool. In Claude Code, its main transcript plus any subagent transcripts. In Copilot, one folder under `~/.copilot/session-state/`.

**Session total**:
One model's token counts over a whole Copilot session, used when Copilot kept no record per request. It counts on the day the session ended.

**Request**:
One API call to a model, identified by its request id. A Claude Code transcript may spread one request over several lines; it still counts once.
_Avoid_: model call, message, usage line

**Synthetic request**:
A transcript entry Claude Code writes itself, with model `<synthetic>`; not a model call, so never counted.

**Token type**:
One of input, output, cache write, cache read. Cache write and cache read are the domain names for `cache_creation_input_tokens` and `cache_read_input_tokens` in a transcript, and for `cacheWriteTokens` and `cacheReadTokens` in Copilot. Input never includes cached tokens; Copilot's own input count does, so they are subtracted.

**Token counts**:
The number of tokens of each token type, for one model over a set of requests or session totals.

**Usage store**:
The record of every request and session total seen so far, with its tool, session, model, time and token counts.
_Avoid_: database, DB, ledger

## Estimation

**Method**:
A published way of turning token counts into electricity and emissions (Couch, ClaudeCarbon, Watershed).
_Avoid_: model (means the AI model), methodology

**Estimate**:
What a method returns for some token counts: any of electricity (kWh), operational emissions (location- or market-based), embodied and training emissions. A missing figure means the method does not cover it.

**Cache-read sweep**:
Every method recomputed with a cache read counted as 0.01, 0.1 and 0.25 of an input token. Its lowest and highest values are the uncertainty range.
