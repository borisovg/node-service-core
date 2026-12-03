import { ServiceModule } from '../../service-module.ts';

export default new ServiceModule({
  onRun(sr) {
    sr.core.shutdown.exit(4);
  },
});
