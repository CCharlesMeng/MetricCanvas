import { describe, expect, it, vi } from 'vitest';
import { headerBackAction } from '../src/ioc-header/back';

const explicit = { back: true };

describe('IOC header default browser return', (): void => {
  it('uses the browser history without a navigation adapter or return context', (): void => {
    const history = { length: 2, back: vi.fn() };
    headerBackAction(explicit, undefined, { history })?.();
    expect(history.back).toHaveBeenCalledOnce();
  });

  it('uses the supplied callback even without a return context or browser history', (): void => {
    const onback = vi.fn();
    const history = { length: 2, back: vi.fn() };
    expect(headerBackAction(explicit, onback, undefined)).toBe(onback);
    headerBackAction(explicit, onback, { history })?.();
    expect(onback).toHaveBeenCalledOnce();
    expect(history.back).not.toHaveBeenCalled();
  });

  it('has no default action without browser history or with only one entry', (): void => {
    expect(headerBackAction(explicit, undefined, undefined)).toBeUndefined();
    expect(
      headerBackAction(explicit, undefined, { history: { length: 1, back: vi.fn() } }),
    ).toBeUndefined();
  });

  it('uses actual backward availability when the Navigation API is available', (): void => {
    const history = { length: 3, back: vi.fn() };
    expect(
      headerBackAction(explicit, undefined, { history, navigation: { canGoBack: false } }),
    ).toBeUndefined();
    headerBackAction(explicit, undefined, { history, navigation: { canGoBack: true } })?.();
    expect(history.back).toHaveBeenCalledOnce();
  });

  it('keeps undeclared return intent and legacy adapter behavior', (): void => {
    const history = { length: 2, back: vi.fn() };
    expect(headerBackAction({ back: false }, vi.fn(), { history })).toBeUndefined();
    expect(
      headerBackAction({ back: true, legacyBack: true }, undefined, { history }),
    ).toBeUndefined();
    const onback = vi.fn();
    expect(headerBackAction({ back: true, legacyBack: true }, onback, { history })).toBe(onback);
  });
});

describe('deprecated auto uses the same browser return as true', (): void => {
  it('uses browser history without a source context', (): void => {
    const history = { length: 2, back: vi.fn() };
    headerBackAction({ back: 'auto' }, undefined, { history })?.();
    expect(history.back).toHaveBeenCalledOnce();
  });
  it('honors actual backward availability and the old-browser fallback', (): void => {
    const history = { length: 3, back: vi.fn() };
    expect(
      headerBackAction({ back: 'auto' }, undefined, { history, navigation: { canGoBack: false } }),
    ).toBeUndefined();
    expect(
      headerBackAction({ back: 'auto' }, undefined, { history: { length: 1, back: vi.fn() } }),
    ).toBeUndefined();
    expect(headerBackAction({ back: 'auto' }, undefined, undefined)).toBeUndefined();
  });
  it('uses a custom navigation.back without any source context', (): void => {
    const callback = vi.fn();
    expect(headerBackAction({ back: 'auto' }, callback, undefined)).toBe(callback);
  });
});
