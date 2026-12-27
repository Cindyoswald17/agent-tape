# @agent-tape/core

Deterministic fix verification for TypeScript coding agents. Record JSON I/O boundaries, replay frozen model/tool results, and obtain an honest fix verdict.

See the [project guide](https://github.com/waqas-rashid1/agent-tape#readme), [API reference](https://github.com/waqas-rashid1/agent-tape/blob/main/docs/api.md), and [integration contract](https://github.com/waqas-rashid1/agent-tape/blob/main/docs/integration.md).

```js
import { record, verify } from '@agent-tape/core';
const baseline = async (session) => {
  const read = session.wrapTool('read', () => '{"value":42}');
  JSON.parse(await read(null)).value.toUpperCase();
};
const candidate = async (session) => {
  const read = session.wrapTool('read', () => {
    throw new Error('must stay frozen');
  });
  String(JSON.parse(await read(null)).value).toUpperCase();
};
console.log(await verify(await record(baseline), baseline, candidate));
```

Strict matching is the default. Wrap all nondeterministic I/O. Outer JSON calls must be sequential and awaited; explicit `parallelCalls` groups provide independent concurrent tasks. `verify()` uses the current process; use the CLI for separate baseline/candidate processes. Frozen test outputs are not fresh evidence that changed repository code passes tests.

Node.js 22+. ESM and TypeScript declarations. Apache-2.0. No runtime dependencies.

Published v0.3.0 includes streaming `iterateTape`, `writeTapeRecords`, `verifyTapeFile` and `traceDiffFiles`, optional payload sidecars/hash chains/zstd archives, redaction manifests and explicit binary/path/MCP/collected-stream helpers. In-memory `record()` has no journal; materialized `readTape` (64 MiB default) and `Session` retain calls in memory. Published `recordFile()` journals completed calls, and `verifyFile()` uses file-backed replay (512 MiB decoded default, 64 MiB per record). `recoverJournal()` always produces incomplete inspection evidence, never fix certification. `parallelCalls`, `streamLlm`, `streamBytes` and `FileOverlay` are explicit SDK ports. The overlay does not intercept the host filesystem. Old v1 tapes remain supported; strict matching stays the default. See the [upgrade contract](https://github.com/waqas-rashid1/agent-tape/blob/main/docs/upgrade-0.2.md).

The unreleased source follow-up restricts overlay access to `overlay.bind(session)` and records asynchronous `read`, `write`, `remove`, `list` and `snapshot` calls. Direct instance reads/mutations are removed to prevent unrecorded observation. See the [migration and remaining limits](https://github.com/waqas-rashid1/agent-tape/blob/main/docs/upgrade-0.3.md); these corrections are not in the published 0.3.0 tarball.
