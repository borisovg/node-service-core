import { getLogger } from '../../logger.ts';
import { ServiceModule } from '../../service-module.ts';
import { getStep } from '../../step.ts';
import { Loop, type LoopFn, outsideRun } from './loop.ts';

const earlyPhases = ['onBind', 'afterBind', 'onLoad'];

export class LoopsModule {
  private log = getLogger();
  private store: Map<string, Loop> = new Map();

  add(id: string, interval: number, fn: LoopFn) {
    const { phase } = getStep();

    if (earlyPhases.includes(phase)) {
      throw new Error(
        `Loop "${id}" cannot be added in ${phase} - add loops from onRun onwards`,
      );
    }

    if (this.store.has(id)) {
      throw new Error(`Duplicate loop ID: ${id}`);
    }

    const loop: Loop = new Loop(id, interval, () =>
      fn(() => {
        if (this.store.get(id) === loop) {
          void this.remove(id);
        }
      }),
    );

    this.store.set(id, loop);
    loop.start();
    return loop;
  }

  get(id: string) {
    return this.store.get(id);
  }

  async remove(id: string) {
    const loop = this.store.get(id);

    if (loop) {
      this.store.delete(id);
      await loop.end();
    } else {
      this.log.warn({ id, message: 'loop not found when removing' });
    }
  }

  async stopAll() {
    await Promise.all(Array.from(this.store.values()).map((l) => l.stop()));
  }

  async removeAll() {
    await Promise.all(
      Array.from(this.store.keys()).map((id) => this.remove(id)),
    );
  }
}

let loops: LoopsModule | undefined;

export async function stopLoops() {
  await outsideRun(() => loops?.removeAll());
}

export default new ServiceModule({
  onBind(sr) {
    loops = new LoopsModule();
    sr.core.loops = loops;
  },
});
