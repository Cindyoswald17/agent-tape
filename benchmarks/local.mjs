import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { platform, release, arch } from 'node:os';
import { record, Session, sealTape, parseTape, MAX_CALLS, MAX_TAPE_BYTES } from '@agent-tape/core';

const names = new Set(['calls', 'payload-bytes', 'max-bytes']);
const options = { calls: 1000, 'payload-bytes': 128, 'max-bytes': MAX_TAPE_BYTES };
const seen = new Set();
for (const arg of process.argv.slice(2)) {
  const match = /^--([a-z-]+)=(\d+)$/.exec(arg);
  if (!match || !names.has(match[1]) || seen.has(match[1]))
    throw new Error('Use --calls=N --payload-bytes=N --max-bytes=N (no duplicate flags)');
  seen.add(match[1]);
  options[match[1]] = Number(match[2]);
}
const calls = options.calls,
  payloadBytes = options['payload-bytes'],
  maxBytes = options['max-bytes'];
if (
  !Number.isSafeInteger(calls) ||
  calls < 1 ||
  calls > MAX_CALLS ||
  !Number.isSafeInteger(payloadBytes) ||
  payloadBytes < 0 ||
  payloadBytes > 65536 ||
  !Number.isSafeInteger(maxBytes) ||
  maxBytes < 1 ||
  maxBytes > MAX_TAPE_BYTES
)
  throw new Error('Limits: 1–100000 calls, 0–65536 payload bytes, 1–67108864 artifact bytes');
// Conservative JSONL envelope allowance, checked before allocating the workload.
if (calls * (payloadBytes + 1024) + 1024 > maxBytes)
  throw new Error('Workload exceeds configured artifact budget');
const payload = 'x'.repeat(payloadBytes);
let liveCalls = 0;
const run = async (session) => {
  const call = session.wrapTool('benchmark.read', ({ index }) => {
    liveCalls++;
    return { index, payload };
  });
  for (let index = 0; index < calls; index++) await call({ index });
};
const stages = {};
async function measure(name, fn) {
  const before = process.memoryUsage();
  const start = performance.now();
  const result = await fn();
  stages[name] = { wallMs: performance.now() - start, before, after: process.memoryUsage() };
  return result;
}
const tape = await measure('capture', () => record(run));
assert.equal(tape.result.failure, null);
assert.equal(liveCalls, calls);
const encoded = await measure('seal', () => sealTape(tape));
const artifactBytes = Buffer.byteLength(encoded);
assert.ok(artifactBytes <= maxBytes);
const parsed = await measure('parse', () => parseTape(encoded));
const captureCalls = liveCalls;
const replay = await measure('fullReplay', () =>
  new Session({ mode: 'full', tape: parsed }).run(run),
);
assert.equal(replay.violation, null);
assert.equal(replay.tape.result.failure, null);
assert.equal(replay.consumed, calls);
assert.equal(replay.remaining, 0);
assert.equal(liveCalls - captureCalls, 0);
console.log(
  JSON.stringify(
    {
      node: process.version,
      os: platform(),
      osRelease: release(),
      arch: arch(),
      calls,
      payloadBytes,
      maxBytes,
      artifactBytes,
      liveCalls: { capture: captureCalls, replay: liveCalls - captureCalls },
      method:
        'Single process; wall time includes stage validation. Memory bytes are process snapshots, not per-stage peaks; earlier stage objects remain retained. Synthetic repeated ASCII payload; no performance SLA.',
      stages,
    },
    null,
    2,
  ),
);
