import { describe, it, expect, vi } from 'vitest';
import { createWorkSession } from '../../src/lib/integration/work-session';
import { setPlatformDiagnosticSink } from '../../src/lib/platform-diagnostics';

const url = (path: string): URL => new URL(path, 'https://portal.test');

describe('in-memory platform navigation memory', (): void => {
  it('remembers the last canonical /create URL (without info=1) and /manage directory position', (): void => {
    const session = createWorkSession({
      base: '/mc',
      origin: 'https://portal.test',
    });
    expect(session.snapshot()).toEqual({
      currentUrl: null,
      directory: '/mc/manage',
      scroll: 0,
      focus: null,
    });

    session.rememberCreate(url('/mc/create?resource=r1&info=1'));
    expect(session.snapshot().currentUrl).toBe('/mc/create?resource=r1');

    // Bare /create without identity does not overwrite the remembered edit URL.
    session.rememberCreate(url('/mc/create'));
    expect(session.snapshot().currentUrl).toBe('/mc/create?resource=r1');

    session.rememberDirectory(url('/mc/manage/?state=draft&page=3'), 250, 'r1');
    expect(session.snapshot()).toEqual({
      currentUrl: '/mc/create?resource=r1',
      directory: '/mc/manage?page=3&state=draft',
      scroll: 250,
      focus: 'r1',
    });
  });

  it('clears remembered create URL when its asset is forgotten while preserving unrelated assets', (): void => {
    const session = createWorkSession({
      base: '',
      origin: 'https://portal.test',
    });
    session.rememberCreate(url('/create?resource=res-1'));
    session.forgetAsset({ pageId: 'other', resourceId: 'res-2' });
    expect(session.snapshot().currentUrl).toBe('/create?resource=res-1');

    session.forgetAsset({ pageId: 'p1', resourceId: 'res-1' });
    expect(session.snapshot().currentUrl).toBeNull();
  });

  it('isolates subscriber errors and stops notifying after dispose', (): void => {
    const sinkSpy = vi.fn();
    setPlatformDiagnosticSink(sinkSpy);
    try {
      const session = createWorkSession({
        base: '',
        origin: 'https://portal.test',
      });
      let calls = 0;
      const observed: Array<string | null> = [];
      session.subscribe((): void => {
        calls += 1;
        if (calls > 1) {
          throw new Error('observer boom');
        }
      });
      session.subscribe((value): void => {
        observed.push(value.currentUrl);
      });

      session.rememberCreate(url('/create?resource=res-2'));
      expect(observed.at(-1)).toBe('/create?resource=res-2');
      expect(sinkSpy).toHaveBeenCalledTimes(1);

      session.dispose();
      session.rememberCreate(url('/create?resource=res-3'));
      expect(observed.at(-1)).toBe('/create?resource=res-2');
    } finally {
      setPlatformDiagnosticSink(null);
    }
  });
});
