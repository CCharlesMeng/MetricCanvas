import { describe, expect, it } from 'vitest';
import { iocHeaderDeclaration } from '@metriccanvas/page/internal';
import { parsePage } from '@metriccanvas/page';
import branches from '../../../../packages/page/fixtures/contract-valid/period-query-branches.json';
import modes from '../../../../packages/page/fixtures/contract-valid/time-modes-page.json';
import mixedFields from '../../../../packages/page/fixtures/contract-valid/query-mode-binding-branches-page.json';
import {
  dateBindingsForFilter,
  editDateQueryBindings,
  queryTime,
} from '../../src/lib/workbench/editing/report-date-bindings';
import fixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json';
import dashboardFixture from '../../../../packages/page/fixtures/compat/dashboard-period-filter.json';
import {
  type CanvasAuthoringDraft,
  createCanvasAuthoringDraft,
} from '../../src/lib/workbench/editing/document-edit';
import {
  dateBindingChoices,
  editReportDate,
} from '../../src/lib/workbench/editing/report-date-edit';
import { requireFixtureValue } from '../support/require-fixture-value';
function draft(): CanvasAuthoringDraft {
  const result = createCanvasAuthoringDraft(fixture);
  if (!result.ok) {
    throw Error(result.message);
  }
  return result.draft;
}
const locator = { sectionId: 'header', componentId: 'page-header' };
it('updates date bindings and placement atomically, then removes all owned references', (): void => {
  const before = draft();
  const original = structuredClone(before);
  const edited = editReportDate(before, locator, {
    filterId: 'period-filter',
    declaration: {
      id: 'period-filter',
      type: 'timePoint',
      granularity: 'month',
      required: true,
      default: '2026-04',
    },
    bindings: [
      { dataSourceId: 'sales', binding: { target: 'time', window: { kind: 'yearToDate' } } },
    ],
  });
  expect(before).toEqual(original);
  if (!edited.ok) {
    throw Error(edited.message);
  }
  expect(edited.ok).toBe(true);
  expect(edited.draft.pageDocument.filters).toMatchObject([
    { type: 'timePoint', default: '2026-04' },
  ]);
  const removed = editReportDate(edited.draft, locator, {
    filterId: 'period-filter',
    remove: true,
  });
  expect(removed.ok).toBe(true);
  if (!removed.ok) {
    throw Error(removed.message);
  }
  expect(JSON.stringify(removed.draft.pageDocument)).not.toContain('period-filter');
});
it('invalid range configuration preserves the entire canvas draft', (): void => {
  const before = draft();
  const original = structuredClone(before);
  const result = editReportDate(before, locator, {
    filterId: 'period-filter',
    declaration: {
      id: 'period-filter',
      type: 'timeRange',
      precision: 'month',
      required: true,
      default: { from: '2026-09', to: '2026-04' },
    },
    bindings: [{ dataSourceId: 'sales', binding: { target: 'time' } }],
  });
  expect(result.ok).toBe(false);
  expect(before).toEqual(original);
});
it('Dashboard page-level period editing does not need a report header and preserves query aggregation', (): void => {
  const result = createCanvasAuthoringDraft(dashboardFixture);
  if (!result.ok) {
    throw Error(result.message);
  }
  const edit = editReportDate(result.draft, null, {
    filterId: 'period-filter',
    declaration: {
      id: 'period-filter',
      type: 'timeRange',
      display: 'period',
      precision: 'date',
      required: true,
      default: { mode: 'quarter', value: '2026-Q4' },
    },
    bindings: [{ dataSourceId: 'sales', binding: { target: 'time' } }],
  });
  expect(edit.ok).toBe(true);
  if (!edit.ok) {
    throw Error(edit.message);
  }
  const parsed = parsePage(edit.draft.pageDocument);
  if (!parsed.ok) {
    throw Error('invalid');
  }
  const page = parsed.page;
  expect(page.filters?.[0]).toMatchObject({
    display: 'period',
    default: { mode: 'quarter', value: '2026-Q4' },
  });
  const sales = page.dataSources.sales.source;
  if (sales.type !== 'query') {
    throw Error('query');
  }
  expect(requireFixtureValue(sales.query.body, '销售查询体').dsl_list[0].filter).toMatchObject({
    time: { period: 'day', is_aggregate: false },
  });
  expect(page.iocHeader?.filterIds).toEqual(['period-filter']);
  expect(
    page.sections.some((s): boolean =>
      s.components.some(
        (c): c is Extract<typeof c, { type: 'reportHeader' }> => c.type === 'reportHeader',
      ),
    ),
  ).toBe(false);
  const removed = editReportDate(edit.draft, null, { filterId: 'period-filter', remove: true });
  expect(removed.ok).toBe(true);
  if (removed.ok) {
    expect(removed.draft.pageDocument.iocHeader).not.toHaveProperty('filterIds');
  }
});

it('component IOC date ownership is edited and removed at props without adding a root declaration', (): void => {
  const document: {
    schemaVersion: string;
    iocHeader?: typeof dashboardFixture.iocHeader;
    dashboardToolbar?: unknown;
    sections: Array<{ components: unknown[] }>;
  } = structuredClone(dashboardFixture);
  const props = document.iocHeader;
  delete document.iocHeader;
  delete document.dashboardToolbar;
  document.schemaVersion = '6.81';
  document.sections[0].components.unshift({
    id: 'component-header',
    type: 'iocHeader',
    layout: { span: 12 },
    props,
  });
  const before = createCanvasAuthoringDraft(document);
  if (!before.ok) {
    throw Error(before.message);
  }
  const edited = editReportDate(before.draft, null, {
    filterId: 'period-filter',
    declaration: {
      id: 'period-filter',
      type: 'timeRange',
      display: 'period',
      precision: 'date',
      required: true,
      default: { mode: 'quarter', value: '2026-Q4' },
    },
    bindings: [{ dataSourceId: 'sales', binding: { target: 'time' } }],
  });
  if (!edited.ok) {
    throw Error(edited.message);
  }
  const parsed = parsePage(edited.draft.pageDocument);
  if (!parsed.ok) {
    throw Error('invalid');
  }
  expect(iocHeaderDeclaration(parsed.page)?.filterIds).toEqual(['period-filter']);
  expect(edited.draft.pageDocument.iocHeader).toBeUndefined();
  const removed = editReportDate(edited.draft, null, { filterId: 'period-filter', remove: true });
  if (!removed.ok) {
    throw Error(removed.message);
  }
  expect(
    (removed.draft.pageDocument.sections as Array<{ components: unknown[] }>)[0].components[0],
  ).toMatchObject({
    type: 'iocHeader',
    props: expect.not.objectContaining({ filterIds: expect.anything() }),
  });
});

describe('日期目标和静态分支的编辑边界', (): void => {
  const window = { kind: 'yearToDate' } as const;
  const binding = { dataSourceId: 'sales', binding: { target: 'time' } } as const;
  const declaration = {
    id: 'period-filter',
    type: 'timePoint',
    granularity: 'month',
    required: true,
    default: '2026-05',
  } as const;

  it('区间只列同粒度查询时间，单点另列维度，周期模式带出已知聚合策略', (): void => {
    const before = draft();
    expect(dateBindingChoices(before, 'month', false, window)).toMatchObject([
      { id: 'sales:time', binding: { target: 'time', window } },
      {
        id: 'sales:entry',
        binding: { target: 'timePoint', queryField: 'entry', valueFormat: 'iso' },
      },
    ]);
    expect(dateBindingChoices(before, 'month', true, window)).toMatchObject([
      { id: 'sales:time', binding: { target: 'time' } },
    ]);
    expect(dateBindingChoices(before, 'date', true, window)).toEqual([]);
    expect(dateBindingChoices(before, 'date', true, window, true)).toMatchObject([
      { binding: { target: 'time', periodPolicy: { kind: 'fixed', period: 'month' } } },
    ]);
    expect(dateBindingChoices({ ...before, pageDocument: {} }, 'month', true, window)).toEqual([]);
  });

  it('不把缺失声明、重复来源、错误页头与无效基线写回草稿', (): void => {
    const before = draft();
    const original = structuredClone(before);
    const edit = { filterId: 'period-filter', declaration, bindings: [binding, binding] };
    expect(editReportDate(before, locator, edit)).toEqual({
      ok: false,
      message: '同一查询只能选择一个日期目标',
    });
    expect(editReportDate(before, locator, { filterId: 'period-filter' })).toMatchObject({
      ok: false,
    });
    expect(editReportDate(before, null, edit)).toMatchObject({
      ok: false,
      message: expect.stringContaining('Dashboard'),
    });
    expect(
      editReportDate(before, { sectionId: 'detail', componentId: 'sales-table' }, edit),
    ).toMatchObject({
      ok: false,
      message: '请选择报告页头',
    });
    expect(editReportDate({ ...before, canvasDocument: {} }, locator, edit)).toMatchObject({
      ok: false,
      message: '页面基线无效',
    });
    expect(before).toEqual(original);
  });

  it('禁止复用非日期标识，混合周期保留各分支原绑定', (): void => {
    const created = createCanvasAuthoringDraft(branches);
    if (!created.ok) {
      throw new Error(created.message);
    }
    const before = created.draft;
    expect(editReportDate(before, null, { filterId: 'route', remove: true })).toMatchObject({
      ok: false,
      message: '筛选器 ID 已被其他类型占用',
    });
    expect(dateBindingChoices(before, 'date', true, window, true)).toMatchObject([
      { id: 'query-day:time', binding: { target: 'time' } },
      { id: 'query-month:time', binding: { target: 'time' } },
    ]);
    const parsed = parsePage(before.pageDocument);
    if (!parsed.ok) {
      throw new Error('无法解析周期分支');
    }
    const sources = parsed.page.dataSources;
    expect(dateBindingsForFilter(sources, 'statistics-period')).toMatchObject([
      { key: 'query-day:time', mixed: true },
      { key: 'query-month:time', mixed: false },
    ]);
    expect(dateBindingsForFilter(sources, 'route')).toEqual([]);
    const source = sources['query-day'].source;
    if (source.type !== 'query') {
      throw new Error('应为查询来源');
    }
    const original = structuredClone(source.query);
    expect(
      editDateQueryBindings(source.query, 'statistics-period', { ...binding, preserve: true }),
    ).toBe(false);
    expect(source.query).toEqual(original);
    expect(editDateQueryBindings(source.query, 'statistics-period', undefined)).toBe(true);
    expect(editDateQueryBindings(source.query, 'statistics-period', undefined)).toBe(false);
  });

  it('时间模式只能整体迁移，其他静态分支可分别识别日期维度', (): void => {
    const result = createCanvasAuthoringDraft(modes);
    if (!result.ok) {
      throw new Error(result.message);
    }
    expect(dateBindingChoices(result.draft, 'month', false, window)).toMatchObject([
      { id: 'unbound:ioc_header_scope', binding: { target: 'timePoint' } },
    ]);
    expect(dateBindingChoices(result.draft, 'month', true, window, true)).toEqual([]);
    expect(editReportDate(result.draft, null, { filterId: 'period', remove: true })).toMatchObject({
      ok: false,
      message: expect.stringContaining('时间模式'),
    });
    const parsed = parsePage(mixedFields);
    if (!parsed.ok) {
      throw new Error('缺少混合筛选来源');
    }
    expect(dateBindingsForFilter(parsed.page.dataSources, 'point')).toMatchObject([
      { key: 'main:ioc_amount_project', mixed: false },
    ]);
    expect(dateBindingsForFilter(parsed.page.dataSources, 'amount')).toEqual([]);
  });

  it('改为动态周期时仅删除已接管的时间声明，保留聚合开关', (): void => {
    const parsed = parsePage(fixture);
    if (!parsed.ok) {
      throw new Error('缺少查询来源');
    }
    const source = parsed.page.dataSources.sales.source;
    if (source.type !== 'query') {
      throw new Error('应为查询来源');
    }
    const query = structuredClone(source.query);
    const time = queryTime(query);
    if (!time) {
      throw new Error('缺少时间配置');
    }
    Object.assign(time, { start: '2026-01', end: '2026-03' });
    const target = { target: 'time', periodPolicy: { kind: 'fixed', period: 'month' } } as const;
    expect(
      editDateQueryBindings(query, 'period-filter', { dataSourceId: 'sales', binding: target }),
    ).toBe(true);
    expect(queryTime(query)).toEqual({ is_aggregate: false });
    expect(queryTime(source.query)).toEqual({ period: 'month', is_aggregate: false });
  });
});
