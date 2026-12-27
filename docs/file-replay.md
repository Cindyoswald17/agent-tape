# File-backed replay and recovery (v0.3.0 SDK)

These SDK APIs require v0.3.0. Check the registry version before installing, or build the matching source tag. The existing in-memory Session and CLI commands keep their current behavior.

`recordFile(path, orchestration, options?)` writes each completed boundary to a private `.tape.jsonl.journal` and fsyncs it before returning. Normal completion, including a recorded application failure, atomically publishes a sealed tape. Storage/protocol failure retains the journal and refuses publication. Existing destinations are rejected before user callbacks. Per-call durability adds I/O latency.

`verifyFile(path, baseline, candidate, options?)` validates and snapshots the entire evidence before running either orchestration. Baseline always uses full replay; candidate can use full (default) or partial. Strict matching remains default. Unknown calls, caught boundary violations and incomplete evidence cannot certify a fix.

```js
import { recordFile, verifyFile } from '@agent-tape/core';
await recordFile('failure.tape.jsonl', baseline);
const verdict = await verifyFile('failure.tape.jsonl', baseline, candidate);
```

`FileSession.replay(path, options?)` provides `{ session, dispose }`; call `dispose()` in a finally block. `session.run()` returns compact metadata: `consumed`, `remaining`, `recordedCalls`, `modelCalls`, failure and violation. Its `tape.calls` is empty by design and must not be used as a complete recording for TraceDiff. Use the original captured files for comparisons.

Memory depends on the largest record and file buffers, excluding data retained by user code. Preflight and baseline/candidate snapshots need disk space proportional to the input and add validation time. Default limits are 512 MiB decoded artifact, 64 MiB per record, and 100000 calls. Options accept `maxBytes`, `maxLineBytes` and `temporaryDirectory`. SDK callbacks run in-process; this API does not provide a deadline or process sandbox. Wrapper calls remain sequential and awaited.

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
