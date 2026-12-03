import { describeError, getLogger } from '../logger.ts';
import { ServiceModule } from '../service-module.ts';
import { getStep, resetStep } from '../step.ts';
import { getConfig } from './config.ts';
import { stopLoops } from './loops/index.ts';

type ShutdownActionFn = () => Promise<void> | void;

type Action = {
  id: string;
  phase: string;
  step: number;
  fn: ShutdownActionFn;
};

const actions: Map<string, Action> = new Map();
const active: Set<string> = new Set();
const log = getLogger();

let runs = 0;
let isIncomplete = false;

export function getRunCount() {
  return runs;
}

const starting: Set<Promise<unknown>> = new Set();

export function track(step: Promise<unknown>) {
  starting.add(step);
  void step.then(() => starting.delete(step));
}

export async function interrupt(): Promise<void> {
  await running;

  if (exitCode !== undefined) {
    return new Promise(() => {});
  }

  throw new Error('Start-up was interrupted by shutdown');
}

export function add(id: string, fn: ShutdownActionFn) {
  const { index, phase } = getStep();
  const key = `${phase} ${id}`;

  if (actions.has(key)) {
    throw new Error(`Duplicate shutdown action ID: ${id} (${phase})`);
  }

  actions.set(key, { id, phase, step: index, fn });
  log.trace({ id, phase, message: 'added shutdown action' });
}

let running: Promise<void> | undefined;

export function run() {
  running ??= runStages().finally(() => {
    running = undefined;
  });

  return running;
}

let exitCode: number | undefined;

export function exit(code = 0) {
  const isFirst = exitCode === undefined;

  if (!exitCode) {
    exitCode = code;
  }

  if (isFirst) {
    void run().finally(() => {
      setTimeout(() => {
        const pending = exitCode || (isIncomplete ? 1 : 0);
        exitCode = undefined;
        process.exit(pending);
      }, getConfig().core.shutdown.shutdownDelay);
    });
  }
}

export function isRunning() {
  return running !== undefined;
}

export function isExiting() {
  return exitCode !== undefined;
}

export function shutdown(exitProcess?: boolean) {
  if (exitProcess === true) {
    exit();
  }

  return run();
}

async function runStages() {
  const state = { isAbandoned: false };
  let timer: NodeJS.Timeout | undefined;

  runs++;
  isIncomplete = false;

  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(
      () => resolve(true),
      getConfig().core.shutdown.shutdownTimeout,
    );
  });

  if (await Promise.race([runActions(state), deadline])) {
    state.isAbandoned = true;
    isIncomplete = true;
    log.error({
      ids: [
        ...active,
        ...Array.from(actions.values(), ({ id, phase }) => `${id} (${phase})`),
      ],
      message: 'shutdown timed out',
    });
    actions.clear();
  }

  clearTimeout(timer);
  starting.clear();
  resetStep();

  log.info({ message: 'shutdown complete' });
}

async function runActions(state: { isAbandoned: boolean }) {
  if (starting.size) {
    await runAction('core::start-up', 'shutdown', async () => {
      await Promise.all(starting);
    });
  }

  await runAction('core::loops', 'shutdown', stopLoops);

  while (actions.size && !state.isAbandoned) {
    const last = Math.max(...Array.from(actions.values(), (a) => a.step));

    await Promise.all(
      Array.from(actions)
        .filter(([, action]) => action.step === last)
        .map(([key, { id, phase, fn }]) => {
          actions.delete(key);
          return runAction(id, phase, fn);
        }),
    );

    if (!actions.size && !state.isAbandoned) {
      await runAction('core::loops', 'shutdown', stopLoops);
    }
  }

  return false;
}

async function runAction(id: string, phase: string, fn: ShutdownActionFn) {
  const label = `${id} (${phase})`;

  return new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      isIncomplete = true;
      log.error({ id, phase, message: 'timeout running shutdown action' });
      resolve();
    }, getConfig().core.shutdown.shutdownActionTimeout);

    active.add(label);
    log.trace({ id, phase, message: 'running shutdown action' });

    new Promise<void>((done) => {
      done(fn());
    })
      .catch((error) => {
        isIncomplete = true;
        log.error({
          error: describeError(error),
          id,
          phase,
          message: 'error running shutdown action',
        });
      })
      .finally(() => {
        active.delete(label);
        clearTimeout(timeout);
        resolve();
      });
  });
}

export default new ServiceModule({
  onBind(sr) {
    sr.core.shutdown = { add, exit, run };
  },
});
