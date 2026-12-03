import { AsyncLocalStorage } from 'node:async_hooks';
import { getLogger } from '../../logger.ts';

const callers = new AsyncLocalStorage<object | undefined>();

export function outsideRun<T>(fn: () => T) {
  return callers.run(undefined, fn);
}

export type LoopFn = (remove: () => void) => Promise<void> | void;

export class Loop {
  readonly id: string;
  #interval: number;
  #fn: () => Promise<void> | void;
  #runs: Map<object, Promise<void>> = new Map();
  #isRunning = false;
  #log = getLogger();
  #isStarted = false;
  #isEnded = false;
  #timer: NodeJS.Timeout | undefined;

  constructor(id: string, interval: number, fn: () => Promise<void> | void) {
    this.id = id;
    this.#interval = interval;
    this.#fn = fn;
  }

  start() {
    const { id } = this;

    this.#assertNotEnded();

    if (this.#isStarted) {
      this.#log.warn({ id, message: 'loop already started' });
      return;
    }

    this.#isStarted = true;
    this.#log.info({ id, message: 'loop started' });

    if (!this.#isRunning) {
      this.#run();
    }
  }

  #run() {
    this.#isRunning = true;

    // a failed run is deliberately left unhandled, so it crashes the process
    void this.#execute(Promise.resolve()).then(
      () => {
        this.#isRunning = false;

        if (this.#isStarted) {
          this.#timer = setTimeout(() => this.#run(), this.#interval);
        }
      },
      (error) => {
        this.#isRunning = false;
        throw error;
      },
    );
  }

  async stop() {
    this.#isStarted = false;
    clearTimeout(this.#timer);
    this.#log.info({ id: this.id, message: 'loop stopped' });

    const own = callers.getStore();
    const others = () =>
      Array.from(this.#runs)
        .filter(([run]) => run !== own)
        .map(([, finished]) => finished);

    while (others().length) {
      await Promise.all(others());
    }
  }

  end() {
    this.#isEnded = true;
    return this.stop();
  }

  async tick() {
    this.#assertNotEnded();
    await this.#execute();
  }

  async #execute(after?: Promise<void>) {
    this.#log.debug({ id: this.id, message: 'loop tick' });

    const run = {};
    let finish!: () => void;

    this.#runs.set(
      run,
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );

    try {
      if (after) {
        await after;
      }

      await callers.run(run, () => this.#fn());
    } finally {
      this.#runs.delete(run);
      finish();
    }
  }

  #assertNotEnded() {
    if (this.#isEnded) {
      throw new Error(`Loop "${this.id}" has ended`);
    }
  }
}
