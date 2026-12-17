import { afterEach, expect, it, vi } from 'vitest';
import { visibleAfterPaint } from '../src/shared/contexts/visible-after-paint';

afterEach((): typeof vi => vi.unstubAllGlobals());

it('waits for visibility and two animation frames, restarts after enablement, and releases observers on destroy', (): void => {
  let intersect!: (visible: boolean) => void;
  let sequence = 0;
  const frames = new Map<number, () => void>();
  const disconnect = vi.fn();
  const notify = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      disconnect = disconnect;
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        intersect = (visible): void => callback([{ isIntersecting: visible }]);
      }
      observe(): void {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', (work: () => void): number => {
    const id = ++sequence;
    frames.set(id, work);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): boolean => frames.delete(id));
  function frame(): void {
    const [id, work] = [...frames][0];
    frames.delete(id);
    work();
  }
  const action = visibleAfterPaint({} as HTMLElement, notify);
  expect(notify).not.toHaveBeenCalled();
  intersect(true);
  frame();
  expect(notify).not.toHaveBeenCalled();
  frame();
  expect(notify).toHaveBeenLastCalledWith(true);
  action.update(undefined);
  expect(notify).toHaveBeenLastCalledWith(false);
  action.update(notify);
  intersect(true);
  expect(frames.size).toBe(1);
  frame();
  frame();
  expect(notify).toHaveBeenLastCalledWith(true);
  intersect(false);
  expect(notify).toHaveBeenLastCalledWith(false);
  intersect(true);
  action.destroy();
  expect(frames.size).toBe(0);
  expect(disconnect).toHaveBeenCalledTimes(2);
});
