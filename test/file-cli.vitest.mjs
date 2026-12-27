import { it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { record, writeTape, scrubTape } from '@agent-tape/core';
const cli = resolve('packages/cli/bin/agenttape.js');
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agenttape-file-cli-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}
async function moduleFile(name, body) {
  const path = join(dir, name + '.mjs');
  await writeFile(path, body);
  return path;
}
const call = "await s.wrapTool('read',()=>42)(null);";
const broken = `export async function run(s) { ${call} throw new TypeError('broken'); }`;
it('file CLI retains all five verdicts, strict matching, isolation, and baseline-first execution', async () => {
  const baseline = await moduleFile('baseline', broken),
    tape = join(dir, 'failure.tape.jsonl');
  const recorded = await run('record', baseline, tape, '--file-backed', '--chain', '--deduplicate');
  expect(recorded.status, recorded.stderr).toBe(1);
  expect(JSON.parse(recorded.stdout).calls).toBe(1);
  const cases = [
    ['fixed', `export async function run(s) { ${call} }`, 0, 'fixed'],
    ['same', broken, 1, 'still_failing'],
    [
      'different',
      `export async function run(s) { ${call} throw new RangeError('different'); }`,
      1,
      'diverged',
    ],
    ['skipped', 'export async function run() {}', 1, 'diverged'],
    [
      'extra',
      `export async function run(s) { ${call} try { await s.wrapTool('missing.exact',()=>null)(null); } catch {} }`,
      2,
      'cannot_judge',
    ],
    [
      'changed',
      `export async function run(s) { try { await s.wrapTool('read',()=>42)({changed:true}); } catch {} }`,
      2,
      'cannot_judge',
    ],
  ];
  for (const [name, source, status, verdict] of cases) {
    const candidate = await moduleFile(name, source);
    const result = await run('verify', tape, baseline, candidate, '--file-backed');
    expect(result.status, result.stderr).toBe(status);
    expect(JSON.parse(result.stdout).verdict).toBe(verdict);
    if (name === 'extra') expect(JSON.parse(result.stdout).callName).toBe('missing.exact');
  }
  const marker = join(dir, 'candidate-ran');
  const never = await moduleFile(
    'never',
    `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(marker)},'ran'); export async function run() {}`,
  );
  const wrong = await moduleFile('wrong', 'export async function run() {}');
  const failed = await run('verify', tape, wrong, never, '--file-backed');
  expect(JSON.parse(failed.stdout).verdict).toBe('cannot_reproduce');
  await expect(stat(marker)).rejects.toThrow();
  const stateful = await moduleFile(
    'stateful',
    `let ran=false; export async function run(s) { ${call} if(!ran) {ran=true; throw new Error('first');} }`,
  );
  const stateTape = join(dir, 'state.tape.jsonl');
  expect((await run('record', stateful, stateTape, '--file-backed')).status).toBe(1);
  expect(
    JSON.parse((await run('verify', stateTape, stateful, stateful, '--file-backed')).stdout)
      .verdict,
  ).toBe('still_failing');
  expect((await run('export-eval')).status).toBe(2);
});
it('file CLI refuses incomplete, scrubbed and corrupt evidence before importing agent modules', async () => {
  const baseline = await moduleFile('baseline', broken);
  const tape = await record(async (s) => {
    await s.wrapTool('read', () => 42)(null);
    throw new TypeError('broken');
  });
  for (const [name, value] of [
    ['incomplete', { ...tape, header: { ...tape.header, incomplete: true } }],
    ['scrubbed', scrubTape(tape)],
  ]) {
    const path = join(dir, name + '.tape.jsonl');
    await writeTape(path, value);
    const result = await run(
      'verify',
      path,
      'missing-baseline.mjs',
      'missing-candidate.mjs',
      '--file-backed',
    );
    expect(JSON.parse(result.stdout)).toMatchObject({
      verdict: 'cannot_reproduce',
      message: expect.stringMatching(/incomplete/),
    });
  }
  const bad = join(dir, 'bad.tape.jsonl');
  await writeFile(bad, 'bad');
  const result = await run('verify', bad, baseline, baseline, '--file-backed');
  expect(JSON.parse(result.stdout).verdict).toBe('cannot_reproduce');
});
it('file CLI journal retry provides a working inspection-only recover command', async () => {
  const baseline = await moduleFile('baseline', broken),
    path = join(dir, 'retry.tape.jsonl');
  const header = { type: 'header', version: 1, snapshotId: null };
  await writeFile(path + '.journal', JSON.stringify(header) + '\n{"type":');
  const retry = await run('record', baseline, path, '--file-backed');
  expect(retry.status).toBe(2);
  expect(retry.stderr).toContain(path + '.journal');
  expect(retry.stderr).toContain('agenttape recover');
  const inspection = join(dir, 'inspection.tape.jsonl');
  const recovered = await run('recover', path + '.journal', inspection);
  expect(recovered.status, recovered.stderr).toBe(0);
  expect(JSON.parse(recovered.stdout).incomplete).toBe(true);
  expect(
    JSON.parse((await run('verify', inspection, baseline, baseline, '--file-backed')).stdout)
      .verdict,
  ).toBe('cannot_reproduce');
  expect(await readFile(path + '.journal', 'utf8')).toContain('{"type":');
});
it('file CLI partial mode keeps baseline frozen and only invokes the candidate model', async () => {
  const baseline = await moduleFile(
    'partial',
    `export async function run(s) { const answer=await s.wrapLlm('model',()=> 'bad')(null); await s.wrapTool('read',()=>42)(null); JSON.parse(answer); }`,
  );
  const fixed = await moduleFile(
    'partial-fix',
    `export async function run(s) { const answer=await s.wrapLlm('model',()=> '{}')(null); await s.wrapTool('read',()=>{throw Error('tool went live');})(null); JSON.parse(answer); }`,
  );
  const tape = join(dir, 'partial.tape.jsonl');
  expect((await run('record', baseline, tape, '--file-backed')).status).toBe(1);
  const result = await run('verify', tape, baseline, fixed, '--file-backed', '--mode', 'partial');
  expect(JSON.parse(result.stdout).verdict).toBe('fixed');
  expect(
    (await run('verify', tape, baseline, fixed, '--file-backed', '--mode', 'counterfactual'))
      .status,
  ).toBe(2);
});
it('file CLI verifies a tape above the materialized 64 MiB limit with zero live callbacks', async () => {
  const shared = `for(let i=0;i<66;i++) await s.wrapTool('large',()=> 'x'.repeat(1024*1024))(i);`;
  const baseline = await moduleFile(
    'large',
    `export async function run(s) { ${shared} throw new Error('broken'); }`,
  );
  const fixed = await moduleFile(
    'large-fixed',
    `export async function run(s) { for(let i=0;i<66;i++) await s.wrapTool('large',()=>{throw new Error('unexpected live callback');})(i); }`,
  );
  const tape = join(dir, 'large.tape.jsonl');
  const captured = await run('record', baseline, tape, '--file-backed');
  expect(captured.status, captured.stderr).toBe(1);
  expect((await stat(tape)).size).toBeGreaterThan(64 * 1024 * 1024);
  const memory = await run('verify', tape, baseline, fixed);
  expect(JSON.parse(memory.stdout).verdict).toBe('cannot_reproduce');
  expect(memory.stdout).toMatch(/64 MiB/);
  const disk = await run('verify', tape, baseline, fixed, '--file-backed');
  expect(disk.status, disk.stderr).toBe(0);
  expect(JSON.parse(disk.stdout).verdict).toBe('fixed');
}, 120000);
