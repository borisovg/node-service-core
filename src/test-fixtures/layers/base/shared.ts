import { ServiceModule } from '../../../service-module.ts';
import { calls } from '../../recorder.ts';

export default new ServiceModule({
  onBind(sr, name) {
    sr.shared = (sr.shared ?? 0) + 1;
    calls.push(`bind:${name}`);
  },
});
