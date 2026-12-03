import { add } from '../../../modules/shutdown.ts';
import { ServiceModule } from '../../../service-module.ts';
import { calls } from '../../recorder.ts';

export default new ServiceModule({
  onLoad(_sr, name) {
    calls.push(`open:${name}`);
    add(name, () => {
      calls.push(`close:${name}`);
    });
  },
});
