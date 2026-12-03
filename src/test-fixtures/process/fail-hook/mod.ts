import { ServiceModule } from '../../../index.ts';

export default new ServiceModule({
  onLoad() {
    throw new Error('cannot reach database');
  },
});
