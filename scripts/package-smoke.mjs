import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { npm } from './npm-command.mjs';
import { packResults } from './pack-result.mjs';
const directory = await mkdtemp(join(tmpdir(), 'agenttape-consumer-'));
try {
  const packages = packResults(
    npm([
      'pack',
      '--workspace',
      '@agent-tape/core',
      '--workspace',
      '@agent-tape/cli',
      '--pack-destination',
      directory,
      '--json',
    ]),
  );
  for (const entry of packages) {
    for (const required of ['README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts'])
      if (!entry.files.some((file) => file.path === required))
        throw new Error(`${entry.name} is missing ${required}`);
    if (
      entry.files.some((file) => file.path.endsWith('.tape.jsonl') || file.path.startsWith('work/'))
    )
      throw new Error('Private artifact in package');
  }
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  npm(
    [
      'install',
      '--ignore-scripts',
      '--offline',
      '--no-audit',
      '--no-fund',
      ...packages.map((entry) => join(directory, entry.filename)),
    ],
    { cwd: directory },
  );
  const source = `import { record, verify, recordFile, verifyFile, parallelCalls, streamLlm, streamBytes, FileOverlay, FileSession, recoverJournal, prepareTape } from '@agent-tape/core';
for (const api of [FileSession, recoverJournal, prepareTape, streamLlm]) if (typeof api !== 'function') throw Error('Missing 0.3 export');
const baseline = async s => { await s.wrapTool('read', () => 'frozen')(null); throw new Error('broken'); };
const candidate = async s => { await s.wrapTool('read', () => { throw new Error('live callback executed'); })(null); };
const result = await verify(await record(baseline), baseline, candidate);
if (result.verdict !== 'fixed') throw new Error(JSON.stringify(result));
await recordFile('disk.tape.jsonl', baseline);
if ((await verifyFile('disk.tape.jsonl', baseline, candidate)).verdict !== 'fixed') throw Error('disk verification');
const ports = async s => {
  const fs = new FileOverlay({ file: 'old' }).bind(s);
  await fs.write('file', 'new');
  if ((await fs.list())[0] !== 'file' || !(await fs.snapshot()).file) throw Error('overlay observation');
  const grouped = await parallelCalls(s, 'tool', 'group', [{name:'task', input:null, run:()=>42}]);
  if (grouped[0].value !== 42) throw Error('parallel result');
  for await (const chunk of streamBytes(s,'tool','bytes',null,async function*(){yield Uint8Array.of(0,255);},{clock:()=>0})) {
    if (chunk[1] !== 255) throw Error('stream bytes');
  }
  throw Error('baseline');
};
if ((await verify(await record(ports), ports, ports)).verdict !== 'still_failing') throw Error('ports replay');`;
  await writeFile(join(directory, 'consumer.mjs'), source);
  function node(args, expected = 0) {
    const result = spawnSync(process.execPath, args, {
      cwd: directory,
      encoding: 'utf8',
      timeout: 30_000,
    });
    if (result.error) throw result.error;
    if (result.status !== expected) throw new Error(result.stderr + result.stdout);
    return result.stdout;
  }
  node(['consumer.mjs']);
  const cli = join(directory, 'node_modules/@agent-tape/cli/bin/agenttape.js');
  const manifest = JSON.parse(await readFile('packages/cli/package.json', 'utf8'));
  if (
    npm(['exec', '--offline', '--', 'agenttape', '--version'], { cwd: directory }).trim() !==
    manifest.version
  )
    throw new Error('Installed agenttape binary does not resolve through npm exec');
  if (node([cli, '--version']).trim() !== manifest.version)
    throw new Error('Installed CLI version mismatch');
  const input = await readFile('examples/agent.mjs', 'utf8');
  await writeFile(join(directory, 'baseline.mjs'), input);
  await writeFile(join(directory, 'candidate.mjs'), await readFile('examples/fixed.mjs', 'utf8'));
  node([cli, 'record', 'baseline.mjs', 'failure.tape.jsonl'], 1);
  const verdict = JSON.parse(
    node([cli, 'verify', 'failure.tape.jsonl', 'baseline.mjs', 'candidate.mjs']),
  );
  if (verdict.verdict !== 'fixed') throw new Error('Installed CLI could not verify');
  node([cli, 'record', 'baseline.mjs', 'cli-disk.tape.jsonl', '--file-backed'], 1);
  if (
    JSON.parse(
      node([
        cli,
        'verify',
        'cli-disk.tape.jsonl',
        'baseline.mjs',
        'candidate.mjs',
        '--file-backed',
      ]),
    ).verdict !== 'fixed'
  )
    throw Error('Installed file CLI failed');
  const types = `import { recordFile, verifyFile, FileSession, recoverJournal, prepareTape, parallelCalls, streamLlm, streamBytes, FileOverlay, type FileOrchestration, record, verify, type Session } from '@agent-tape/core';
const run = async (session: Session) => { await session.wrapTool('test', (input: { value: string }) => input.value)({ value: 'ok' }); };
await verify(await record(run), run, run);
const disk: FileOrchestration = async s => {
 const fs = new FileOverlay().bind(s);
 await fs.list(); await fs.snapshot();
 await parallelCalls(s,'tool','group',[{name:'one',input:1,run:n=>n}]);
 for await (const chunk of streamLlm(s,'model',null,async function*(){yield 'a';})) chunk.toUpperCase();
 for await (const chunk of streamBytes(s,'tool','bytes',null,async function*(){yield Uint8Array.of(1);})) chunk.byteLength;
};
await recordFile('typed.tape.jsonl',disk); await verifyFile('typed.tape.jsonl',disk,disk);
const opened = await FileSession.replay('typed.tape.jsonl'); await opened.dispose();
const prepared = await prepareTape('typed.tape.jsonl'); await prepared.dispose();
await recoverJournal('typed.journal','inspection.tape.jsonl');`;
  await writeFile(join(directory, 'consumer.mts'), types);
  node([
    resolve('node_modules/typescript/bin/tsc'),
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    '--module',
    'NodeNext',
    '--moduleResolution',
    'NodeNext',
    '--target',
    'ES2022',
    'consumer.mts',
  ]);
  console.log(
    'Packed SDK, TypeScript declarations and isolated CLI verified in a clean, offline consumer project.',
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
