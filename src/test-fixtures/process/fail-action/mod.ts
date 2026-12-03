import { ServiceModule } from '../../../index.ts';

export default new ServiceModule({
  onLoad(sr, name) {
    sr.core.shutdown.add(name, () => {
      throw new Error('close failed');
    });
  },
  onRun(sr, name) {
    sr.core.loops.add(name, 1000, () => {});
  },
});
