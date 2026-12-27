import { it, expect } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordFile, verifyFile, parallelCalls, streamBytes, FileOverlay } from '@agent-tape/core';
it('file replay composes with parallel tasks, byte streams and overlay ports without live I/O', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agenttape-combined-'));
  let live = 0;
  const run = async (s) => {
    const fs = new FileOverlay({ file: 'before' }).bind(s);
    await fs.write('file', 'after');
    expect((await fs.read('file')).toString()).toBe('after');
    const result = await parallelCalls(s, 'tool', 'tasks', [
      {
        name: 'task',
        input: null,
        run: () => {
          live++;
          return 42;
        },
      },
    ]);
    expect(result[0]).toEqual({ ok: true, value: 42 });
    const bytes = [];
    for await (const chunk of streamBytes(
      s,
      'tool',
      'body',
      null,
      async function* () {
        live++;
        yield Uint8Array.of(0, 255);
      },
      { clock: () => 0 },
    ))
      bytes.push(...chunk);
    expect(bytes).toEqual([0, 255]);
  };
  const baseline = async (s) => {
    await run(s);
    throw Error('baseline');
  };
  try {
    const path = join(dir, 'failure.tape.jsonl');
    await recordFile(path, baseline);
    expect(live).toBe(2);
    expect((await verifyFile(path, baseline, run)).verdict).toBe('fixed');
    const unknown = await verifyFile(path, baseline, async (s) => {
      await run(s);
      try {
        for await (const c of streamBytes(s, 'tool', 'extra', null, async function* () {
          live++;
          yield Uint8Array.of(1);
        }))
          void c;
      } catch {}
    });
    expect(unknown).toMatchObject({ verdict: 'cannot_judge', callName: 'extra.next' });
    expect(live).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
