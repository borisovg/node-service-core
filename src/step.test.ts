import { strictEqual } from 'node:assert';
import {
  endStep,
  getStep,
  inStep,
  resetStep,
  setStep,
  startStep,
} from './step.ts';

describe('step', () => {
  afterEach(() => resetStep());

  it('gives a caller the step it was started in while that step is in progress', async () => {
    const first = startStep('onRun');
    let seen = '';

    const work = inStep(first, async () => {
      await new Promise((resolve) => setImmediate(resolve));
      seen = getStep().phase;
    });

    startStep('onLoad');
    await work;

    strictEqual(seen, 'onRun');
    strictEqual(getStep().phase, 'onLoad');
  });

  it('gives a caller the current step once its own step has finished', () => {
    const first = startStep('onLoad');

    setStep('running');
    endStep(first);

    strictEqual(
      inStep(first, () => getStep().phase),
      'running',
    );
  });

  it('forgets steps in progress when reset', () => {
    const first = startStep('onLoad');

    resetStep();

    strictEqual(
      inStep(first, () => getStep().phase),
      'running',
    );
  });
});
