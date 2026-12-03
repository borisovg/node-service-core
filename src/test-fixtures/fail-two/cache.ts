import { ServiceModule } from '../../service-module.ts';

export default new ServiceModule({
  async onLoad() {
    await new Promise((resolve) => setTimeout(resolve, 10));
    throw new Error('cannot reach cache');
  },
});
