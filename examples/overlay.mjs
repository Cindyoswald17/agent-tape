import { FileOverlay, record, verify } from '@agent-tape/core';

function files(session) {
  const overlay = new FileOverlay({ 'count.txt': '42\n' });
  return overlay.bind(session);
}

async function readCount(fs, trim) {
  const [path] = await fs.list();
  const text = (await fs.read(path)).toString('utf8');
  const value = trim ? text.trim() : text;
  if (!/^\d+$/.test(value)) throw new Error('Expected a whole number');
  return Number(value);
}

const baseline = (session) => readCount(files(session), false);
const trimmed = (session) => readCount(files(session), true);

async function extraObservation(session) {
  const fs = files(session);
  const count = await readCount(fs, true);
  try {
    await fs.snapshot();
  } catch {
    // Ignoring an optional diagnostic cannot make an unrecorded call valid.
  }
  return count;
}

const tape = await record(baseline);
const unchanged = await verify(tape, baseline, baseline);
const fixed = await verify(tape, baseline, trimmed);
const extra = await verify(tape, baseline, extraObservation);

console.log(
  JSON.stringify({
    calls: tape.calls.map((call) => call.name),
    baseline: unchanged.verdict,
    trimmed: fixed.verdict,
    extra: { verdict: extra.verdict, callName: extra.callName },
  }),
);
