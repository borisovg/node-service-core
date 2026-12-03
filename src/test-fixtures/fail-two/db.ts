import { ServiceModule } from '../../service-module.ts';

export default new ServiceModule({
  onLoad() {
    throw new Error('cannot reach database');
  },
});
