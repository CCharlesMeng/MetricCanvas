import { afterEach, expect, it, vi } from 'vitest';
import { reportScheduler, yieldMainTask } from '../src/report-export/report-scheduler';
afterEach((): void => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('always yields to the ordinary task queue so timers and heartbeats are never starved by boosted continuations', async (): Promise<void> => {
  vi.useFakeTimers();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation((): number => now);
  const boosted = vi.fn(async (): Promise<void> => {});
  vi.stubGlobal('scheduler', { yield: boosted });
  const pause = reportScheduler(new AbortController().signal);
  for (let index = 0; index < 4; index++) {
    now += 7;
    const ordinary = pause();
    expect(ordinary).toBeDefined();
    expect(vi.getTimerCount()).toBe(1);
    await vi.runAllTimersAsync();
    await ordinary;
  }
  expect(boosted).not.toHaveBeenCalled();
});

it('stops resumed work after instance disposal', async (): Promise<void> => {
  vi.useFakeTimers();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation((): number => now);
  vi.stubGlobal('scheduler', undefined);
  const controller = new AbortController();
  const pause = reportScheduler(controller.signal);
  now = 7;
  const continuation = pause();
  controller.abort(Error('disposed'));
  const rejected = expect(continuation).rejects.toThrow('disposed');
  await vi.runAllTimersAsync();
  await rejected;
});

it('skips yielding while remaining within the configured time budget and yields via ordinary timer once exceeded', async (): Promise<void> => {
  vi.useFakeTimers();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation((): number => now);
  const pause = reportScheduler(new AbortController().signal, 6);
  now = 5;
  expect(pause()).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
  now = 6;
  const ordinary = pause();
  expect(ordinary).toBeDefined();
  expect(vi.getTimerCount()).toBe(1);
  await vi.runAllTimersAsync();
  await ordinary;
});

it('yieldMainTask schedules a single ordinary timer task', async (): Promise<void> => {
  vi.useFakeTimers();
  const pending = yieldMainTask();
  expect(vi.getTimerCount()).toBe(1);
  await vi.runAllTimersAsync();
  await pending;
});
