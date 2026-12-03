import { add } from '../../modules/shutdown.ts';
import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  onBind(_sr, name) {
    add(name, () => {
      calls.push(`close:${name}`);
    });
  },
  onLoad() {
    throw new Error('load failed');
  },
});
