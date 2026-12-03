import { ServiceModule } from '../../../service-module.ts';
import { calls } from '../../recorder.ts';

export default new ServiceModule({
  onBind(sr, name) {
    sr.layer = 'a';
    calls.push(`bind:${name}:a`);
  },
});
