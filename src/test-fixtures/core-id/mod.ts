import { ServiceModule } from '../../service-module.ts';

export default new ServiceModule({
  onLoad(sr) {
    sr.core.shutdown.add('core::process-handlers', () => {});
  },
});
