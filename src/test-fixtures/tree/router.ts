import { calls } from '../recorder.ts';

calls.push('router loaded');

export default {
  run() {
    calls.push('router run');
  },
};
