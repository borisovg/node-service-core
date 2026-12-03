import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  onLoad(_sr, name) {
    calls.push(`load:${name}:start`);
    return new Promise<void>(() => {});
  },
});
