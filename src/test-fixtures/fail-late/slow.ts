import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  async onLoad(_sr, name) {
    calls.push(`load:${name}:start`);
    await new Promise((resolve) => setTimeout(resolve, 15));
    throw new Error('late failure');
  },
});
