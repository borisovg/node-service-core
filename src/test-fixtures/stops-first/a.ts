import { add } from '../../modules/shutdown.ts';
import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  async onRun(_sr, name) {
    calls.push(`run:${name}:start`);
    await new Promise((resolve) => setTimeout(resolve, 15));
    calls.push(`run:${name}:end`);
    add(name, () => {
      calls.push(`stop:${name}`);
    });
  },
});
