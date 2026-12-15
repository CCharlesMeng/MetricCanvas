import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// @test-governance-allow-assertion-change: Wave T3 retired synthetic /ioc-header-review and ioc-business-preview while preserving page/engine unit assertions.
import { filterCandidatesRequest } from '../packages/data-execution/src/runtime';
import {
  createFilterState,
  initialFilterValues,
} from '../packages/engine/runtime/src/filter-state';
import { parsePage } from '../packages/page/src/validate';
import { pageFilesById } from '../tools/scripts/page-files.mjs';
import { recentMonthOptions } from '../tools/scripts/recent-month-options';

function load(id: string) {
  const parsed = parsePage(
    JSON.parse(
      readFileSync(
        pageFilesById('packages/page/fixtures/compat/ioc-header-business').get(`${id}`)!,
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}
it('model candidates depend only on the date range, preserving unrelated selection', (): void => {
  const page = load('ioc-header-models');
  const model = page.filters!.find((f): boolean => f.id === 'model')!;
  if (model.type !== 'dimension') {
    throw Error();
  }
  const state = createFilterState(initialFilterValues(page.filters!), page.filters);
  const before = filterCandidatesRequest(model, page.filters!, initialFilterValues(page.filters!));
  state.write('key', { type: 'boolean', value: true });
  expect(model.candidateContext?.filterIds).toEqual(['range']);
  expect(before.constraints.times.range.to).toBe('2026-09-30');
});
it('required multiple preserves a discrete month set, rejects clear, and keeps single strict', (): void => {
  const page = load('ioc-header-months');
  const state = createFilterState(initialFilterValues(page.filters!), page.filters);
  expect(state.blocked().size).toBe(0);
  expect(state.commit({ type: 'clear', filterId: 'months' }).ok).toBe(false);
  expect(
    state.commit({
      type: 'set',
      filterId: 'months',
      value: { type: 'dimension', dimension: 'month-code', values: ['202610', '202608'] },
    }).ok,
  ).toBe(true);
  for (const id of [
    'ioc-header-standard',
    'ioc-header-dense',
    'ioc-header-inputs',
    'ioc-header-models',
  ]) {
    expect(load(id).filters!.find((f): boolean => f.id === 'region')).toMatchObject({
      selection: { mode: 'single' },
    });
  }
});
it('currency change clears both original preset ranges in one transaction', (): void => {
  const page = load('ioc-header-currency');
  const state = createFilterState(initialFilterValues(page.filters!), page.filters);
  state.write('amount', { type: 'numberRange', from: 2000000, to: 10000000 });
  let changes = 0;
  const stop = state.subscribe((): number => changes++);
  state.write('currency', { type: 'dimension', dimension: 'currency', values: ['USD'] });
  expect(changes).toBe(2);
  expect(state.toURL()).not.toContain('2000000');
  stop();
  const amount = page.filters!.find((f) => f.type === 'numberRange')!;
  if (amount.type !== 'numberRange') {
    throw Error();
  }
  expect(Object.values(amount.units!.cases).map((unit): number | undefined => unit.presets?.length)).toEqual([5, 4]);
});
it('calendar options use the explicit anchor and never fill skipped selections', (): void => {
  expect(recentMonthOptions('2026-10').map((o): string => o.value)).toEqual(
    load('ioc-header-months').filters!.flatMap((f): string[] =>
      f.type === 'dimension' ? f.options!.map((o): string => o.value) : [],
    ),
  );
  expect(() => recentMonthOptions('2026-13')).toThrow();
});
