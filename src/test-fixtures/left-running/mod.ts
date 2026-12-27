import { add } from '../../modules/shutdown.ts';
import { ServiceModule } from '../../service-module.ts';
import { calls } from '../recorder.ts';

export default new ServiceModule({
  onLoad(_sr, name) {
    add(name, () => {
      calls.push(`close:${name}`);
    });
    // runs after the step of this hook has ended
    setImmediate(() => {
      add('late', () => {
        calls.push('close:late');
      });
    });
  },
});
