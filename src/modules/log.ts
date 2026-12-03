import { getLogger } from '../logger.ts';
import { ServiceModule } from '../service-module.ts';

export default new ServiceModule({
  onBind(sr) {
    sr.core.log = getLogger();
  },
});
