import { expect, it, vi } from 'vitest';
import fixture from '../../../../../pages/capabilities/table/table-search-and-filters.json';
import { parsePage } from '@metriccanvas/page';
import { orchestrate } from '../../../runtime/src/orchestrator';
import type { FilterValue } from '@metriccanvas/data-execution/runtime';
import { createTableController } from '../../src/table/controller';
import comparisonFixture from '../../../../page/fixtures/contract-valid/period-comparison-query-page.json';
import { createQueryComparisonPreview } from '../../../../../apps/playground/fixtures/query-comparison-gateway';
import { initialFilterValues } from '../../../runtime/src/filter-state';
import joinFixture from '../../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { createPagedJoinPreview } from '../../../../../apps/playground/fixtures/query-join-gateway';
import { requiredFixture } from '../../../runtime/tests/required-fixture';
import type { Component, DisplaySnapshot, TableComponent } from '@metriccanvas/page/internal';
import type { PageSnapshotStream } from '../../../runtime/src';
import type { ColumnCandidatesSnapshot } from '../../../runtime/src/internal';

it('automatically reads supplementary-member candidates on idle and reuses them on open', async (): Promise<void> => {
  const parsed = parsePage(joinFixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const section = requiredFixture(
    parsed.page.sections.find((item): boolean => item.id === 'paged-join-on-demand'),
    'paged-join-on-demand',
  );
  const page = { ...parsed.page, sections: [section] };
  const table = section.components[0];
  if (table.type !== 'table') {
    throw Error('table');
  }
  const preview = createPagedJoinPreview();
  const fetchCandidates = vi.spyOn(preview.dataGateway, 'fetchColumnCandidates');
  const stream = orchestrate(page, preview.dataGateway);
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    await vi.waitFor((): void =>
      expect(stream.captureRawSnapshots().get('pjod-projects')?.status).toBe('ready'),
    );
    controller.candidateBinding(table).oncandidatepreloadvisible(true);
    await vi.waitFor((): void =>
      expect(controller.candidateBinding(table).columnCandidates['project-status']).toMatchObject({
        status: 'ready',
        totalCount: 2,
      }),
    );
    expect(
      fetchCandidates.mock.calls.some(
        ([request]): boolean =>
          request.field === 'project-status' && request.queryField === '项目状态',
      ),
    ).toBe(true);
    const count = fetchCandidates.mock.calls.length;
    controller.candidateBinding(table).oncandidateopen('project-status', true);
    expect(fetchCandidates).toHaveBeenCalledTimes(count);
    expect(stream.getQueryView('pjod-projects')?.predicates).toEqual([]);
    expect(preview.calls).toHaveLength(2);
  } finally {
    controller.dispose();
    stop();
  }
});

it('reads candidates from the owning member despite a failed comparison supplement', async (): Promise<void> => {
  const parsed = parsePage(comparisonFixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const table = parsed.page.sections
    .flatMap((section): Component[] => section.components)
    .find((component): component is TableComponent => component.type === 'table');
  if (!table || table.type !== 'table') {
    throw Error('table');
  }
  const preview = createQueryComparisonPreview('error');
  const context = {
    displayInputs: (): DisplaySnapshot => preview.displayInputs.getSnapshot(),
    now: new Date('2026-10-30T12:00:00+08:00'),
  };
  const conditions = initialFilterValues(
    parsed.page.filters ?? [],
    context.now,
    context.displayInputs(),
  );
  const stream = orchestrate(
    parsed.page,
    preview.dataGateway,
    undefined,
    undefined,
    undefined,
    context,
  );
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    parsed.page,
    (): PageSnapshotStream => stream,
    (): void => {},
    {
      conditions: (): Map<string, FilterValue> => conditions,
      candidateContext: (): { now: Date; displayInputs: DisplaySnapshot } => ({
        now: context.now,
        displayInputs: context.displayInputs(),
      }),
    },
  );
  try {
    await vi.waitFor((): void =>
      expect(stream.captureRawSnapshots().get(table.data.main)?.status).toBe('error'),
    );
    controller.candidateBinding(table).oncandidateopen('customer', true);
    await vi.waitFor((): void =>
      expect(controller.candidateBinding(table).columnCandidates.customer?.totalCount).toBe(23),
    );
    expect(controller.candidateBinding(table).columnCandidates.customer.status).toBe('ready');
    expect(stream.captureRawSnapshots().get(table.data.main)?.status).toBe('error');
  } finally {
    controller.dispose();
    stop();
  }
});

it('preloads actual main-field IDs, including explicit bindings, without opening a filter', async (): Promise<void> => {
  const parsed = parsePage(fixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const candidateSections = parsed.page.sections.filter(
    (section): boolean =>
      section.id === 'candidate-table-section' || section.id === 'independent-table-section',
  );
  const page = { ...parsed.page, sections: candidateSections };
  const table = candidateSections
    .flatMap((section): Component[] => section.components)
    .find((component): component is TableComponent => component.type === 'table');
  if (!table || table.type !== 'table') {
    throw Error('table');
  }
  const column = table.props.columns.find(
    (value): boolean => 'field' in value && value.field === 'office',
  );
  if (!column || !('field' in column)) {
    throw Error('office');
  }
  column.field = { data: 'main', field: 'office' };
  const stream = orchestrate(page, {
    fetchData: async (): Promise<never> => {
      throw Error('inline must not query');
    },
  });
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    controller.candidateBinding(table).oncandidatepreloadvisible(true);
    await vi.waitFor((): void =>
      expect(controller.candidateBinding(table).columnCandidates.office?.totalCount).toBe(64),
    );
    expect(controller.candidateBinding(table).columnCandidates.office.status).toBe('ready');
  } finally {
    controller.dispose();
    stop();
  }
});

it('refreshes only affected candidates and isolates same-source table state', async (): Promise<void> => {
  const parsed = parsePage(fixture);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const candidateSections = parsed.page.sections.filter(
    (section): boolean =>
      section.id === 'candidate-table-section' || section.id === 'independent-table-section',
  );
  const page = { ...parsed.page, sections: candidateSections };
  const tables = candidateSections
    .flatMap((section): Component[] => section.components)
    .filter((component): component is TableComponent => component.type === 'table');
  const first = tables[0];
  const second = tables[1];
  if (first.type !== 'table' || second.type !== 'table') {
    throw Error('expected tables');
  }
  const stream = orchestrate(page, {
    fetchData: async (): Promise<never> => {
      throw Error('inline must not query');
    },
  });
  const stop = stream.subscribe((): void => {});
  const conditions = new Map<string, FilterValue>();
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
    { conditions: (): Map<string, FilterValue> => conditions },
  );
  try {
    controller.candidateBinding(first).oncandidateopen('office', true);
    const snapshot = (): ColumnCandidatesSnapshot =>
      controller.candidateBinding(first).columnCandidates.office;
    await vi.waitFor((): void => expect(snapshot()?.totalCount).toBe(64));
    const before = snapshot();
    controller.header(first, 'office', { mode: 'select', values: ['办事处64'] });
    controller.page(first, 3);
    controller.sort(first, [{ field: 'office', direction: 'desc' }]);
    conditions.set('unrelated', { type: 'dimension', dimension: 'unrelated', values: ['X'] });
    controller.syncCandidates();
    expect(snapshot()).toBe(before);
    controller.header(first, 'region', { mode: 'select', values: ['华北'] });
    controller.syncCandidates();
    await vi.waitFor((): void => expect(snapshot()?.totalCount).toBe(32));
    expect(controller.headers(first).office).toEqual({ mode: 'select', values: ['办事处64'] });
    expect(controller.headers(second)).toEqual({});
    expect(
      snapshot().candidates.every(
        (value): boolean => Number(String(value.value).slice(-2)) % 2 === 1,
      ),
    ).toBe(true);
  } finally {
    controller.dispose();
    stop();
  }
});

it('opens union candidates when ordinary member snapshots are intentionally absent', async (): Promise<void> => {
  const { default: document } = await import(
    '../../../../page/fixtures/contract-valid/paged-union-page.json'
  );
  const { createUnionPreview } = await import(
    '../../../../../apps/playground/fixtures/decision-opinion/union-gateway'
  );
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const table = page.sections[0].components[0];
  if (table.type !== 'table') {
    throw Error('table');
  }
  const stream = orchestrate(page, createUnionPreview({ generatedCount: 0 }).dataGateway);
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    controller.candidateBinding(table).oncandidateopen('businessType', true);
    await vi.waitFor((): void =>
      expect(controller.candidateBinding(table).columnCandidates.businessType?.totalCount).toBe(2),
    );
    expect(stream.captureRawSnapshots().has('contract')).toBe(false);
    expect(stream.captureRawSnapshots().has('commercial')).toBe(false);
  } finally {
    controller.dispose();
    stop();
  }
});

it('shows the existing notice area for union failures while retaining ordinary empty-state behavior', async (): Promise<void> => {
  const { default: document } = await import(
    '../../../../page/fixtures/contract-valid/paged-union-page.json'
  );
  const { componentDataNotices } = await import('../../src/component-dispatch/component-render');
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error('fixture');
  }
  const table = parsed.page.sections[0].components[0];
  if (table.type !== 'table') {
    throw Error('table');
  }
  const controller = createTableController(
    parsed.page,
    (): null => null,
    (): void => {},
  );
  const binding = controller.binding(table, { filterOptions: {}, oncellselect(): void {} });
  try {
    expect(
      componentDataNotices(
        table,
        { status: 'error', error: { code: 'DQE_TIMEOUT', message: 'failed' } },
        new Map(),
        binding,
      ),
    ).toEqual(['多来源数据加载失败，请刷新重试。']);
    expect(
      componentDataNotices(table, { status: 'empty', totalCount: 0 }, new Map(), binding),
    ).toEqual([]);
    expect(
      componentDataNotices(
        table,
        { status: 'error', error: { code: 'DQE_TIMEOUT', message: 'failed' } },
        new Map(),
      ),
    ).toEqual([]);
  } finally {
    controller.dispose();
  }
});
