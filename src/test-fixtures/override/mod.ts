import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  onBind(sr) {
    sr.value = 'bound';
  },
  onLoad(sr) {
    calls.push(`load:${sr.value}`);
  },
});
