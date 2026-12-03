import { describeError, getLogger } from '../logger.ts';
import { ServiceModule } from '../service-module.ts';
import type { ServiceRegistry } from '../types.ts';
import { add } from './shutdown.ts';

const log = getLogger();

export default new ServiceModule({
  onLoad(sr) {
    const error = handleError(sr);
    const SIGINT = handleSIGINT(sr);
    const SIGTERM = handleSIGTERM(sr);

    process.on('uncaughtException', error);
    process.on('unhandledRejection', error);

    process.on('SIGINT', SIGINT);
    process.on('SIGTERM', SIGTERM);

    add('core::process-handlers', () => {
      process.removeListener('uncaughtException', error);
      process.removeListener('unhandledRejection', error);

      process.removeListener('SIGINT', SIGINT);
      process.removeListener('SIGTERM', SIGTERM);
    });
  },
});

function handleError(sr: ServiceRegistry) {
  return (reason: unknown) => {
    log.error({ error: describeError(reason), message: 'crash' });

    sr.core.shutdown.exit(1);
  };
}

function handleSIGINT(sr: ServiceRegistry) {
  return () => {
    log.info({ message: 'received SIGINT' });
    sr.core.shutdown.exit(0);
  };
}

function handleSIGTERM(sr: ServiceRegistry) {
  return () => {
    log.info({ message: 'received SIGTERM' });
    sr.core.shutdown.exit(0);
  };
}
