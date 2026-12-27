# v0.3 contract corrections (unreleased source follow-up)

Both npm packages are published as **0.3.0**, with [verified release evidence](https://github.com/waqas-rashid1/agent-tape/releases/tag/v0.3.0). This document describes a subsequent source change. It does not republish 0.3.0 or claim the new flags are already installed from npm. Build this branch with `npm ci` and `npm run build` to test the corrections.

## Storage paths

- Published in-memory `record()`/`Session` and default CLI: no journal, materialized evidence, 64 MiB default reader refusal. Existing commands remain the default.
- Published SDK `recordFile()`/`verifyFile()`: completed-call journals and file-backed replay, 512 MiB decoded evidence and 64 MiB per record by default. Recovery is inspection-only, always `incomplete: true`, and never resumes effects or certifies fixes.
- Unreleased CLI `record --file-backed`/`verify --file-backed`: the same file-backed contract with separate baseline/candidate workers. Baseline must reproduce in full mode before the candidate runs; strict matching stays default. Partial candidate mode is explicit. Integrity, missing calls, unknown requests and caught violations remain checked. There is no file-backed replay/counterfactual command or implicit CLI size fallback.

```sh
# Source build only. Run commands separately; intentional capture failure exits 1.
npx --no-install agenttape record examples/agent.mjs disk.tape.jsonl --file-backed
npx --no-install agenttape verify disk.tape.jsonl examples/agent.mjs examples/fixed.mjs --file-backed
# Only if a crash/failed publication left this journal; use a new output filename.
npx --no-install agenttape recover disk.tape.jsonl.journal inspection.tape.jsonl
```

The journal stays intact after recovery. Record to a new path, or deliberately move the journal aside after inspection before retrying the old path. Both verification paths refuse recovered or scrubbed evidence. Compact file-run summaries contain counts and a result, not complete calls; never serialize them as full tapes or pass them to TraceDiff.

## Overlay migration

Replace direct `overlay.read/write/remove/list/snapshot` use with `const fs = overlay.bind(session)` and `await fs.read/write/remove/list/snapshot(...)`. Source removes direct methods and makes state private. Both list and snapshot are recorded filesystem observations. This intentionally changes the pre-1.0 API: callers that depended on unrecorded operations must migrate and recapture the affected runs. Old tapes are not silently given missing observations. Published 0.3.0 remains unchanged; avoid its unbound observations in orchestration.

The overlay is virtual and does not intercept host filesystem, Git or shell effects. `parallelCalls` only covers declared independent groups. Pull streams preserve adapter-visible chunks, not hidden TCP/TLS/HTTP framing. Source explicitly rejects non-Uint8Array byte chunks.

## Validation and resource boundaries

SDK verification shares one private validated snapshot and drains each reader through its seal after orchestration. CLI process isolation intentionally uses additional worker snapshots. In-memory verification shares one deeply frozen validated copy between sessions without exposing mutable evidence. None of these optimizations remove baseline replay, exact matching or sticky violations.

File-backed limits bound decoded bytes/records, not application allocations. Workers retain the 60-second default deadline and 1 MiB log quota. SDK runs are in-process without a built-in timeout. Source rejects existing symlink tapes/blobs; platforms without `O_NOFOLLOW` still have a check/open race, and ancestor races remain on all platforms. Keep evidence in trusted directories. See [security](../SECURITY.md).

AgentTape is not a sandbox. Unwrapped I/O can escape. Frozen replay does not retest changed repository code. `export-eval` remains an unimplemented bridge stub that exits 2. No npm publication is part of this follow-up.
