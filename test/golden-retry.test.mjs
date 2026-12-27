import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Session, parseTape, sealTape, tagFailure, verify } from '@agent-tape/core';

async function golden(name) {
  const bytes = await readFile(new URL(`./fixtures/${name}.tape.jsonl`, import.meta.url), 'utf8');
  const tape = parseTape(bytes);
  assert.equal(tape.header.version, 1);
  assert.equal(sealTape(tape), bytes);
  return tape;
}

test('caught tool failure and successful retry preserve v1 bytes and exact boundaries', async () => {
  const tape = await golden('caught-retry');
  assert.deepEqual(
    tape.calls.map(({ seq, kind, name, input, outcome }) => [seq, kind, name, input, outcome.ok]),
    [
      [0, 'tool', 'fixture.retry', { attempt: 1 }, false],
      [1, 'tool', 'fixture.retry', { attempt: 2 }, true],
    ],
  );
  const error = tape.calls[0].outcome.error;
  assert.equal(error.properties.code, 'EAGAIN');
  assert.equal(error.failure.span, 'fixture.retry');
  assert.deepEqual(tape.calls[1].outcome.value, { value: 42 });
  assert.deepEqual(tape.result.failure, {
    errorClass: 'TypeError',
    span: 'parser.retry',
    routeSuffix: '/answer',
    assertionId: 'string-answer',
    signature: '3467a4459890958b8612bfc38b6dc16d48d25ca890a321362d22bd544c41327d',
  });
  let live = 0;
  const retry = async (s, attempt = 2) => {
    const read = s.wrapTool('fixture.retry', () => {
      live++;
      throw new Error('live must not run');
    });
    try {
      await read({ attempt: 1 });
      assert.fail('expected recorded tool error');
    } catch (error) {
      assert.equal(error.code, 'EAGAIN');
      assert.equal(error.message, 'temporary');
    }
    return read({ attempt });
  };
  const baseline = async (s) => {
    assert.deepEqual(await retry(s), { value: 42 });
    throw tagFailure(new TypeError('different diagnostic'), 'parser.retry', {
      routeSuffix: '/answer',
      assertionId: 'string-answer',
    });
  };
  const replay = await new Session({ mode: 'full', tape }).run(baseline);
  assert.equal(replay.violation, null);
  assert.equal(replay.consumed, 2);
  assert.equal(replay.remaining, 0);
  assert.deepEqual(replay.tape.result.failure, tape.result.failure);
  assert.equal((await verify(tape, baseline, baseline)).verdict, 'still_failing');
  assert.equal((await verify(tape, baseline, (s) => retry(s))).verdict, 'fixed');

  // Catching the mismatched retry must not turn a boundary violation into a fix.
  const changed = await verify(tape, baseline, async (s) => {
    try {
      await retry(s, 3);
    } catch {}
  });
  assert.equal(changed.verdict, 'cannot_judge');
  assert.equal(changed.callName, 'fixture.retry');
  assert.match(changed.message, /fixture\.retry/);
  assert.equal(live, 0);
});

test('uncaught tagged tool failure preserves v1 bytes and failure identity', async () => {
  const tape = await golden('uncaught-tagged-failure');
  assert.equal(tape.calls.length, 1);
  const [call] = tape.calls;
  assert.deepEqual(
    [call.seq, call.kind, call.name, call.input, call.outcome.ok],
    [0, 'tool', 'fixture.fail', { value: 42 }, false],
  );
  assert.deepEqual(tape.result.failure, {
    errorClass: 'RangeError',
    span: 'validator.range',
    routeSuffix: '/fixture',
    assertionId: 'valid-range',
    signature: '187b25c4528af14cc82b4780ebc9dcd8568e4e3e7c14fa06910e8690ea0db5e7',
  });
  assert.deepEqual(call.outcome.error.failure, tape.result.failure);
  let live = 0;
  const baseline = (s) =>
    s.wrapTool('fixture.fail', () => {
      live++;
      throw new Error('live must not run');
    })({ value: 42 });
  const replay = await new Session({ mode: 'full', tape }).run(baseline);
  assert.equal(replay.violation, null);
  assert.equal(replay.consumed, 1);
  assert.equal(replay.remaining, 0);
  assert.deepEqual(replay.tape.result.failure, tape.result.failure);
  assert.equal((await verify(tape, baseline, baseline)).verdict, 'still_failing');
  assert.equal(live, 0);
});
