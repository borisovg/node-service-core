import { add } from '../../../modules/shutdown.ts';
import { ServiceModule } from '../../../service-module.ts';
import { calls } from '../../recorder.ts';

export default new ServiceModule({
  async onBind(_sr, name) {
    calls.push(`bind:${name}:start`);
    add(name, async () => {
      calls.push(`close:${name}:start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      calls.push(`close:${name}:end`);
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    calls.push(`bind:${name}:end`);
  },
});
