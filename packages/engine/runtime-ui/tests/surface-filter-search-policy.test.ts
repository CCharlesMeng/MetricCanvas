import type { Page } from '@metriccanvas/page';
import { describe, expect, it } from 'vitest';
import {
  decideFilterSearch,
  urlHasDeclaredFilterKeys,
} from '../src/surface/filter-search-policy';

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    schemaVersion: '1.0',
    id: 'policy-test-page',
    title: 'Policy Test',
    dataSources: {
      main: {
        fields: { region: { type: 'string' }, month: { type: 'string' } },
        source: { type: 'inline', rows: [] },
      },
    },
    filters: [
      { id: 'region', type: 'dimension', dimension: 'region', label: '区域' },
      { id: 'period', type: 'timeRange', field: 'month', label: '期间' },
    ],
    sections: [],
    ...overrides,
  } as Page;
}

describe('surface/filter-search-policy', (): void => {
  it('decides initialize writeback only when deferred finalization ids are resolved with no pending preparation', (): void => {
    expect(
      decideFilterSearch({
        kind: 'initialize',
        deferredIds: new Set(),
        hasPendingPreparation: false,
      }),
    ).toEqual({
      writeURL: false,
      replaceWhenUnchanged: false,
      urlFilterIds: undefined,
      emitEvent: false,
      eventFilterIds: undefined,
    });

    expect(
      decideFilterSearch({
        kind: 'initialize',
        deferredIds: new Set(['period']),
        hasPendingPreparation: true,
      }),
    ).toEqual({
      writeURL: false,
      replaceWhenUnchanged: false,
      urlFilterIds: undefined,
      emitEvent: false,
      eventFilterIds: undefined,
    });

    const resolved = decideFilterSearch({
      kind: 'initialize',
      deferredIds: new Set(['period']),
      hasPendingPreparation: false,
    });
    expect(resolved).toEqual({
      writeURL: true,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(['period']),
      emitEvent: false,
      eventFilterIds: undefined,
    });
  });

  it('decides system-sync to write URL only when changed keys already exist in URL while carrying systemAppliedIds in filter-change', (): void => {
    const emptyUrlDecision = decideFilterSearch({
      kind: 'system-sync',
      changedIds: new Set(['period']),
      systemAppliedIds: new Set(['region', 'period']),
      urlHasChangedKeys: false,
    });
    expect(emptyUrlDecision).toEqual({
      writeURL: false,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(['period']),
      emitEvent: true,
      eventFilterIds: new Set(['period', 'region']),
    });

    const presentUrlDecision = decideFilterSearch({
      kind: 'system-sync',
      changedIds: new Set(['period']),
      systemAppliedIds: new Set(['region', 'period']),
      urlHasChangedKeys: true,
    });
    expect(presentUrlDecision).toEqual({
      writeURL: true,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(['period']),
      emitEvent: true,
      eventFilterIds: new Set(['period', 'region']),
    });

    const noSystemIdsDecision = decideFilterSearch({
      kind: 'system-sync',
      changedIds: new Set(),
      systemAppliedIds: new Set(),
      urlHasChangedKeys: false,
    });
    expect(noSystemIdsDecision).toEqual({
      writeURL: false,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(),
      emitEvent: true,
      eventFilterIds: undefined,
    });
  });

  it('decides revision-sync to refresh existing URL keys without adding unpresent filters while preserving systemAppliedIds in events', (): void => {
    expect(
      decideFilterSearch({
        kind: 'revision-sync',
        systemAppliedIds: new Set(),
      }),
    ).toEqual({
      writeURL: true,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(),
      emitEvent: true,
      eventFilterIds: undefined,
    });

    expect(
      decideFilterSearch({
        kind: 'revision-sync',
        systemAppliedIds: new Set(['region']),
      }),
    ).toEqual({
      writeURL: true,
      replaceWhenUnchanged: false,
      urlFilterIds: new Set(),
      emitEvent: true,
      eventFilterIds: new Set(['region']),
    });
  });

  it('decides user-commit to synchronize all declared filters to URL and emit filter-change', (): void => {
    expect(decideFilterSearch({ kind: 'user-commit' })).toEqual({
      writeURL: true,
      replaceWhenUnchanged: false,
      urlFilterIds: undefined,
      emitEvent: true,
      eventFilterIds: undefined,
    });

    expect(decideFilterSearch({ kind: 'user-commit', replaceWhenUnchanged: true })).toEqual({
      writeURL: true,
      replaceWhenUnchanged: true,
      urlFilterIds: undefined,
      emitEvent: true,
      eventFilterIds: undefined,
    });
  });

  it('detects whether the current URL search contains any declared key for the target filter ids', (): void => {
    const page = makePage();
    const declarations = page.filters ?? [];

    expect(urlHasDeclaredFilterKeys(page, declarations, 'region=CN', new Set())).toBe(false);
    expect(urlHasDeclaredFilterKeys(page, declarations, 'utm=1', new Set(['region']))).toBe(false);
    expect(urlHasDeclaredFilterKeys(page, declarations, 'region=CN&utm=1', new Set(['region']))).toBe(true);
    expect(
      urlHasDeclaredFilterKeys(page, declarations, 'period.from=2026-01&period.to=2026-02', new Set(['period'])),
    ).toBe(true);
  });
});

it.each([
  { search: 'external=1', writeURL: false },
  { search: 'region=CN', writeURL: true },
  { search: 'period.from=2026-01', writeURL: true },
  { search: 'region=CN&period.from=2026-01&period.to=2026-02', writeURL: true },
])('records current group writeback for simultaneous system changes with $search', ({ search, writeURL }): void => {
  const page = makePage();
  const changedIds = new Set(['region', 'period']);
  const decision = decideFilterSearch({
    kind: 'system-sync',
    changedIds,
    systemAppliedIds: changedIds,
    urlHasChangedKeys: urlHasDeclaredFilterKeys(page, page.filters ?? [], search, changedIds),
  });
  expect(decision.writeURL).toBe(writeURL);
  expect(decision.urlFilterIds).toEqual(changedIds);
  expect(decision.eventFilterIds).toEqual(changedIds);
  expect(decision.emitEvent).toBe(true);
});
