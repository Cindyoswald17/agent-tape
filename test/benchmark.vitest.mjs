import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script = fileURLToPath(new URL('../benchmarks/local.mjs', import.meta.url));
const run = (...args) =>
  spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30000 });
it('reports configurable capture/seal/parse/replay and proves frozen callbacks stay unused', () => {
  const result = run('--calls=3', '--payload-bytes=17', '--max-bytes=10000');
  expect(result.status, result.stderr).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report.calls).toBe(3);
  expect(report.payloadBytes).toBe(17);
  expect(report.artifactBytes).toBeLessThanOrEqual(10000);
  expect(report.liveCalls).toEqual({ capture: 3, replay: 0 });
  for (const stage of ['capture', 'seal', 'parse', 'fullReplay']) {
    expect(report.stages[stage].wallMs).toBeGreaterThanOrEqual(0);
    expect(report.stages[stage].after.rss).toBeGreaterThan(0);
  }
});
it.each([
  ['--calls=100001'],
  ['--payload-bytes=65537'],
  ['--calls=10', '--max-bytes=10'],
  ['--unknown=1'],
  ['--calls=1', '--calls=2'],
])('rejects unsafe or ambiguous workload: %j', (...args) => {
  expect(run(...args).status).not.toBe(0);
});
