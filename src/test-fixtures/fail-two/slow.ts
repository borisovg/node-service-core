import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  async onLoad(_sr, name) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    calls.push(`load:${name}:end`);
  },
  onRun(_sr, name) {
    calls.push(`run:${name}`);
  },
});
