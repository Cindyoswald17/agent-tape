import { it, expect } from 'vitest';
import {
  record,
  verify,
  Session,
  parallelCalls,
  streamLlm,
  streamBytes,
  FileOverlay,
} from '@agent-tape/core';
it('parallel groups execute concurrently but freeze deterministic ordered outcomes', async () => {
  let active = 0,
    peak = 0,
    calls = 0;
  const run = async (s) => {
    const outcomes = await parallelCalls(
      s,
      'tool',
      'group',
      [2, 1, 0].map((i) => ({
        name: 'task' + i,
        input: i,
        run: async () => {
          calls++;
          peak = Math.max(peak, ++active);
          await new Promise((r) => setTimeout(r, 5 * i));
          active--;
          return i;
        },
      })),
      3,
    );
    expect(outcomes.map((o) => o.value)).toEqual([2, 1, 0]);
    throw Error('baseline');
  };
  const tape = await record(run);
  expect(peak).toBe(3);
  expect(calls).toBe(3);
  expect((await verify(tape, run, run)).verdict).toBe('still_failing');
  expect(calls).toBe(3);
});
it('streams each pulled chunk, EOF and cancellation without opening the live source in replay', async () => {
  let live = 0,
    closed = 0;
  const source = async function* () {
    live++;
    try {
      yield { text: 'a' };
      yield { text: 'b' };
    } finally {
      closed++;
    }
  };
  const run = async (s) => {
    const chunks = [];
    for await (const c of streamLlm(s, 'model', { prompt: 'hi' }, source, { clock: () => 1 })) {
      chunks.push(c);
    }
    expect(chunks).toHaveLength(2);
    throw Error('baseline');
  };
  const tape = await record(run);
  expect(tape.calls.map((c) => c.name)).toEqual(['model.next', 'model.next', 'model.next']);
  expect((await verify(tape, run, run)).verdict).toBe('still_failing');
  expect(live).toBe(1);
  expect(closed).toBe(1);
  const cancel = async (s) => {
    for await (const c of streamLlm(s, 'model', { prompt: 'hi' }, source, { clock: () => 1 })) {
      void c;
      break;
    }
    throw Error('baseline');
  };
  const cancelled = await record(cancel);
  expect(cancelled.calls.at(-1).name).toBe('model.return');
  expect((await verify(cancelled, cancel, cancel)).verdict).toBe('still_failing');
  expect((await verify(tape, run, cancel)).verdict).toBe('cannot_judge');
});
it('virtual writes are applied after matching, stay isolated, and reject traversal', async () => {
  const run = async (s) => {
    const overlay = new FileOverlay({ file: 'old' }),
      fs = overlay.bind(s);
    await fs.write('file', 'new');
    expect((await fs.read('file')).toString()).toBe('new');
    throw Error('baseline');
  };
  const tape = await record(run);
  expect((await verify(tape, run, run)).verdict).toBe('still_failing');
  expect(() => new FileOverlay({ '../bad': 'x' })).toThrow(/traversal/);
  let overlay;
  const changed = async (s) => {
    overlay = new FileOverlay({ file: 'old' });
    try {
      await overlay.bind(s).write('file', 'changed');
    } catch {}
  };
  expect((await verify(tape, run, changed)).verdict).toBe('cannot_judge');
  expect(Object.getOwnPropertyNames(overlay)).toEqual([]);
  for (const method of ['read', 'write', 'remove', 'list', 'snapshot'])
    expect(overlay[method]).toBeUndefined();
});
it('byte streams preserve arbitrary chunk boundaries, errors and cancellation with no transport access in replay', async () => {
  let opened = 0,
    closed = 0;
  const source = async function* () {
    opened++;
    try {
      yield Uint8Array.of(0, 255, 195);
      yield Uint8Array.of(169, 10);
      throw Object.assign(new Error('disconnect'), { code: 'ECONNRESET' });
    } finally {
      closed++;
    }
  };
  const baseline = async (s) => {
    const chunks = [];
    try {
      for await (const chunk of streamBytes(
        s,
        'tool',
        'http.body',
        { url: 'https://example.invalid', method: 'GET' },
        source,
        { clock: () => 0 },
      ))
        chunks.push([...chunk]);
    } catch (e) {
      expect(e.code).toBe('ECONNRESET');
    }
    expect(chunks).toEqual([
      [0, 255, 195],
      [169, 10],
    ]);
    throw Error('baseline');
  };
  const tape = await record(baseline);
  expect((await verify(tape, baseline, baseline)).verdict).toBe('still_failing');
  expect(opened).toBe(1);
  expect(closed).toBe(1);
  const cancel = async (s) => {
    for await (const chunk of streamBytes(
      s,
      'tool',
      'http.body',
      { url: 'https://example.invalid', method: 'GET' },
      source,
      { clock: () => 0 },
    )) {
      void chunk;
      break;
    }
  };
  expect((await verify(tape, baseline, cancel)).verdict).toBe('cannot_judge');
  expect(opened).toBe(1);
});
it('parallel groups enforce the concurrency limit, preserve failures, and reject changed task inputs', async () => {
  let active = 0,
    peak = 0,
    calls = 0;
  const tasks = Array.from({ length: 5 }, (_, i) => ({
    name: 'task',
    input: i,
    run: async (value) => {
      calls++;
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      if (value === 2) throw Object.assign(new Error('failed'), { code: 'TASK' });
      return value;
    },
  }));
  const baseline = async (s) => {
    const result = await parallelCalls(s, 'tool', 'group', tasks, 2);
    expect(result[2].ok).toBe(false);
    expect(result[2].error.properties.code).toBe('TASK');
    throw Error('baseline');
  };
  const tape = await record(baseline);
  expect(peak).toBe(2);
  expect((await verify(tape, baseline, baseline)).verdict).toBe('still_failing');
  expect(calls).toBe(5);
  const changed = await verify(tape, baseline, async (s) => {
    try {
      await parallelCalls(
        s,
        'tool',
        'group',
        tasks.map((t) => ({ ...t, input: 99 })),
        2,
      );
    } catch {}
  });
  expect(changed).toMatchObject({ verdict: 'cannot_judge', callName: 'group' });
  expect(calls).toBe(5);
});
it('stream limits close live iterators and replay reproduces the failure', async () => {
  let closed = 0;
  const source = async function* () {
    try {
      yield 'a';
      yield 'b';
    } finally {
      closed++;
    }
  };
  const baseline = async (s) => {
    for await (const chunk of streamLlm(s, 'model', null, source, { maxChunks: 1, clock: () => 0 }))
      void chunk;
  };
  const tape = await record(baseline);
  expect(tape.result.failure).not.toBeNull();
  expect((await verify(tape, baseline, baseline)).verdict).toBe('still_failing');
  expect(closed).toBe(1);
});
it('bound overlay observations return copies and reject directory or traversal names', async () => {
  const bytes = Buffer.from('original');
  const overlay = new FileOverlay({ file: bytes });
  bytes.fill(0);
  const tape = await record(async (s) => {
    const fs = overlay.bind(s);
    const read = await fs.read('file');
    read.fill(0);
    expect((await fs.read('file')).toString()).toBe('original');
    const snapshot = await fs.snapshot();
    snapshot.file = null;
    expect((await fs.snapshot()).file).not.toBeNull();
    expect(await fs.list()).toEqual(['file']);
  });
  expect(tape.calls.map((c) => c.name)).toEqual([
    'overlay.read',
    'overlay.read',
    'overlay.snapshot',
    'overlay.snapshot',
    'overlay.list',
  ]);
  for (const name of ['.', './', 'dir/', '../x', '/absolute', 'a\\b'])
    expect(() => new FileOverlay({ [name]: 'x' })).toThrow();
});
it.each(['list', 'snapshot'])(
  'extra overlay %s observations cannot turn a failure into fixed',
  async (method) => {
    const baseline = async (s) => {
      await new FileOverlay({ file: 'old' }).bind(s).read('file');
      throw Error('broken');
    };
    const tape = await record(baseline);
    const candidate = async (s) => {
      const fs = new FileOverlay({ file: 'changed' }).bind(s);
      await fs.read('file');
      try {
        if (await fs[method]()) return;
      } catch {}
    };
    expect(await verify(tape, baseline, candidate)).toMatchObject({
      verdict: 'cannot_judge',
      callName: 'overlay.' + method,
    });
  },
);
it.each(['list', 'snapshot'])(
  'recorded overlay %s observations remain frozen despite changed initial files',
  async (method) => {
    const baseline = async (s) => {
      const result = await new FileOverlay({ file: 'old' }).bind(s)[method]();
      if (Object.keys(result).length) throw Error('broken');
    };
    const candidate = async (s) => {
      const result = await new FileOverlay().bind(s)[method]();
      if (Object.keys(result).length) throw Error('broken');
    };
    expect((await verify(await record(baseline), baseline, candidate)).verdict).toBe(
      'still_failing',
    );
  },
);
it('byte streams reject non-Uint8Array chunks rather than silently converting them', async () => {
  const baseline = async (s) => {
    for await (const chunk of streamBytes(
      s,
      'tool',
      'bytes',
      null,
      async function* () {
        yield 'not bytes';
      },
      { clock: () => 0 },
    ))
      void chunk;
  };
  const tape = await record(baseline);
  expect(tape.calls[0].outcome.error.message).toMatch(/Uint8Array/);
  expect(tape.result.failure.errorClass).toBe('TypeError');
  expect((await verify(tape, baseline, baseline)).verdict).toBe('still_failing');
});
it('source mutation cannot change the recorded stream request between pulls', async () => {
  let live = 0;
  const source = async function* (request) {
    live++;
    request.options.value = 'mutated';
    yield 'a';
    yield 'b';
  };
  const baseline = async (s) => {
    for await (const chunk of streamLlm(s, 'model', { options: { value: 'original' } }, source, {
      clock: () => 0,
    }))
      void chunk;
    throw Error('baseline');
  };
  const tape = await record(baseline);
  for (const call of tape.calls) expect(call.input.request.options.value).toBe('original');
  expect((await verify(tape, baseline, baseline)).verdict).toBe('still_failing');
  expect(live).toBe(1);
});
