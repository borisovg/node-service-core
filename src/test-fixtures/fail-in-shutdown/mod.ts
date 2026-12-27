import { ServiceModule } from '../../service-module.ts';

export default new ServiceModule({
  onLoad(sr) {
    // not awaited: shutdown waits for this hook to settle
    void sr.core.shutdown.run();
    throw new Error('failed during shutdown');
  },
});
