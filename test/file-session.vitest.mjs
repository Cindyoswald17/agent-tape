import { it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, readdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  record,
  verify,
  FileSession,
  recordFile,
  verifyFile,
  recoverJournal,
  readTape,
  judgeCandidate,
  writeTape,
  scrubTape,
} from '@agent-tape/core';
let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agenttape-disk-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
const baseline = async (s) => {
  await s.wrapTool('read', () => 42)(null);
  throw new TypeError('broken');
};
const fixed = async (s) => {
  await s.wrapTool('read', () => {
    throw Error('live callback');
  })(null);
};

it('records to disk and verifies without returning all call payloads', async () => {
  const path = join(dir, 'a.tape.jsonl');
  const run = await recordFile(path, baseline, { chain: true, agentName: 'disk' });
  expect(run.recordedCalls).toBe(1);
  expect(run.tape.calls).toEqual([]);
  expect((await verifyFile(path, baseline, fixed)).verdict).toBe('fixed');
  expect((await readTape(path)).header.agentName).toBe('disk');
  expect((await verifyFile(path, baseline, baseline)).verdict).toBe('still_failing');
  expect((await verifyFile(path, baseline, async () => {})).verdict).toBe('diverged');
  const unknown = await verifyFile(path, baseline, async (s) => {
    await fixed(s);
    try {
      await s.wrapTool('missing', () => 0)(null);
    } catch {}
  });
  expect(unknown).toMatchObject({ verdict: 'cannot_judge', callName: 'missing' });
});
it('disk sessions reject changed inputs and snapshot source before live orchestration', async () => {
  const path = join(dir, 'a.tape.jsonl');
  await recordFile(path, baseline);
  const opened = await FileSession.replay(path);
  await writeFile(path, 'corrupt');
  try {
    const run = await opened.session.run(fixed);
    expect(run.violation).toBeNull();
    expect(run.remaining).toBe(0);
  } finally {
    await opened.dispose();
  }
  let ran = false;
  expect(
    (
      await verifyFile(
        path,
        async () => {
          ran = true;
        },
        fixed,
      )
    ).verdict,
  ).toBe('cannot_reproduce');
  expect(ran).toBe(false);
});
it('recovers complete journal records without executing effects or certifying incomplete evidence', async () => {
  const tape = await record(baseline);
  const journal = join(dir, 'run.journal'),
    output = join(dir, 'recovered.tape.jsonl');
  await writeFile(
    journal,
    [tape.header, ...tape.calls].map((x) => JSON.stringify(x) + '\n').join('') + '{"type":',
  );
  await recoverJournal(journal, output);
  const recovered = await readTape(output);
  expect(recovered.calls).toHaveLength(1);
  expect(recovered.header.incomplete).toBe(true);
  expect((await verify(recovered, baseline, fixed)).verdict).toBe('cannot_reproduce');
  expect((await verifyFile(output, baseline, fixed)).verdict).toBe('cannot_reproduce');
  await expect(recoverJournal(journal, output)).rejects.toThrow();
});
it('durable capture preserves error prototypes and refuses existing destinations before executing', async () => {
  const path = join(dir, 'a.tape.jsonl');
  const run = async (s) => {
    try {
      await s.wrapTool('fails', () => {
        throw new RangeError('range');
      })(null);
    } catch (e) {
      if (!(e instanceof RangeError)) throw Error('prototype changed');
    }
    throw new Error('baseline');
  };
  await recordFile(path, run);
  expect((await verifyFile(path, run, run)).verdict).toBe('still_failing');
  let called = false;
  await expect(
    recordFile(path, async () => {
      called = true;
    }),
  ).rejects.toThrow(/existing/);
  expect(called).toBe(false);
});
it('snapshots file-session inputs before asynchronous disk access', async () => {
  const path = join(dir, 'snapshot.tape.jsonl');
  await recordFile(path, async (s) => {
    const input = { value: 'before' };
    const p = s.wrapTool('read', (v) => v)(input);
    input.value = 'after';
    expect(await p).toEqual({ value: 'before' });
  });
  expect((await readTape(path)).calls[0].input).toEqual({ value: 'before' });
});

it('partial file verification calls only the live model and preserves strict tool matching', async () => {
  const path = join(dir, 'partial.tape.jsonl');
  let tool = 0,
    model = 0;
  const original = async (s) => {
    const value = await s.wrapLlm('model', () => {
      model++;
      return 'bad';
    })(null);
    await s.wrapTool('tool', () => {
      tool++;
      return 1;
    })(null);
    JSON.parse(value);
  };
  const candidate = async (s) => {
    const value = await s.wrapLlm('model', () => {
      model++;
      return '{}';
    })(null);
    await s.wrapTool('tool', () => {
      tool++;
      return 1;
    })(null);
    JSON.parse(value);
  };
  await recordFile(path, original);
  expect((await verifyFile(path, original, candidate, { mode: 'partial' })).verdict).toBe('fixed');
  expect(model).toBe(2);
  expect(tool).toBe(1);
  expect((await verifyFile(path, original, candidate, { mode: 'counterfactual' })).verdict).toBe(
    'cannot_judge',
  );
});

it('disk replay retains violations from overlapping calls even when caught', async () => {
  const path = join(dir, 'concurrent.tape.jsonl');
  await recordFile(path, baseline);
  const candidate = async (s) => {
    const a = s.wrapTool('read', () => 42)(null);
    const b = s
      .wrapTool(
        'other',
        () => 0,
      )(null)
      .catch(() => {});
    await a;
    await b;
  };
  expect(await verifyFile(path, baseline, candidate)).toMatchObject({
    verdict: 'cannot_judge',
    callName: 'other',
  });
});
it('rejects corrupt complete journal records and cannot certify even a complete recovered journal', async () => {
  const tape = await record(baseline);
  const journal = join(dir, 'complete.journal');
  await writeFile(
    journal,
    [tape.header, ...tape.calls, tape.result].map((x) => JSON.stringify(x) + '\n').join(''),
  );
  const output = join(dir, 'recovered.tape.jsonl');
  await recoverJournal(journal, output);
  const recovered = await readTape(output);
  expect((await verifyFile(output, baseline, fixed)).verdict).toBe('cannot_reproduce');
  expect(
    judgeCandidate(recovered, {
      mode: 'full',
      tape: recovered,
      violation: null,
      consumed: 1,
      remaining: 0,
    }).verdict,
  ).toBe('cannot_judge');
  await writeFile(journal, JSON.stringify(tape.header) + '\n{bad}\n');
  await expect(recoverJournal(journal, join(dir, 'bad.tape.jsonl'))).rejects.toThrow();
});
it('rejects a corrupt trailer before any orchestration and preserves storage-limit violations', async () => {
  const path = join(dir, 'bad.tape.jsonl');
  await recordFile(path, baseline);
  await writeFile(path, (await readFile(path, 'utf8')) + '{}\n');
  let calls = 0;
  expect(
    (
      await verifyFile(
        path,
        () => {
          calls++;
        },
        fixed,
      )
    ).verdict,
  ).toBe('cannot_reproduce');
  expect(calls).toBe(0);
  await expect(
    recordFile(
      join(dir, 'small.tape.jsonl'),
      async (s) => {
        try {
          await s.wrapTool('large', () => 'x'.repeat(1000))(null);
        } catch {}
      },
      { maxBytes: 500 },
    ),
  ).rejects.toThrow();
});

it('leftover journal retries name the preserved journal and executable recovery command before effects', async () => {
  const path = join(dir, 'retry.tape.jsonl');
  const tape = await record(baseline);
  const journal = JSON.stringify(tape.header) + '\n';
  await writeFile(path + '.journal', journal);
  let ran = false;
  await expect(
    recordFile(path, async () => {
      ran = true;
    }),
  ).rejects.toThrow('agenttape recover');
  await expect(recordFile(path, baseline)).rejects.toThrow(path + '.journal');
  expect(ran).toBe(false);
  expect(await readFile(path + '.journal', 'utf8')).toBe(journal);
  const recovered = join(dir, 'inspection.tape.jsonl');
  await recoverJournal(path + '.journal', recovered);
  expect((await readTape(recovered)).header.incomplete).toBe(true);
  expect((await verifyFile(recovered, baseline, fixed)).verdict).toBe('cannot_reproduce');
});
it('file sessions make calls before run sticky and reject calls after run', async () => {
  const path = join(dir, 'lifecycle.tape.jsonl');
  await recordFile(path, baseline);
  const opened = await FileSession.replay(path);
  try {
    const call = opened.session.wrapTool('read', () => 42);
    await expect(call(null)).rejects.toThrow(/outside session.run/);
    const run = await opened.session.run(fixed);
    expect(run.violation.callName).toBe('read');
    await expect(call(null)).rejects.toThrow(/outside session.run/);
  } finally {
    await opened.dispose();
  }
});
it('unawaited file calls cannot certify a fix even if eventual errors are caught', async () => {
  const path = join(dir, 'unawaited.tape.jsonl');
  await recordFile(path, baseline);
  let pending;
  expect(
    await verifyFile(path, baseline, (s) => {
      pending = s
        .wrapTool(
          'read',
          () => 42,
        )(null)
        .catch(() => {});
    }),
  ).toMatchObject({ verdict: 'cannot_judge', callName: 'read' });
  await pending;
});
it('file verification expands and validates sidecars before orchestration', async () => {
  const path = join(dir, 'sidecar.tape.jsonl');
  await writeTape(path, await record(baseline), { deduplicate: true, blobThreshold: 1 });
  expect((await verifyFile(path, baseline, fixed)).verdict).toBe('fixed');
  const [blob] = await readdir(path + '.blobs');
  await writeFile(join(path + '.blobs', blob), 'bad');
  let ran = false;
  expect(
    (
      await verifyFile(
        path,
        () => {
          ran = true;
        },
        fixed,
      )
    ).verdict,
  ).toBe('cannot_reproduce');
  expect(ran).toBe(false);
});
it('reuses one prepared snapshot and still drains/rechecks the seal after orchestration', async () => {
  const path = join(dir, 'snapshot.tape.jsonl');
  await recordFile(path, baseline);
  const checkedBaseline = async (s) => {
    expect((await readdir(dir)).filter((n) => n.startsWith('agenttape-evidence-'))).toHaveLength(1);
    await baseline(s);
  };
  expect(
    (await verifyFile(path, checkedBaseline, fixed, { temporaryDirectory: dir })).verdict,
  ).toBe('fixed');
  // A large appended trailer is outside any buffered read and must be rejected while draining.
  const { appendFile } = await import('node:fs/promises');
  const append = async (s) => {
    await fixed(s);
    const [directory] = (await readdir(dir)).filter((n) => n.startsWith('agenttape-evidence-'));
    await appendFile(join(dir, directory, 'snapshot.tape.jsonl'), 'x'.repeat(100000));
  };
  expect(
    (await verifyFile(path, checkedBaseline, append, { temporaryDirectory: dir })).verdict,
  ).toBe('cannot_judge');
  expect((await readdir(dir)).filter((n) => n.startsWith('agenttape-evidence-'))).toHaveLength(0);
});
it('refuses scrubbed evidence before invoking either orchestration', async () => {
  const path = join(dir, 'scrubbed.tape.jsonl');
  await writeTape(path, scrubTape(await record(baseline)));
  let calls = 0;
  expect(
    (
      await verifyFile(
        path,
        () => {
          calls++;
        },
        () => {
          calls++;
        },
      )
    ).verdict,
  ).toBe('cannot_reproduce');
  expect(calls).toBe(0);
});
it('refuses a tape symlink on every platform where the test can create one', async (context) => {
  const path = join(dir, 'real.tape.jsonl'),
    link = join(dir, 'link.tape.jsonl');
  await recordFile(path, baseline);
  try {
    await symlink(path, link, 'file');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      context.skip();
      return;
    }
    throw error;
  }
  await expect(readTape(link)).rejects.toThrow(/symlink|ELOOP/);
  expect((await verifyFile(link, baseline, fixed)).verdict).toBe('cannot_reproduce');
});
