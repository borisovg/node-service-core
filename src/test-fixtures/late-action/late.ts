import { add } from '../../modules/shutdown.ts';
import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  async onLoad(_sr, name) {
    calls.push(`load:${name}:start`);
    await new Promise((resolve) => setTimeout(resolve, 15));
    add(name, () => {
      calls.push(`close:${name}`);
    });
    calls.push(`load:${name}:end`);
  },
  onRun(_sr, name) {
    calls.push(`run:${name}`);
  },
});
