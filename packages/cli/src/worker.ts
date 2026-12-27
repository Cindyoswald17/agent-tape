import { pathToFileURL } from 'node:url';
import { Session, record, recordFile, FileSession, type Run } from '@agent-tape/core';
import type { Request } from './runner.js';

process.once('message', async (request: Request) => {
  try {
    const module = await import(pathToFileURL(request.module).href);
    if (typeof module.run !== 'function')
      throw new Error(`${request.module} must export run(session)`);
    let run: Run;
    if (request.filePath) {
      if (request.mode === 'live') {
        run = await recordFile(request.filePath, module.run, {
          ...request.fileOptions,
          ...(request.agentName ? { agentName: request.agentName } : {}),
        });
      } else {
        if (request.mode !== 'full' && request.mode !== 'partial')
          throw new Error('Unsupported file replay mode');
        const opened = await FileSession.replay(request.filePath, {
          ...request.fileOptions,
          mode: request.mode,
          profile: request.profile,
        });
        try {
          run = await opened.session.run(module.run);
        } finally {
          await opened.dispose();
        }
      }
    } else if (request.mode === 'live') {
      const tape = await record(module.run, undefined, request.agentName);
      process.send!({ ok: true, tape }, () => process.exit(0));
      return;
    } else {
      const session = new Session({
        mode: request.mode,
        profile: request.profile,
        ...(request.tape ? { tape: request.tape } : {}),
        ...(request.overrides ? { overrides: request.overrides } : {}),
      });
      run = await session.run(module.run);
    }
    process.send!(
      {
        ok: true,
        run: {
          ...run,
          violation: run.violation
            ? {
                name: run.violation.name,
                message: run.violation.message,
                callName: run.violation.callName,
                ...(run.violation.diagnostic ? { diagnostic: run.violation.diagnostic } : {}),
              }
            : null,
        },
      },
      () => process.exit(0),
    );
  } catch (error) {
    process.send!(
      { ok: false, error: error instanceof Error ? error.message : String(error) },
      () => process.exit(0),
    );
  }
});
