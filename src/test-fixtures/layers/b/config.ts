import { ServiceModule } from '../../../service-module.ts';
import { calls } from '../../recorder.ts';

export default new ServiceModule({
  onBind(sr, name) {
    sr.layer = 'b';
    calls.push(`bind:${name}:b`);
  },
});
