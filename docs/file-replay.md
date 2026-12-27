# File-backed replay and recovery (v0.3.0 SDK)

These SDK APIs are published in v0.3.0. In-memory `record()` has no journal; `Session` and the published CLI retain their materialized behavior. The [unreleased source follow-up](upgrade-0.3.md) adds explicit file-backed CLI commands.

`recordFile(path, orchestration, options?)` writes each completed boundary to a private `.tape.jsonl.journal` and fsyncs it before returning. Normal completion, including a recorded application failure, atomically publishes a sealed tape. Storage/protocol failure retains the journal and refuses publication. Existing destinations are rejected before user callbacks. Per-call durability adds I/O latency.

`verifyFile(path, baseline, candidate, options?)` validates and snapshots the entire evidence before running either orchestration. Baseline always uses full replay; candidate can use full (default) or partial. Strict matching remains default. Unknown calls, caught boundary violations and incomplete evidence cannot certify a fix.

```js
import { recordFile, verifyFile } from '@agent-tape/core';
await recordFile('failure.tape.jsonl', baseline);
const verdict = await verifyFile('failure.tape.jsonl', baseline, candidate);
```

`FileSession.replay(path, options?)` provides `{ session, dispose }`; call `dispose()` in a finally block. `session.run()` returns compact metadata: `consumed`, `remaining`, `recordedCalls`, `modelCalls`, failure and violation. Its `tape.calls` is empty by design and must not be used as a complete recording for TraceDiff. Use the original captured files for comparisons.

Memory depends on the largest record and file buffers, excluding data retained by user code. Snapshots need disk space proportional to the input and add validation time. In the source follow-up, SDK verification shares one validated snapshot and drains/rechecks the seal after each run. Isolated CLI workers intentionally retain independent snapshots. Default limits are 512 MiB decoded artifact, 64 MiB per record, and 100000 calls. Options accept `maxBytes`, `maxLineBytes` and `temporaryDirectory`. SDK callbacks run in-process; this API does not provide a deadline or process sandbox. Wrapper calls remain sequential and awaited.

## Recover inspection evidence

`recoverJournal(journalPath, outputPath, options?)` retains complete records and discards only an unterminated last line. Malformed complete records fail. The sealed output always has `incomplete: true`, including journals containing a final result, and cannot certify fixes through either verification API. Older readers reject this new optional header rather than certifying it. Existing version-1 tapes retain their bytes and behavior.

Recovery never executes callbacks or resumes external effects. A crash between an effect and its durable record leaves an uncertain effect; automatically repeating it could duplicate writes or network requests. Recovery is for diagnosis. Make a new complete recording for fix verification. Protect journals with the same care as private tapes.

## Reproduce bounded-heap validation

```sh
npm run build
node --max-old-space-size=128 benchmarks/file-session.mjs 70
```

This runs full baseline/candidate verification of synthetic 32 KiB outcomes and asserts zero live callbacks. It reports whole-process peak RSS and elapsed time including snapshots; results are workload-specific, not latency guarantees. The memory-budget assertion is a local stress check, not a universal CI threshold.

A [70 MiB local sample](benchmarks/file-replay-70mib.json) verified 2240 calls with zero live callbacks under a 128 MiB old-space heap. It took about 12.1 seconds and peaked at about 94.2 MiB RSS on the recorded Linux/Node environment. This is one sample, not a cross-platform performance claim.

## Journal retries and source CLI

A leftover `PATH.journal` blocks capture without overwriting evidence. Source errors name the journal and `agenttape recover JOURNAL NEW_OUTPUT.tape.jsonl`. With published v0.3.0, call `await recoverJournal('PATH.journal', 'inspection.tape.jsonl')` after importing it from `@agent-tape/core`. Recovery retains the original journal. Use a new recording path or explicitly move the inspected journal aside; do not delete it automatically.

After building source, `record AGENT TAPE --file-backed` uses `recordFile()`. `verify TAPE BASELINE CANDIDATE --file-backed` uses `prepareTape`, `FileSession` and the same verdict judges as `verifyFile()` while retaining separate workers and deadlines. Baseline is always full; candidate may be full or partial. Incomplete/scrubbed evidence is refused before module import. Default limits are 512 MiB decoded evidence and 64 MiB per record; CLI flags do not override them. There is no file-backed CLI replay/counterfactual command. Compact summaries are never used as TraceDiff input. These commands are unreleased, not in the 0.3.0 npm tarballs.
