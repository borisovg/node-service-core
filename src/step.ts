import { AsyncLocalStorage } from 'node:async_hooks';

export type Step = { index: number; phase: string };

const idle: Step = { index: 0, phase: 'running' };
const callers = new AsyncLocalStorage<Step>();
const inProgress = new Set<Step>();

let current = idle;

export function getStep() {
  const own = callers.getStore();

  return own && inProgress.has(own) ? own : current;
}

export function setStep(phase: string) {
  current = { index: current.index + 1, phase };
  return current;
}

export function startStep(phase: string) {
  const step = setStep(phase);

  inProgress.add(step);
  return step;
}

export function inStep<T>(step: Step, fn: () => T) {
  return callers.run(step, fn);
}

export function endStep(step: Step) {
  inProgress.delete(step);
}

export function resetStep() {
  inProgress.clear();
  current = idle;
}
