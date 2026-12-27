import { strictEqual } from 'node:assert';
import { type ChildProcess, spawn } from 'node:child_process';

const main = `${import.meta.dirname}/test-fixtures/process/main.ts`;
const children: ChildProcess[] = [];

function run(dir: string, signal?: NodeJS.Signals) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const child = spawn(process.execPath, [main, dir]);

      children.push(child);

      let stdout = '';
      let stderr = '';
      let isSignalled = false;

      child.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();

        if (signal && !isSignalled && stdout.includes('ready')) {
          isSignalled = true;
          child.kill(signal);
        }
      });
      child.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });
      child.on('close', (code) => resolve({ code, stdout, stderr }));
    },
  );
}

describe('a service in its own process', () => {
  afterEach(() => {
    for (const child of children.splice(0)) {
      child.kill('SIGKILL');
    }
  });

  it('runs its shutdown actions and exits with code 0 on SIGTERM', async () => {
    const { code, stdout } = await run('ok', 'SIGTERM');

    strictEqual(stdout, 'ready\nclosed\n');
    strictEqual(code, 0);
  });

  it('runs its shutdown actions and exits with code 0 on SIGINT', async () => {
    const { code, stdout } = await run('ok', 'SIGINT');

    strictEqual(stdout, 'ready\nclosed\n');
    strictEqual(code, 0);
  });

  // the test must time out long before the default start-up and shutdown timeouts
  it('ends on its own after a shutdown that does not exit', async () => {
    const { code, stdout } = await run('shutdown-without-exit');

    strictEqual(stdout, 'ready\nclosed\n');
    strictEqual(code, 0);
  }, 5000);

  it('logs the failed hook, then the crash, and exits with code 1', async () => {
    const { code, stdout, stderr } = await run('fail-hook');
    const failed = stderr.indexOf("message: 'hook failed'");
    const crashed = stderr.indexOf("message: 'crash'");

    strictEqual(stdout, '');
    strictEqual(failed > -1 && crashed > failed, true, stderr);
    strictEqual(stderr.includes("message: 'cannot reach database'"), true);
    strictEqual(stderr.includes("message: 'Module loading failed'"), true);
    strictEqual(code, 1);
  });

  it('exits with code 1 on SIGTERM when a shutdown action throws', async () => {
    const { code, stderr } = await run('fail-action', 'SIGTERM');

    strictEqual(stderr.includes("message: 'close failed'"), true, stderr);
    strictEqual(code, 1);
  });
});
