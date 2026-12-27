import { ServiceModule, shutdown } from '../../../index.ts';

export default new ServiceModule({
  onRun() {
    setImmediate(() => {
      void shutdown().then(() => process.stdout.write('closed\n'));
    });
  },
});
