import { add } from '../modules/shutdown.ts';
import { ServiceModule } from '../service-module.ts';

export const calls: string[] = [];

export function makeModule() {
  return new ServiceModule({
    onBind(_sr, name) {
      calls.push(`bind:${name}`);
    },
    onLoad(_sr, name) {
      calls.push(`load:${name}`);
      add(name, () => {
        calls.push(`close:${name}`);
      });
    },
    onRun(_sr, name) {
      calls.push(`run:${name}`);
      add(name, () => {
        calls.push(`stop:${name}`);
      });
    },
  });
}
