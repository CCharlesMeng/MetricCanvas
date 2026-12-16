import { readFileSync } from 'node:fs';
import type { JsonValue, Page } from '@metriccanvas/page/internal';
import { expect, it, vi } from 'vitest';
import {
  parsePage,
  type EffectiveQuery,
  type DimensionFilterDeclaration,
} from '@metriccanvas/page/internal';
import type { FilterCandidate, FilterCandidatesResult } from '../src/ports';
import {
  sourceCandidatesGateway,
  projectSourceCandidates,
} from '../src/candidates/source-candidates';
import { createSourceProgram } from '../src/source-program/session';
import { effectiveDqeItem } from '../src/dqe/dqe';
import { filterCandidatesRequest } from '../src/candidates/filter-candidates';
import { createSourceCandidatesPreview } from '../../../apps/playground/fixtures/source-candidates';
import { candidateReader, fixtureValue } from './fixtures/required';
const document: unknown = JSON.parse(
  readFileSync(
    new URL('../../page/fixtures/contract-valid/filter-source-candidates.json', import.meta.url),
    'utf8',
  ),
);
function page(): Page {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}
function filter(id = 'channel'): DimensionFilterDeclaration {
  return fixtureValue(page().filters).find(
    (declaration): boolean => declaration.id === id,
  ) as DimensionFilterDeclaration;
}
async function candidates(
  state = 'ready',
): Promise<{ result: FilterCandidatesResult; requests: EffectiveQuery[] }> {
  const p = page();
  const preview = createSourceCandidatesPreview(state);
  const gateway = sourceCandidatesGateway(p, preview.dataGateway);
  const result = await candidateReader(gateway)(
    filterCandidatesRequest(filter(), fixtureValue(p.filters), new Map()),
    { signal: new AbortController().signal },
  );
  return { result, requests: preview.requests };
}
it('reads every query page, deduplicates the output and preserves query metrics', async (): Promise<void> => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    const { result, requests } = await candidates();
    expect(timeout).toHaveBeenCalledWith(5 * 60_000);
    expect(result).toEqual({
      kind: 'values',
      candidates: [
        { value: 'direct', label: '直营' },
        { value: 'partner', label: '伙伴' },
        { value: 'online', label: '线上' },
      ],
    });
    expect(requests.map((query): number | undefined => query.pagination?.offset)).toEqual([
      0, 2, 4,
    ]);
    expect(requests.map((query): JsonValue => query.body.dsl_list[0].output_metrics)).toEqual([
      ['weight'],
      ['weight'],
      ['weight'],
    ]);
  } finally {
    timeout.mockRestore();
  }
});
it('reads static inline tree nodes without HTTP and keeps parent values independent', async (): Promise<void> => {
  const p = page();
  const fetchData = vi.fn();
  const gateway = sourceCandidatesGateway(p, { fetchData });
  const result = await candidateReader(gateway)(
    filterCandidatesRequest(filter('organization'), fixtureValue(p.filters), new Map()),
    { signal: new AbortController().signal },
  );
  expect(result.kind === 'values' && result.candidates).toContainEqual({
    value: 'north',
    label: '北区',
  });
  expect(result.kind === 'values' && result.candidates).toContainEqual({
    value: 'shanghai',
    label: '上海',
    parentValue: 'north',
  });
  expect(fetchData).not.toHaveBeenCalled();
});
it.each(['error', 'incomplete'])(
  'does not return partial candidates on %s',
  async (state): Promise<void> => {
    await expect(candidates(state)).rejects.toBeDefined();
  },
);
it('returns an explicit empty complete result', async (): Promise<void> => {
  expect((await candidates('empty')).result).toEqual({ kind: 'values', candidates: [] });
});
it('rejects cancellation and never publishes a candidate result', async (): Promise<void> => {
  const p = page();
  const controller = new AbortController();
  controller.abort();
  await expect(
    candidateReader(sourceCandidatesGateway(p, createSourceCandidatesPreview().dataGateway))(
      filterCandidatesRequest(filter(), fixtureValue(p.filters), new Map()),
      { signal: controller.signal },
    ),
  ).rejects.toBeDefined();
});
it.each([
  [[{ code: 'child', name: '子', parent: 'missing' }]],
  [
    [
      { code: 'a', name: '甲', parent: 'b' },
      { code: 'b', name: '乙', parent: 'a' },
    ],
  ],
  [
    [
      { code: 'a', name: '甲', parent: null },
      { code: 'a', name: '乙', parent: null },
    ],
  ],
])('rejects invalid complete tree batch %#', (rows): void => {
  expect((): FilterCandidate[] => projectSourceCandidates(filter('organization'), rows)).toThrow();
});
it('rejects conflicting pagination totals and duplicate identity labels without leaking partial choices', async (): Promise<void> => {
  expect((): FilterCandidate[] =>
    projectSourceCandidates(filter(), [
      { code: 'a', name: '甲' },
      { code: 'a', name: '乙' },
    ]),
  ).toThrow();
  await expect(candidates('incomplete')).rejects.toBeDefined();
});
it('headless execution validates candidates and submits only chosen parent and channel values', async (): Promise<void> => {
  const p = page();
  const preview = createSourceCandidatesPreview();
  const program = createSourceProgram(p, { gateway: preview.dataGateway });
  const values = new Map([
    ['organization', { type: 'dimension' as const, dimension: 'org', values: ['north'] }],
    ['channel', { type: 'dimension' as const, dimension: 'channel', values: ['online'] }],
  ]);
  let rows: unknown;
  for await (const update of program.read({ roots: ['chart-data'], conditions: values })) {
    if (update.snapshot.status === 'ready') {
      rows = update.snapshot.rows;
    }
  }
  expect(rows).toEqual([{ org: 'north', amount: 300 }]);
  const request = fixtureValue(
    preview.requests.find((query): boolean =>
      query.filterValues.some(
        (value): boolean => value.target === 'dimension' && value.queryField === 'org',
      ),
    ),
  );
  expect(request.filterValues).toContainEqual(
    expect.objectContaining({ queryField: 'org', values: ['north'] }),
  );
  program.dispose();
});
it('does not reuse partial query initial rows as a complete candidate list', async (): Promise<void> => {
  const p = page();
  const source = p.dataSources['channel-options'];
  if (source.source.type !== 'query') {
    throw Error();
  }
  source.source.initial = {
    capturedAt: '2026-11-05T00:00:00Z',
    rows: [{ code: 'stale', name: '过期', weight: 1 }],
    totalCount: 5,
  };
  const preview = createSourceCandidatesPreview();
  const gateway = sourceCandidatesGateway(p, preview.dataGateway);
  const result = await candidateReader(gateway)(
    filterCandidatesRequest(filter(), fixtureValue(p.filters), new Map()),
    { signal: new AbortController().signal },
  );
  expect(result.kind === 'values' && result.candidates.map((item): string => item.value)).toEqual([
    'direct',
    'partner',
    'online',
  ]);
  expect(preview.requests).toHaveLength(3);
});
it('rejects excess rows even when an upstream zero total would otherwise tolerate them', async (): Promise<void> => {
  const p = page();
  const gateway = sourceCandidatesGateway(p, {
    fetchData: async (): Promise<{
      rows: Array<{ code: string; name: string; weight: number }>;
      totalCount: number;
    }> => ({ rows: [{ code: 'a', name: '甲', weight: 1 }], totalCount: 0 }),
  });
  await expect(
    candidateReader(gateway)(
      filterCandidatesRequest(filter(), fixtureValue(p.filters), new Map()),
      {
        signal: new AbortController().signal,
      },
    ),
  ).rejects.toMatchObject({ code: 'DQE_ROW_CONTRACT_ERROR' });
});
it('preserves period selection metadata while reading a time-bound candidate source', async (): Promise<void> => {
  const p = page();
  const channel = fixtureValue(p.filters)[1] as DimensionFilterDeclaration;
  fixtureValue(p.filters).push({
    id: 'period',
    type: 'timeRange',
    display: 'period',
    required: true,
    default: { mode: 'month', value: '2026-10' },
  });
  channel.candidateContext = { filterIds: ['period'], reconcile: 'clear' };
  const source = p.dataSources['channel-options'];
  if (source.source.type !== 'query') {
    throw Error();
  }
  source.source.query.filterBindings = {
    period: { target: 'time', periodPolicy: { kind: 'fixed', period: 'day' } },
  };
  const body = source.source.query.body;
  if (!body) {
    throw Error();
  }
  body.dsl_list[0].filter = { time: { is_aggregate: true }, dims: [], metrics: [] };
  const value = {
    type: 'timeRange' as const,
    from: '2026-10-01',
    to: '2026-10-31',
    selection: { mode: 'month' as const, value: '2026-10' },
  };
  const request = filterCandidatesRequest(
    channel,
    fixtureValue(p.filters),
    new Map([['period', value]]),
  );
  expect(request.sourceValues?.period).toEqual(value);
  const preview = createSourceCandidatesPreview();
  const gateway = sourceCandidatesGateway(p, preview.dataGateway);
  const result = await candidateReader(gateway)(request, {
    signal: new AbortController().signal,
  });
  expect(result.kind === 'values' && result.candidates.length).toBe(3);
  expect(effectiveDqeItem(preview.requests[0]).filter).toMatchObject({
    time: { start: '2026-10-01', end: '2026-10-31' },
  });
});
it('retains the selected hierarchy level for candidate source predicates', async (): Promise<void> => {
  const p = page();
  const channel = fixtureValue(p.filters)[1] as DimensionFilterDeclaration;
  fixtureValue(p.filters).push({
    id: 'scope',
    type: 'dimension',
    dimension: 'department',
    selection: { mode: 'single' },
    hierarchy: [
      { id: 'department', dimension: 'department' },
      { id: 'office', dimension: 'office' },
    ],
  });
  channel.candidateContext = { filterIds: ['scope'], reconcile: 'clear' };
  const source = p.dataSources['channel-options'];
  if (source.source.type !== 'query') {
    throw Error();
  }
  source.source.query.filterBindings = {
    scope: {
      target: 'dimension',
      levelQueryFields: { department: 'dept_field', office: 'office_field' },
    },
  };
  const request = filterCandidatesRequest(
    channel,
    fixtureValue(p.filters),
    new Map([
      ['scope', { type: 'dimension', dimension: 'office', level: 'office', values: ['SH'] }],
    ]),
  );
  const preview = createSourceCandidatesPreview();
  const gateway = sourceCandidatesGateway(p, {
    ...preview.dataGateway,
    fetchDimensionValues: async (): Promise<{
      kind: 'values';
      candidates: Array<{ value: string; label: string }>;
    }> => ({
      kind: 'values',
      candidates: [{ value: 'SH', label: '上海' }],
    }),
  });
  const result = await candidateReader(gateway)(request, {
    signal: new AbortController().signal,
  });
  expect(result.kind === 'values' && result.candidates.length).toBe(3);
  expect(preview.requests[0].filterValues).toContainEqual({
    target: 'dimension',
    queryField: 'office_field',
    values: ['SH'],
  });
});
it.each(['customer', 'constructor', '__proto__', 'toString'])(
  'intersects candidate selections for a dimension named %s',
  (dimension): void => {
    const channel = filter();
    const filterIds = ['scope', 'region'];
    channel.candidateContext = { filterIds, reconcile: 'clear' };
    const parents = filterIds.map(
      (id): DimensionFilterDeclaration => ({ id, type: 'dimension', dimension }),
    );
    const request = filterCandidatesRequest(
      channel,
      [channel, ...parents],
      new Map([
        ['scope', { type: 'dimension', dimension, values: ['a', 'b'] }],
        ['region', { type: 'dimension', dimension, values: ['b', 'c'] }],
      ]),
    );
    // Compare entries because constructor itself can be a data key.
    expect(Object.entries(request.constraints.dimensions)).toStrictEqual([[dimension, ['b']]]);
    expect(Object.getPrototypeOf(request.constraints.dimensions)).toBe(Object.prototype);
  },
);
it('keeps a time constraint under its declared filter ID', (): void => {
  const channel = filter();
  const id = '__proto__';
  channel.candidateContext = { filterIds: [id], reconcile: 'clear' };
  const point = filterCandidatesRequest(
    channel,
    [channel, { id, type: 'timePoint', granularity: 'month' }],
    new Map([[id, { type: 'timePoint', granularity: 'month', value: '2026-01' }]]),
  );
  expect(point.constraints.times).toStrictEqual({ [id]: { from: '2026-01', to: '2026-01' } });
  expect(point.constraints).not.toHaveProperty('booleans');
});
it('retains an explicit false candidate constraint under its declared filter ID', (): void => {
  const channel = filter();
  const id = '__proto__';
  channel.candidateContext = { filterIds: [id], reconcile: 'clear' };
  const flag = filterCandidatesRequest(
    channel,
    [channel, { id, type: 'boolean' }],
    new Map([[id, { type: 'boolean', value: false }]]),
  );
  expect(flag.constraints.booleans).toStrictEqual({ [id]: false });
});
it('preserves stored dependency state when an override removes its effective candidate constraint', (): void => {
  const p = page();
  const channel = fixtureValue(p.filters)[1] as DimensionFilterDeclaration;
  fixtureValue(p.filters).push(
    { id: 'scope', type: 'dimension', dimension: 'scope' },
    { id: 'flag', type: 'boolean', overridesFilters: ['scope'] },
  );
  channel.candidateContext = { filterIds: ['scope', 'flag'], reconcile: 'clear' };
  const scope = { type: 'dimension' as const, dimension: 'scope', values: ['kept'] };
  const values = new Map<string, import('../src/query/filter-values').FilterValue>([
    ['scope', scope],
    ['flag', { type: 'boolean', value: true }],
    ['channel', { type: 'dimension', dimension: 'channel', values: ['online'] }],
  ]);
  const request = filterCandidatesRequest(channel, fixtureValue(p.filters), values);
  expect(request.constraints.dimensions).toEqual({});
  expect(request.sourceValues?.scope).toEqual(scope);
  expect(request.sourceValues).not.toHaveProperty('channel');
});

function hierarchyFilter(): DimensionFilterDeclaration {
  return {
    id: 'type',
    type: 'dimension',
    dimension: 'parent',
    display: 'tree',
    treeSelection: 'level',
    selection: { mode: 'single' },
    hierarchy: [
      { id: 'parent', dimension: 'parent' },
      { id: 'child', dimension: 'child' },
    ],
    candidates: {
      dataSource: 'types',
      valueField: 'code',
      labelField: 'label',
      parentField: 'parent',
      levelField: 'level',
    },
  };
}

it('projects complete candidates by level and value, including the same code at two levels', (): void => {
  const parent = { code: '1', label: '父', level: 'parent' };
  const child = { code: '1', label: '子', level: 'child', parent: '1' };
  expect(projectSourceCandidates(hierarchyFilter(), [parent, child, child])).toEqual([
    { level: 'parent', value: '1', label: '父' },
    { level: 'child', value: '1', label: '子', parent: { level: 'parent', value: '1' } },
  ]);
});

it.each([
  [{ code: '1', label: '未知层', level: 'unknown' }],
  [{ code: '1', label: '缺层' }],
  [{ code: '1', label: '缺父', level: 'child' }],
  [{ code: '1', label: '错父', level: 'child', parent: '1' }],
  [{ code: '1', label: '非法根', level: 'parent', parent: '1' }],
  [
    { code: '1', label: '父', level: 'parent' },
    { code: '1', label: '重复父', level: 'parent' },
  ],
])('rejects malformed inline hierarchy %j', (...rows): void => {
  expect((): FilterCandidate[] => projectSourceCandidates(hierarchyFilter(), rows)).toThrow(
    expect.objectContaining({ code: 'DQE_ROW_CONTRACT_ERROR' }),
  );
});

it('skips missing identities and uses scalar labels consistently across flat and hierarchical candidates', (): void => {
  expect(
    projectSourceCandidates(filter(), [
      { code: false, name: null },
      { code: 0, name: '' },
      { code: 'A', name: true },
    ]),
  ).toEqual([
    { value: 'false', label: 'false' },
    { value: '0', label: '0' },
    { value: 'A', label: 'true' },
  ]);
  const declaration = hierarchyFilter();
  if (!declaration.candidates) {
    throw Error('hierarchy candidates');
  }
  delete declaration.candidates.labelField;
  expect(
    projectSourceCandidates(declaration, [
      { level: 'parent', code: '' },
      { level: 'parent', code: 0 },
      { level: 'child', code: false, parent: 0 },
    ]),
  ).toEqual([
    { level: 'parent', value: '0', label: '0' },
    { level: 'child', value: 'false', label: 'false', parent: { level: 'parent', value: '0' } },
  ]);
});

it.each([Infinity, Number.NaN])('rejects nonfinite candidate identities %s', (code): void => {
  expect((): FilterCandidate[] => projectSourceCandidates(filter(), [{ code }])).toThrow(
    '有限标量',
  );
});

it('enforces the complete candidate budget after deduplication for both projections', (): void => {
  const rows = Array.from({ length: 10_000 }, (_, index): { code: number; level: string } => ({
    code: index,
    level: 'parent',
  }));
  for (const declaration of [filter(), hierarchyFilter()]) {
    expect(projectSourceCandidates(declaration, [...rows, rows[0]])).toHaveLength(10_000);
    expect((): FilterCandidate[] =>
      projectSourceCandidates(declaration, [...rows, { code: 10_000, level: 'parent' }]),
    ).toThrow(expect.objectContaining({ code: 'DQE_QUERY_REJECTED' }));
  }
});

it('ignores inherited names when a dependent dimension has no applied constraint', async (): Promise<void> => {
  const p = page();
  const declarations = fixtureValue(p.filters);
  const channel = declarations[1] as DimensionFilterDeclaration;
  declarations.push({ id: 'scope', type: 'dimension', dimension: 'constructor' });
  channel.candidateContext = { filterIds: ['scope'], reconcile: 'clear' };
  const source = p.dataSources['channel-options'];
  if (source.source.type !== 'query') {
    throw Error('Expected candidate query');
  }
  source.source.query.filterBindings = { scope: { target: 'dimension', queryField: 'org' } };
  const preview = createSourceCandidatesPreview();
  const gateway = sourceCandidatesGateway(p, preview.dataGateway);
  const result = await candidateReader(gateway)(
    filterCandidatesRequest(channel, declarations, new Map()),
    { signal: new AbortController().signal },
  );
  expect(result.kind).toBe('values');
  expect(preview.requests[0].filterValues).toEqual([]);
});
