import { add } from '../../modules/shutdown.ts';
import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  async onRun(sr, name) {
    void sr.core.shutdown.run();
    await new Promise((resolve) => setTimeout(resolve, 5));
    calls.push(`run:${name}:end`);
    add(name, () => {
      calls.push(`stop:${name}`);
    });
  },
});
