import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPlatformToast } from '../src/lib/toast/toast-store.svelte';

beforeEach((): void => {
  vi.useFakeTimers();
});

afterEach((): void => {
  vi.useRealTimers();
});

it('auto-dismisses toasts by severity duration and clears cleanly', (): void => {
  const toast = createPlatformToast();
  toast.success('已保存');
  toast.error('保存失败');
  expect(toast.items).toHaveLength(2);

  vi.advanceTimersByTime(3000);
  expect(toast.items.map((item): string => item.message)).toEqual(['保存失败']);

  vi.advanceTimersByTime(1500);
  expect(toast.items).toHaveLength(0);

  toast.info('待清理');
  toast.clear();
  expect(toast.items).toHaveLength(0);
});

it('deduplicates identical type and message while refreshing the timer and capping stack size', (): void => {
  const toast = createPlatformToast();
  const firstId = toast.warning('重复提示');
  vi.advanceTimersByTime(3000);
  const dupId = toast.warning('重复提示');
  expect(dupId).toBe(firstId);
  expect(toast.items).toHaveLength(1);
  expect(toast.items[0]?.revision).toBe(2);

  // Refreshed timer should still keep it alive 2s later.
  vi.advanceTimersByTime(2000);
  expect(toast.items).toHaveLength(1);

  toast.info('二');
  toast.info('三');
  toast.info('四');
  expect(toast.items.map((item): string => item.message)).toEqual(['二', '三', '四']);
});

it('pauses and resumes countdown and supports sticky duration and manual dismiss', (): void => {
  const toast = createPlatformToast();
  const id = toast.info('悬停提示', { duration: 2000 });
  vi.advanceTimersByTime(1200);
  toast.pause(id);
  vi.advanceTimersByTime(5000);
  expect(toast.items).toHaveLength(1);

  toast.resume(id);
  vi.advanceTimersByTime(799);
  expect(toast.items).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(toast.items).toHaveLength(0);

  const stickyId = toast.error('持久错误', { duration: 0 });
  vi.advanceTimersByTime(60_000);
  expect(toast.items).toHaveLength(1);
  toast.dismiss(stickyId);
  expect(toast.items).toHaveLength(0);
});
