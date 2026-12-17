import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { DataGateway } from '@metriccanvas/engine';
import { buildCompositeMetadata } from '../../src/lib/workbench/data-studio/data-source-composite';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { validate } from '@metriccanvas/page';
import reportFixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json';
import type { DataContextSnapshot } from '../../src/lib/integration/contract';
import {
  extractPageDataContext,
  findCatalogCandidate,
  resolveDataContextCatalog,
} from '../../src/lib/workbench/data-studio/data-source-context';
import {
  addDimensionToDataSource,
  addFormulaColumn,
  addMetricToDataSource,
  addObjectFieldToDataSource,
  removeDimensionFromDataSource,
  removeFormulaColumn,
  removeMetricFromDataSource,
  removeObjectFieldFromDataSource,
  removeDataSourceFilterCondition,
  updateDataSourceSort,
  upsertDataSourceFilterCondition,
} from '../../src/lib/workbench/data-studio/data-source-mutations';
import {
  componentDataSlots,
  detachDataSourceForComponent,
  inspectDataSource,
  renameDataSourceFieldLabel,
  toggleDataSourceFilterBinding,
} from '../../src/lib/workbench/data-studio/data-source-studio';
import {
  formatDataPreviewError,
  verifyCandidateDraftWithGateway,
} from '../../src/lib/workbench/data-studio/data-source-verify';
import {
  createCanvasAuthoringDraft,
  type CanvasAuthoringDraft,
  type DocumentEditResult,
} from '../../src/lib/workbench/editing/document-edit';
import { requireFixtureValue } from '../support/require-fixture-value';

it('合并成员筛选绑定时保留与对象属性同名的键并优先选择首个成员', (): void => {
  const source = {
    type: 'pagedUnion',
    members: { first: { source: 'a' }, second: { source: 'b' } },
  };
  const first = Object.fromEntries(['constructor', '__proto__', 'region'].map(
    (key): [string, string] => [key, 'first'],
  ));
  const document = {
    dataSources: {
      a: { source: { query: { filterBindings: first } } },
      b: { source: { query: { filterBindings: { region: 'second' } } } },
    },
  };
  const { effectiveBindings } = buildCompositeMetadata(document, source, source.type, []);
  expect(Object.entries(effectiveBindings)).toEqual(Object.entries(first));
});

type StudioQuerySources<Step = { filter: { dims?: unknown; time?: unknown; fields?: unknown } }> = Record<
  string,
  {
    source: {
      query: {
        body: { dsl_list: Step[] };
      };
    };
  }
>;

const COMMERCIAL_OVERVIEW_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
);
const COMMERCIAL_DETAILS_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/business-decision-all-details.json',
);

describe('data-source-studio (component-agnostic data inspection & isolation)', (): void => {
  it('distinguishes metric tables vs object tables accurately', (): void => {
    const overview: Record<string, unknown> = JSON.parse(
      readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'),
    );
    const metricInfo = inspectDataSource(overview, 'regions');
    expect(metricInfo?.kind).toBe('metric');
    expect(metricInfo?.kindLabel).toBe('指标表');
    expect(metricInfo?.dimensions).toContain('地区部');
    expect(metricInfo?.metrics.length).toBeGreaterThan(0);
    expect(metricInfo?.computeSteps.length).toBeGreaterThan(0);
    expect(metricInfo?.consumers.length).toBeGreaterThan(1);

    const details: Record<string, unknown> = JSON.parse(
      readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'),
    );
    const objectInfo = inspectDataSource(details, 'decision-details');
    expect(objectInfo?.kind).toBe('object');
    expect(objectInfo?.kindLabel).toBe('对象表');
    expect(objectInfo?.objectType).toBe('Business/Commercial Review Decision Details');
    expect(objectInfo?.objectFields).toContain('项目名称');

    const compositeInfo = inspectDataSource(details, 'decision-overview');
    expect(compositeInfo?.kind).toBe('composite');
    expect(compositeInfo?.kindLabel).toBe('多表关联');
    expect(compositeInfo?.compositeMembers.map((m): string => m.sourceId)).toEqual([
      'decision-details',
      'business-basic',
    ]);
    expect(compositeInfo?.compositeMembers[0].roleLabel).toBe('主表');
    expect(compositeInfo?.compositeMembers[0].joinKey).toBe('商务ID');
    expect(compositeInfo?.filterLinks.some((f): boolean => f.enabled)).toBe(true);
    expect(compositeInfo?.fields.every((f): boolean => !f.isComputed)).toBe(true);
  });

  it('lists multi-slot data bindings with shared consumers and detaches cleanly into an isolated copy', (): void => {
    const overview: {
      sections: Array<{
        id: string;
        components: Array<{ id: string; data?: Record<string, string> }>;
      }>;
    } = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const tableLocator = { sectionId: 'overview-content', componentId: 'global-overview-table' };
    const tableSlots = componentDataSlots(created.draft, tableLocator);
    expect(tableSlots.map((s): string => s.slot)).toContain('main');
    expect(tableSlots[0].dataSourceId).toBe('regions');
    expect(tableSlots[0].sharedWith.length).toBeGreaterThan(0);

    // Multi-slot binding (e.g. table with main + pinned) lists every bound slot cleanly.
    const multiDoc = structuredClone(overview);
    const overviewSection = requireFixtureValue(
      multiDoc.sections.find((section): boolean => section.id === tableLocator.sectionId),
      '概览内容分区',
    );
    const overviewTable = requireFixtureValue(
      overviewSection.components.find(
        (component): boolean => component.id === tableLocator.componentId,
      ),
      '概览表格',
    );
    overviewTable.data = { main: 'regions', pinned: 'regions' };
    const multiCreated = createCanvasAuthoringDraft(multiDoc);
    expect(multiCreated.ok).toBe(true);
    if (!multiCreated.ok) {
      return;
    }
    expect(componentDataSlots(multiCreated.draft, tableLocator).map((s): string => s.slot)).toEqual(
      ['main', 'pinned'],
    );

    const detached = detachDataSourceForComponent(created.draft, tableLocator, 'main');
    expect(detached.result.ok).toBe(true);
    if (!detached.result.ok || !detached.newDataSourceId) {
      return;
    }
    const afterSlots = componentDataSlots(detached.result.draft, tableLocator);
    expect(afterSlots[0].dataSourceId).toBe(detached.newDataSourceId);
    expect(afterSlots[0].sharedWith).toEqual([]);
  });

  it('toggles filter bindings cleanly (keeping document minimal) and renames field labels', (): void => {
    const overview: unknown = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const off = toggleDataSourceFilterBinding(created.draft, 'regions', 'mtime', false);
    expect(off.ok).toBe(true);
    if (!off.ok) {
      return;
    }
    const offInfo = inspectDataSource(off.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(offInfo?.filterLinks.find((f): boolean => f.filterId === 'mtime')?.enabled).toBe(false);

    const renamed = renameDataSourceFieldLabel(off.draft, 'regions', 'discount', '净商务折扣率');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) {
      return;
    }
    const renamedInfo = inspectDataSource(
      renamed.draft.pageDocument as Record<string, unknown>,
      'regions',
    );
    expect(renamedInfo?.fields.find((f): boolean => f.fieldId === 'discount')?.label).toBe(
      '净商务折扣率',
    );
  });

  function verifyMetricFilterAndSortEdits(
    initialDraft: Parameters<typeof addMetricToDataSource>[0],
  ): Parameters<typeof addMetricToDataSource>[0] | null {
    // Add & remove a metric
    const addedMetric = addMetricToDataSource(initialDraft, 'regions', {
      queryField: '合同总数',
      label: '合同总数',
      type: 'number',
      role: 'measure',
    });
    expect(addedMetric.ok).toBe(true);
    if (!addedMetric.ok) {
      return null;
    }
    expect(validate(addedMetric.draft.pageDocument)).toEqual([]);
    const afterAddInfo = inspectDataSource(
      addedMetric.draft.pageDocument as Record<string, unknown>,
      'regions',
    );
    expect(afterAddInfo?.metrics).toContain('合同总数');

    // Add & edit & remove fixed filter condition
    const addedFilter = upsertDataSourceFilterCondition(addedMetric.draft, 'regions', null, {
      fieldName: '决策业务类型',
      operator: '=',
      values: ['商务', '合同'],
    });
    expect(addedFilter.ok).toBe(true);
    if (!addedFilter.ok) {
      return null;
    }
    const withFilterInfo = inspectDataSource(
      addedFilter.draft.pageDocument as Record<string, unknown>,
      'regions',
    );
    expect(withFilterInfo?.filterItems).toHaveLength(1);
    expect(withFilterInfo?.filterItems[0].values).toEqual(['商务', '合同']);

    // Update sort to the newly added metric, then remove metric -> sort cleans up automatically
    const sorted = updateDataSourceSort(addedFilter.draft, 'regions', {
      field: '合同总数',
      direction: 'desc',
    });
    expect(sorted.ok).toBe(true);
    if (!sorted.ok) {
      return null;
    }
    expect(
      inspectDataSource(sorted.draft.pageDocument as Record<string, unknown>, 'regions')?.sortConfig,
    ).toEqual({
      field: '合同总数',
      direction: 'desc',
      limit: undefined,
    });
    // Complete-scope source cleanly refuses row truncation limit
    const limitBlocked = updateDataSourceSort(sorted.draft, 'regions', { limit: 20 });
    expect(limitBlocked.ok).toBe(false);

    const removedMetric = removeMetricFromDataSource(sorted.draft, 'regions', '合同总数');
    expect(removedMetric.ok).toBe(true);
    if (!removedMetric.ok) {
      return null;
    }
    expect(validate(removedMetric.draft.pageDocument)).toEqual([]);
    const afterRemoveInfo = inspectDataSource(
      removedMetric.draft.pageDocument as Record<string, unknown>,
      'regions',
    );
    expect(afterRemoveInfo?.metrics).not.toContain('合同总数');
    expect(afterRemoveInfo?.fields.some((f): boolean => f.queryField === '合同总数')).toBe(false);
    expect(afterRemoveInfo?.sortConfig.field).toBe('');
    return removedMetric.draft;
  }

  it('edits metric table metrics, dimensions, fixed filters, and sort cleanly while keeping time page-scoped', (): void => {
    const overview: unknown = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const beforeTime = (created.draft.pageDocument.dataSources as StudioQuerySources).regions.source
      .query.body.dsl_list[0].filter.time;

    const afterMetricFlow = verifyMetricFilterAndSortEdits(created.draft);
    if (!afterMetricFlow) {
      return;
    }

    // Add & remove dimension
    const addedDim = addDimensionToDataSource(afterMetricFlow, 'regions', {
      queryField: '代表处',
      label: '代表处',
    });
    expect(addedDim.ok).toBe(true);
    if (!addedDim.ok) {
      return;
    }
    const removedDim = removeDimensionFromDataSource(addedDim.draft, 'regions', '代表处');
    expect(removedDim.ok).toBe(true);
    if (!removedDim.ok) {
      return;
    }

    // Remove fixed filter condition
    const removedFilter = removeDataSourceFilterCondition(removedDim.draft, 'regions', 0);
    expect(removedFilter.ok).toBe(true);
    if (!removedFilter.ok) {
      return;
    }
    expect(
      inspectDataSource(removedFilter.draft.pageDocument as Record<string, unknown>, 'regions')
        ?.filterItems,
    ).toEqual([]);

    // Time granularity untouched (follows page)
    const afterTime = (removedFilter.draft.pageDocument.dataSources as StudioQuerySources).regions
      .source.query.body.dsl_list[0].filter.time;
    expect(afterTime).toEqual(beforeTime);
  });

  it('edits object table output_fields, filter.fields, and order cleanly without touching filter.dims/time', (): void => {
    const details: unknown = JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(details);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const added = addObjectFieldToDataSource(created.draft, 'decision-details', {
      queryField: '合同编号',
      label: '合同编号',
      type: 'string',
      role: 'dimension',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) {
      return;
    }
    expect(validate(added.draft.pageDocument)).toEqual([]);

    const filtered = upsertDataSourceFilterCondition(added.draft, 'decision-details', null, {
      fieldName: '地区部',
      operator: '=',
      values: ['中国区'],
    });
    expect(filtered.ok).toBe(true);
    if (!filtered.ok) {
      return;
    }
    const dsl = (filtered.draft.pageDocument.dataSources as StudioQuerySources)['decision-details']
      .source.query.body.dsl_list[0];
    expect(dsl.filter.dims).toBeUndefined();
    expect(dsl.filter.time).toBeUndefined();
    expect(dsl.filter.fields).toEqual([
      { field_name: '地区部', operator: '=', value_list: ['中国区'] },
    ]);

    const removed = removeObjectFieldFromDataSource(filtered.draft, 'decision-details', '合同编号');
    expect(removed.ok).toBe(true);
    if (!removed.ok) {
      return;
    }
    expect(validate(removed.draft.pageDocument)).toEqual([]);
    expect(
      inspectDataSource(removed.draft.pageDocument as Record<string, unknown>, 'decision-details')
        ?.objectFields,
    ).not.toContain('合同编号');
  });

  it('adds and removes delta, ratio, and sumFields formula columns cleanly', (): void => {
    const overview: unknown = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const withDelta = addFormulaColumn(created.draft, 'regions', {
      op: 'delta',
      leftFieldId: 'settlement-rate',
      rightFieldId: 'calc-rate',
      label: '测试毛利差值',
      format: 'points',
    });
    expect(withDelta.ok).toBe(true);
    if (!withDelta.ok) {
      return;
    }
    expect(validate(withDelta.draft.pageDocument)).toEqual([]);

    const withRatio = addFormulaColumn(withDelta.draft, 'regions', {
      op: 'ratio',
      leftFieldId: 'closed-count',
      rightFieldId: 'task-count',
      label: '测试闭环占比',
      format: 'percent',
    });
    expect(withRatio.ok).toBe(true);
    if (!withRatio.ok) {
      return;
    }
    expect(validate(withRatio.draft.pageDocument)).toEqual([]);

    const withSum = addFormulaColumn(withRatio.draft, 'regions', {
      op: 'sumFields',
      leftFieldId: 'closed-count',
      rightFieldId: 'task-count',
      label: '任务总计',
      format: 'integer',
    });
    expect(withSum.ok).toBe(true);
    if (!withSum.ok) {
      return;
    }
    expect(validate(withSum.draft.pageDocument)).toEqual([]);

    const summary = requireFixtureValue(
      inspectDataSource(withSum.draft.pageDocument as Record<string, unknown>, 'regions'),
      '添加合计列后的数据源',
    );
    const addedSum = summary.formulaItems.find((item): boolean => item.outputLabel === '任务总计');
    expect(addedSum?.op).toBe('sumFields');

    // Remove the newly added formula column -> removes both operator and field definition
    const removed = removeFormulaColumn(
      withSum.draft,
      'regions',
      requireFixtureValue(addedSum, '合计列').computeIndex,
    );
    expect(removed.ok).toBe(true);
    if (!removed.ok) {
      return;
    }
    expect(validate(removed.draft.pageDocument)).toEqual([]);
    const afterRemove = requireFixtureValue(
      inspectDataSource(removed.draft.pageDocument as Record<string, unknown>, 'regions'),
      '删除合计列后的数据源',
    );
    expect(afterRemove.formulaItems.some((item): boolean => item.outputLabel === '任务总计')).toBe(
      false,
    );
    expect(
      afterRemove.fields.some(
        (f): boolean => f.fieldId === requireFixtureValue(addedSum, '已添加的合计列').outputFieldId,
      ),
    ).toBe(false);
  });

  it('resolves read-only dataContext port with local fallback and verifies manual entries via real dataGateway', async (): Promise<void> => {
    const overview: unknown = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    // 1. Portal read-only context port takes precedence without mutating page document
    const pageSnapshotBefore = JSON.stringify(created.draft.pageDocument);
    const fromPortal = await resolveDataContextCatalog({
      document: created.draft.pageDocument as Record<string, unknown>,
      kind: 'metric',
      dataContextPort: {
        read: async (): Promise<{
          metrics: Array<{ queryField: string; label: string; type: 'number'; role: 'measure' }>;
          dimensions: Array<{
            queryField: string;
            label: string;
            type: 'string';
            role: 'dimension';
          }>;
        }> => ({
          metrics: [
            { queryField: '签约毛利额', label: '签约毛利额', type: 'number', role: 'measure' },
          ],
          dimensions: [
            { queryField: '产品线', label: '产品线', type: 'string', role: 'dimension' },
          ],
        }),
      },
    });
    expect(fromPortal.source).toBe('portal');
    expect(fromPortal.metrics.some((m): boolean => m.queryField === '签约毛利额')).toBe(true);
    expect(fromPortal.dimensions.some((d): boolean => d.queryField === '产品线')).toBe(true);
    expect(JSON.stringify(created.draft.pageDocument)).toBe(pageSnapshotBefore);

    // 2. Local fallback extracts items from current page + local preview snapshot
    const pageOnly = extractPageDataContext(created.draft.pageDocument as Record<string, unknown>);
    expect(pageOnly.metrics?.length).toBeGreaterThan(0);
    const fromFallback = await resolveDataContextCatalog({
      document: created.draft.pageDocument as Record<string, unknown>,
      kind: 'metric',
    });
    expect(fromFallback.source).toBe('page-and-local');
    expect(fromFallback.metrics.length).toBeGreaterThan(0);

    // 3. Out-of-catalog manual metric verified through real dataGateway
    const candidate = addMetricToDataSource(created.draft, 'discount-card-summary', {
      queryField: '自定义验真指标',
      label: '自定义验真指标',
    });
    expect(candidate.ok).toBe(true);
    if (!candidate.ok) {
      return;
    }

    const okGateway: DataGateway = {
      fetchData: async (query): ReturnType<DataGateway['fetchData']> => {
        const entries = Object.entries(query.fieldMappings).map(
          ([fieldId, def]): Array<string | number> => [
            fieldId,
            def.role === 'measure' ? 12.5 : '中国区',
          ],
        );
        return { rows: [Object.fromEntries(entries)], totalCount: 1 };
      },
    };
    const passRes = await verifyCandidateDraftWithGateway(
      candidate.draft,
      'discount-card-summary',
      '自定义验真指标',
      okGateway,
      new AbortController().signal,
    );
    expect(passRes.ok).toBe(true);

    const failGateway: DataGateway = {
      fetchData: async (): Promise<never> => {
        throw new Error('未知指标：自定义验真指标');
      },
    };
    const failRes = await verifyCandidateDraftWithGateway(
      candidate.draft,
      'discount-card-summary',
      '自定义验真指标',
      failGateway,
      new AbortController().signal,
    );
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) {
      expect(failRes.message).toContain('未写入页面');
      expect(failRes.message).toContain('公式列');
      expect(failRes.suggestFormula).toBe(true);
    }

    const authFailGateway: DataGateway = {
      fetchData: async (): Promise<never> => {
        throw new DqeGatewayError('DQE_AUTH_REQUIRED', '需要登录后才能执行查询(401)');
      },
    };
    const authRes = await verifyCandidateDraftWithGateway(
      candidate.draft,
      'discount-card-summary',
      '自定义验真指标',
      authFailGateway,
      new AbortController().signal,
    );
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.message).toContain('401');
      expect(authRes.message).not.toContain('公式列');
      expect(authRes.suggestFormula).toBe(false);
    }
  });
});

describe('对象字段目录按自有类型名隔离', (): void => {
  it.each(['constructor', '__proto__', 'toString', 'project'])(
    '提取并合并类型 %s 的真实字段',
    async (objectType): Promise<void> => {
      const doc: {
        dataSources: StudioQuerySources<{ object_type: string }>;
      } = JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'));
      doc.dataSources['decision-details'].source.query.body.dsl_list[0].object_type = objectType;
      expect(validate(doc)).toEqual([]);
      const snapshot = extractPageDataContext(doc);
      expect(Object.hasOwn(snapshot.objectFieldsByType ?? {}, objectType)).toBe(true);
      expect(snapshot.objectFieldsByType?.[objectType]).toContainEqual(
        expect.objectContaining({ queryField: '项目名称' }),
      );

      const field = { queryField: '项目名称', label: '项目全称' };
      const portal = { objectFieldsByType: { [objectType]: [field] } };
      const result = await resolveDataContextCatalog({
        document: doc,
        kind: 'object',
        objectType,
        dataContextPort: { read: (): DataContextSnapshot => portal },
      });
      expect(result.objectFields[0]).toEqual(field);
      expect(result.objectFields).toContainEqual(expect.objectContaining({ queryField: '商务ID' }));
      expect(portal.objectFieldsByType[objectType]).toEqual([field]);
    },
  );

  it.each(['constructor', '__proto__', 'toString', ''])(
    '未声明类型 "%s" 时不从原型或空键读取',
    async (objectType): Promise<void> => {
      const input = { document: {}, kind: 'object' as const, objectType };
      const snapshot = { objectFieldsByType: { '': [{ queryField: '空键' }] } };
      const fromPortal = await resolveDataContextCatalog({
        ...input,
        dataContextPort: { read: (): DataContextSnapshot => snapshot },
      });
      expect(fromPortal.objectFields).toEqual([]);
      vi.stubGlobal('window', { __METRICCANVAS_DATA_CONTEXT__: snapshot });
      try {
        const local = await resolveDataContextCatalog(input);
        expect(local.objectFields).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

function requireDataDraft(result: DocumentEditResult): CanvasAuthoringDraft {
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.draft;
}

describe('数据源编辑对草稿和正式页面的约束', (): void => {
  const draft = requireDataDraft(createCanvasAuthoringDraft(reportFixture));
  const overview = requireDataDraft(
    createCanvasAuthoringDraft(JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'))),
  );
  const details = requireDataDraft(
    createCanvasAuthoringDraft(JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'))),
  );
  const formula = {
    op: 'ratio',
    leftFieldId: 'amount',
    rightFieldId: 'amount',
    label: '占比',
  } as const;

  it.each([
    ['指标名称', addMetricToDataSource, removeMetricFromDataSource, 'amount'],
    ['维度名称', addDimensionToDataSource, removeDimensionFromDataSource, 'entry'],
    ['明细列名称', addObjectFieldToDataSource, removeObjectFieldFromDataSource, '项目名称'],
  ] as const)('拒绝空白、重复和错误来源的%s，保留原稿', (label, add, remove, field): void => {
    const isObject = field === '项目名称';
    const source = isObject ? details : draft;
    const id = isObject ? 'decision-details' : 'sales';
    const original = structuredClone(source);
    expect(add(source, id, { queryField: '  ' })).toEqual({
      ok: false,
      message: expect.stringContaining(label),
    });
    expect(add(source, id, { queryField: field })).toEqual({
      ok: false,
      message: expect.stringContaining('已在列表'),
    });
    expect(add(source, 'missing', { queryField: field })).toEqual({
      ok: false,
      message: expect.stringContaining('仅'),
    });
    expect(remove(source, 'missing', field)).toEqual({
      ok: false,
      message: expect.stringContaining('仅'),
    });
    expect(source).toEqual(original);
  });

  it('不能移除最后一个指标、未声明的列或计算依赖', (): void => {
    expect(removeMetricFromDataSource(draft, 'sales', 'amount')).toMatchObject({
      ok: false,
      message: expect.stringContaining('保留'),
    });
    expect(removeMetricFromDataSource(overview, 'regions', 'missing')).toMatchObject({
      ok: false,
      message: expect.stringContaining('未找到'),
    });
    expect(removeDimensionFromDataSource(draft, 'sales', 'missing')).toMatchObject({
      ok: false,
      message: expect.stringContaining('未找到'),
    });
    expect(removeObjectFieldFromDataSource(details, 'decision-details', 'missing')).toMatchObject({
      ok: false,
      message: expect.stringContaining('未找到'),
    });
    const usage = { ok: false, message: expect.stringContaining('关联计算') };
    expect(
      removeMetricFromDataSource(overview, 'regions', '决策闭环任务总数(投标-商务-合同)'),
    ).toMatchObject(usage);
    expect(removeDimensionFromDataSource(overview, 'regions', '地区部')).toMatchObject(usage);
    expect(removeDimensionFromDataSource(draft, 'sales', 'entry')).toMatchObject({
      ok: false,
      message: expect.stringContaining('经营明细'),
    });
  });

  it('字段标识冲突时递增，删除后同时清理排序，不影响原始上限', (): void => {
    const first = requireDataDraft(addMetricToDataSource(draft, 'sales', { queryField: 'AMOUNT' }));
    const second = requireDataDraft(
      addMetricToDataSource(first, 'sales', { queryField: 'Amount!' }),
    );
    const summary = inspectDataSource(second.pageDocument, 'sales');
    expect(summary?.fields.slice(-2)).toMatchObject([
      { fieldId: 'amount-2' },
      { fieldId: 'amount-3' },
    ]);
    const sorted = requireDataDraft(updateDataSourceSort(second, 'sales', { field: 'Amount!' }));
    expect(inspectDataSource(sorted.pageDocument, 'sales')?.sortConfig).toEqual({
      field: 'Amount!',
      direction: 'desc',
      limit: 10,
    });
    const removed = requireDataDraft(removeMetricFromDataSource(sorted, 'sales', 'Amount!'));
    expect(inspectDataSource(removed.pageDocument, 'sales')?.sortConfig).toMatchObject({
      field: '',
      limit: 10,
    });
    expect(draft.pageDocument).toEqual(reportFixture);
  });

  it('固定过滤条件须有字段和值，不能覆盖无对应查询的来源', (): void => {
    const input = { fieldName: 'entry', operator: '=' as const, values: ['甲'] };
    expect(
      upsertDataSourceFilterCondition(draft, 'sales', null, { ...input, fieldName: ' ' }),
    ).toMatchObject({ ok: false });
    expect(
      upsertDataSourceFilterCondition(draft, 'sales', null, { ...input, values: [' '] }),
    ).toMatchObject({ ok: false });
    expect(upsertDataSourceFilterCondition(draft, 'missing', null, input)).toMatchObject({
      ok: false,
    });
    expect(removeDataSourceFilterCondition(draft, 'missing', 0)).toMatchObject({ ok: false });
    expect(removeDataSourceFilterCondition(draft, 'sales', 0)).toMatchObject({ ok: false });
    const added = requireDataDraft(upsertDataSourceFilterCondition(draft, 'sales', null, input));
    const replaced = requireDataDraft(
      upsertDataSourceFilterCondition(added, 'sales', 0, { ...input, values: [' 乙 '] }),
    );
    expect(inspectDataSource(replaced.pageDocument, 'sales')?.filterConditions).toEqual([
      'entry = 乙',
    ]);
    expect(inspectDataSource(added.pageDocument, 'sales')?.filterConditions).toEqual([
      'entry = 甲',
    ]);
  });

  it('完整结果禁止局部截断，查询分页可改排序但须保留上限', (): void => {
    expect(updateDataSourceSort(draft, 'missing', { direction: 'asc' })).toMatchObject({
      ok: false,
    });
    expect(updateDataSourceSort(overview, 'regions', { limit: 1 })).toMatchObject({
      ok: false,
      message: expect.stringContaining('不支持单独截断'),
    });
    const asc = requireDataDraft(
      updateDataSourceSort(draft, 'sales', { field: 'amount', direction: 'asc' }),
    );
    const changed = requireDataDraft(
      updateDataSourceSort(asc, 'sales', { field: 'entry', limit: 9.5 }),
    );
    expect(inspectDataSource(changed.pageDocument, 'sales')?.sortConfig).toEqual({
      field: 'entry',
      direction: 'asc',
      limit: 9,
    });
    const cleared = requireDataDraft(updateDataSourceSort(changed, 'sales', { field: '  ' }));
    expect(inspectDataSource(cleared.pageDocument, 'sales')?.sortConfig).toEqual({
      field: '',
      direction: 'desc',
      limit: 9,
    });
    expect(updateDataSourceSort(changed, 'sales', { limit: null })).toMatchObject({
      ok: false,
      message: expect.stringContaining('查询分页要求'),
    });
  });

  it('公式列保留依赖关系，删除最后一步时清除空计算清单', (): void => {
    const current = requireDataDraft(
      createCanvasAuthoringDraft({ ...reportFixture, schemaVersion: '6.113' }),
    );
    const ratio = requireDataDraft(addFormulaColumn(current, 'sales', formula));
    const delta = requireDataDraft(
      addFormulaColumn(ratio, 'sales', {
        ...formula,
        op: 'delta',
        label: '变化量',
        format: 'integer',
        leftFieldId: 'formula',
      }),
    );
    expect(inspectDataSource(delta.pageDocument, 'sales')?.fields.slice(-2)).toMatchObject([
      { fieldId: 'formula', isComputed: true },
      { fieldId: 'formula-2', isComputed: true },
    ]);
    expect(removeFormulaColumn(delta, 'sales', 0)).toMatchObject({
      ok: false,
      message: expect.stringContaining('公式列'),
    });
    const last = requireDataDraft(removeFormulaColumn(delta, 'sales', 1));
    expect(last.pageDocument).toEqual(ratio.pageDocument);
    expect(requireDataDraft(removeFormulaColumn(last, 'sales', 0)).pageDocument).toEqual(
      current.pageDocument,
    );
  });

  it('公式编辑拒绝无效输入和非公式步骤', (): void => {
    expect(addFormulaColumn(draft, 'sales', { ...formula, label: ' ' })).toMatchObject({
      ok: false,
    });
    expect(addFormulaColumn(draft, 'missing', formula)).toMatchObject({ ok: false });
    expect(addFormulaColumn(draft, 'sales', { ...formula, rightFieldId: 'missing' })).toMatchObject(
      { ok: false },
    );
    expect(
      addFormulaColumn(draft, 'sales', { ...formula, op: 'sumFields', rightFieldId: 'entry' }),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining('类型与单位'),
    });
    expect(removeFormulaColumn(overview, 'regions', 0)).toMatchObject({
      ok: false,
      message: expect.stringContaining('仅支持'),
    });
    expect(removeFormulaColumn(draft, 'sales', 0)).toMatchObject({
      ok: false,
      message: expect.stringContaining('未找到'),
    });
  });

  it('失效的组件、槽、筛选器及列引用不可写入', (): void => {
    const absent = { sectionId: 'detail', componentId: 'removed' };
    expect(componentDataSlots(draft, absent)).toEqual([]);
    expect(componentDataSlots(draft, null)).toEqual([]);
    expect(detachDataSourceForComponent(draft, absent, 'main').result).toMatchObject({ ok: false });
    expect(toggleDataSourceFilterBinding(draft, 'missing', 'period-filter', false)).toMatchObject({
      ok: false,
    });
    expect(toggleDataSourceFilterBinding(draft, 'sales', 'missing', true)).toMatchObject({
      ok: false,
    });
    expect(renameDataSourceFieldLabel(draft, 'sales', 'missing', '项目')).toMatchObject({
      ok: false,
    });
    const renamed = requireDataDraft(renameDataSourceFieldLabel(draft, 'sales', 'entry', '项目'));
    expect(
      requireDataDraft(renameDataSourceFieldLabel(renamed, 'sales', 'entry', '  ')).pageDocument,
    ).toEqual(draft.pageDocument);
    expect(inspectDataSource(draft.canvasDocument, 'missing')).toBeNull();
  });
});

describe('数据源检查器在草稿不完整时保留已知信息', (): void => {
  const source = (dsl: object, filterBindings = {}): object => ({
    source: { type: 'query', query: { body: { dsl_list: [dsl] }, filterBindings } },
  });

  it('合并来源保留各成员列、排序、层级绑定和首个同名绑定', (): void => {
    const metrics = source({ output_metrics: ['收入'] }, { region: { levelQueryFields: {} } });
    const details = source(
      { query_type: 'object' },
      { region: { queryField: '地区' }, team: { target: 'other' } },
    );
    const members = {
      a: { source: 'metrics', projection: { income: 'revenue', legacy: 'old' } },
      b: { source: 'details', projection: { income: 'amount' } },
      removed: { source: 'missing' },
    };
    const ordering: { default: Array<{ field: string; direction: string }> } = {
      default: [{ field: 'income', direction: 'asc' }],
    };
    const combined = {
      fields: { income: { label: '收入' } },
      source: { type: 'pagedUnion', members, ordering, pagination: { pageSize: 12 } },
    };
    const filters = [{ id: 'region' }, { id: 'team' }, { id: 'extra' }];
    const page = { dataSources: { combined, metrics, details }, filters };
    expect(inspectDataSource(page, 'combined')).toMatchObject({
      kindLabel: '多表合并',
      compositePageSize: 12,
      compositeOrdering: '收入（从低到高）',
      fields: [{ fieldId: 'income', originLabel: '多表合并列' }],
      compositeMembers: [
        { roleLabel: '合并来源', kind: 'metric', columnLabels: ['收入', 'legacy'] },
        { kind: 'object', columnLabels: ['收入'] },
        { sourceId: 'missing', columnLabels: [], fieldCount: 0 },
      ],
      filterLinks: [
        { targetDescription: '按区域层级联动' },
        { targetDescription: '已绑定' },
        { targetDescription: '未绑定' },
      ],
    });
    expect(
      inspectDataSource({ dataSources: { empty: { source: { type: 'pagedJoin' } } } }, 'empty'),
    ).toMatchObject({
      compositeMembers: [],
      compositeOrdering: undefined,
      compositePageSize: undefined,
    });
  });

  it('固定过滤保留原序号，参数引用不当作字面值', (): void => {
    const dims = [
      null,
      {},
      { name: '地区', value: '华东' },
      { dim_name: '客户', dim_value_list: { param: 'client' } },
    ];
    const metric = source({ filter: { dims } });
    const result = inspectDataSource({ dataSources: { metric } }, 'metric');
    expect(result?.filterItems).toMatchObject([
      { index: 2, values: ['华东'], summary: '地区 = 华东' },
      { index: 3, values: [], isParamRef: true, summary: '客户（联动参数）' },
    ]);
    const object = source({
      query_type: 'object',
      filter: { fields: [{ field_name: '项目', operator: 'like' }] },
    });
    expect(inspectDataSource({ dataSources: { object } }, 'object')?.filterItems).toMatchObject([
      { fieldName: '项目', operator: 'like', values: [] },
    ]);
  });

  it('草稿中空白计算步骤不挪动后续公式的位置，关联列和静态列分开标注', (): void => {
    const fields = { original: null, joined: {}, expanded: {}, output: {} };
    const compute = [
      null,
      { op: 'joinAggregate', values: [{ field: 'amount' }, { output: 'joined' }] },
      { op: 'pivot', columns: [null, { output: 'expanded' }] },
      { op: 'sumFields', fields: ['original', 'joined'], output: 'output' },
    ];
    const result = inspectDataSource({ dataSources: { partial: { fields, compute } } }, 'partial');
    expect(result?.fields).toMatchObject([
      { originLabel: '静态列' },
      { isComputed: true },
      { isComputed: true },
      { isComputed: true },
    ]);
    expect(result?.computeSteps[0]).toMatchObject({ detail: expect.stringContaining('按行') });
    expect(result?.formulaItems).toMatchObject([
      { computeIndex: 3, expressionText: 'original + joined' },
    ]);
  });

  it('门户读取失败时仅合并页面与本地候选，按查询名去重并补全标签', async (): Promise<void> => {
    const fields = { status: { queryField: 'status', type: 'boolean' }, missing: null };
    const metric = {
      ...source({ output_metrics: [null, ' ', 'revenue'], output_dims: ['status'] }),
      fields,
    };
    const document = {
      dataSources: { metric, partial: null, static: { source: { type: 'inline' } } },
    };
    const local = { metrics: [{ queryField: ' revenue ', label: ' 营收 ' }, { queryField: ' ' }] };
    vi.stubGlobal('window', { __METRICCANVAS_DATA_CONTEXT__: local });
    try {
      const catalog = await resolveDataContextCatalog({
        document,
        kind: 'metric',
        dataContextPort: {
          read(): never {
            throw new Error('offline');
          },
        },
      });
      expect(catalog.source).toBe('page-and-local');
      expect(findCatalogCandidate(catalog.metrics, ' revenue ')).toMatchObject({
        label: '营收',
        type: 'number',
      });
      expect(findCatalogCandidate(catalog.metrics, ' ')).toBeUndefined();
      expect(findCatalogCandidate(catalog.dimensions, 'status')).toMatchObject({ type: undefined });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('数据源试跑失败归因', (): void => {
  it.each([
    ['DQE_FORBIDDEN', '无权限', '403'],
    ['DQE_CONFIG_ERROR', '缺少配置', '配置'],
    ['DQE_TIMEOUT', '超时', '重试'],
    ['DQE_TRANSPORT_ERROR', 'HTTP 503', '重试'],
  ] as const)(
    '区分 %s 和字段错误，保留未写入说明',
    async (code, reason, expected): Promise<void> => {
      const draft = requireDataDraft(createCanvasAuthoringDraft(reportFixture));
      const cause = new DqeGatewayError(code, reason);
      const gateway: DataGateway = {
        fetchData: async (): Promise<never> => {
          throw cause;
        },
      };
      const result = await verifyCandidateDraftWithGateway(
        draft,
        'sales',
        '收入',
        gateway,
        new AbortController().signal,
      );
      expect(result).toMatchObject({
        ok: false,
        suggestFormula: false,
        message: expect.stringContaining(expected),
      });
      if (result.ok) {
        throw new Error('失败的查询不应通过试跑');
      }
      expect(result.message).toContain('未写入页面');
      expect(formatDataPreviewError(cause)).toContain(expected);
    },
  );

  it('预览区分登录失效与普通字段提示', (): void => {
    expect(formatDataPreviewError(new DqeGatewayError('DQE_AUTH_REQUIRED', '未登录'))).toContain(
      '401',
    );
    expect(formatDataPreviewError(new Error('列不存在'))).toContain('列不存在');
  });
});

describe('货币金额字段 currency 采集与改写契约', (): void => {
  it('采集页面字段元数据时保留 currency，写入 money 字段带 CNY/USD 通过校验并强制 role=measure，缺币种显式拒绝', (): void => {
    const metricDraft = requireDataDraft(createCanvasAuthoringDraft(reportFixture));
    const detailsRaw: Record<string, unknown> = JSON.parse(
      readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'),
    );
    const objectDraft = requireDataDraft(createCanvasAuthoringDraft(detailsRaw));

    // 1. Metric table: money without currency -> rejected without mutating draft.
    const metricMissing = addMetricToDataSource(metricDraft, 'sales', {
      queryField: '合同金额',
      label: '合同金额',
      type: 'money',
      role: 'measure',
    });
    expect(metricMissing).toMatchObject({
      ok: false,
      message: expect.stringContaining('币种'),
    });

    // 2. Metric table: money with CNY -> valid PageDocument & preserved by extractPageDataContext.
    const metricCny = requireDataDraft(
      addMetricToDataSource(metricDraft, 'sales', {
        queryField: '合同金额',
        label: '合同金额',
        type: 'money',
        role: 'measure',
        currency: 'CNY',
      }),
    );
    expect(validate(metricCny.pageDocument)).toEqual([]);
    const extracted = extractPageDataContext(metricCny.pageDocument);
    expect(findCatalogCandidate(extracted.metrics ?? [], '合同金额')).toMatchObject({
      type: 'money',
      role: 'measure',
      currency: 'CNY',
    });

    // 3. Object table: money without currency -> rejected.
    const objMissing = addObjectFieldToDataSource(objectDraft, 'decision-details', {
      queryField: '签约额',
      label: '签约额',
      type: 'money',
    });
    expect(objMissing).toMatchObject({
      ok: false,
      message: expect.stringContaining('币种'),
    });

    // 4. Object table: money with USD forces role='measure' even if role was 'dimension' or omitted.
    const objUsd = requireDataDraft(
      addObjectFieldToDataSource(objectDraft, 'decision-details', {
        queryField: '签约额',
        label: '签约额',
        type: 'money',
        role: 'dimension',
        currency: 'USD',
      }),
    );
    expect(validate(objUsd.pageDocument)).toEqual([]);
    const objectFields = (
      (objUsd.pageDocument.dataSources as Record<string, { fields: Record<string, Record<string, unknown>> }>)
        ['decision-details'].fields
    );
    const addedMoneyField = Object.values(objectFields).find(
      (field): boolean => field.queryField === '签约额',
    );
    expect(addedMoneyField).toMatchObject({
      type: 'money',
      role: 'measure',
      currency: 'USD',
    });
  });
});
