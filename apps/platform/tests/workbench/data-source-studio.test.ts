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
  analyzeDataSourceUsage,
  buildDataSourceDependencyGraph,
} from '../../src/lib/workbench/data-studio/data-source-dependencies';
import {
  canEditSource,
  componentDataSlots,
  detachDataSourceForComponent,
  inspectDataSource,
  renameDataSourceFieldLabel,
  sourceEditScope,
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

describe('页面数据源真实依赖图与共享影响范围精确识别', (): void => {
  const inlineSource = (): Record<string, unknown> => ({
    fields: {
      dept: { type: 'string', role: 'dimension', label: '地区部' },
      amount: { type: 'number', role: 'measure', label: '签约额' },
    },
    source: {
      type: 'inline',
      rows: [{ dept: '华东', amount: 120 }],
    },
  });

  const querySource = (extraQuery: Record<string, unknown> = {}): Record<string, unknown> => ({
    fields: {
      dept: { type: 'string', role: 'dimension', queryField: '地区部', label: '地区部' },
      amount: { type: 'number', role: 'measure', queryField: '签约额', label: '签约额' },
    },
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['地区部'],
              output_metrics: ['签约额'],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
        ...extraQuery,
      },
    },
  });

  it('单组件单槽独占且无任何其他直接或间接引用时，sharedWith 严格为空数组', (): void => {
    const page = {
      schemaVersion: '6.151',
      id: 'exclusive-single-slot-page',
      layout: 'dashboard',
      dataSources: {
        sales: inlineSource(),
        unused: inlineSource(),
      },
      sections: [
        {
          id: 'sec-main',
          components: [
            {
              id: 'only-table',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'sales' },
              props: {
                title: '独占销售表',
                columns: [{ field: 'dept' }, { field: 'amount' }],
              },
            },
          ],
        },
      ],
    };
    const draft = requireDataDraft(createCanvasAuthoringDraft(page));
    const locator = { sectionId: 'sec-main', componentId: 'only-table' };
    const slots = componentDataSlots(draft, locator);
    expect(slots).toEqual([
      {
        slot: 'main',
        slotLabel: '主数据',
        dataSourceId: 'sales',
        sharedWith: [],
      },
    ]);

    const analysis = analyzeDataSourceUsage(
      draft.pageDocument as Record<string, unknown>,
      'sales',
      { componentId: 'only-table', slot: 'main' },
    );
    expect(analysis.activeBinding).toMatchObject({
      componentId: 'only-table',
      kind: 'component-slot',
      slot: 'main',
    });
    expect(analysis.directConsumers).toEqual([]);
    expect(analysis.indirectConsumers).toEqual([]);
    expect(analysis.sharedWith).toEqual([]);
    expect(inspectDataSource(page, 'sales')?.consumers).toEqual([
      {
        componentId: 'only-table',
        title: '独占销售表',
        kind: 'component-slot',
        slot: 'main',
      },
    ]);
  });

  it('同组件异槽共用同一页面数据源时识别对侧槽位，且按槽拆离仅改写目标槽引用', (): void => {
    const page = {
      schemaVersion: '6.151',
      id: 'same-component-multi-slot-page',
      layout: 'dashboard',
      dataSources: {
        kpi: inlineSource(),
      },
      sections: [
        {
          id: 'sec-kpi',
          components: [
            {
              id: 'revenue-card',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'kpi', compare: 'kpi', target: 'kpi' },
              props: {
                title: '核心签约卡',
                rows: [
                  {
                    label: '签约额',
                    valueField: 'amount',
                    changes: [
                      { label: '对比', field: { data: 'compare', field: 'amount' } },
                      { label: '目标', field: { data: 'target', field: 'amount' } },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const draft = requireDataDraft(createCanvasAuthoringDraft(page));
    const locator = { sectionId: 'sec-kpi', componentId: 'revenue-card' };
    const beforeSlots = componentDataSlots(draft, locator);
    expect(beforeSlots).toHaveLength(3);
    expect(beforeSlots[0]).toEqual({
      slot: 'main',
      slotLabel: '主数据',
      dataSourceId: 'kpi',
      sharedWith: [
        {
          componentId: 'revenue-card',
          title: '「核心签约卡」（对比数据）',
          kind: 'component-slot',
          slot: 'compare',
        },
        {
          componentId: 'revenue-card',
          title: '「核心签约卡」（目标数据）',
          kind: 'component-slot',
          slot: 'target',
        },
      ],
    });
    expect(beforeSlots[1].sharedWith.map((item): string | undefined => item.slot)).toEqual([
      'main',
      'target',
    ]);

    // 拆离 compare 槽：仅 compare 指向新数据源，main 与 target 仍保持原 kpi 引用
    const detachedCompare = detachDataSourceForComponent(draft, locator, 'compare');
    const afterCompareDraft = requireDataDraft(detachedCompare.result);
    expect(detachedCompare.newDataSourceId).toBe('kpi-revenue-card');
    expect(validate(afterCompareDraft.pageDocument)).toEqual([]);

    const midSlots = componentDataSlots(afterCompareDraft, locator);
    expect(midSlots.find((s): boolean => s.slot === 'compare')).toEqual({
      slot: 'compare',
      slotLabel: '对比数据',
      dataSourceId: 'kpi-revenue-card',
      sharedWith: [],
    });
    expect(midSlots.find((s): boolean => s.slot === 'main')?.dataSourceId).toBe('kpi');
    expect(midSlots.find((s): boolean => s.slot === 'main')?.sharedWith).toEqual([
      {
        componentId: 'revenue-card',
        title: '「核心签约卡」（目标数据）',
        kind: 'component-slot',
        slot: 'target',
      },
    ]);

    // 再次拆离 target 槽：候选 ID 自动递增，此后三个槽各自独占、互不共享
    const detachedTarget = detachDataSourceForComponent(afterCompareDraft, locator, 'target');
    const afterTargetDraft = requireDataDraft(detachedTarget.result);
    expect(detachedTarget.newDataSourceId).toBe('kpi-revenue-card-2');
    expect(validate(afterTargetDraft.pageDocument)).toEqual([]);
    const finalSlots = componentDataSlots(afterTargetDraft, locator);
    expect(finalSlots.map((s): [string, string, number] => [s.slot, s.dataSourceId, s.sharedWith.length])).toEqual([
      ['main', 'kpi', 0],
      ['compare', 'kpi-revenue-card', 0],
      ['target', 'kpi-revenue-card-2', 0],
    ]);
  });

  it.each([
    {
      scenario: '行内子表格 query 数据源与父级定位数据源',
      targetSourceId: 'child-orders',
      buildDoc: (): Record<string, unknown> => ({
        dataSources: {
          'child-orders': querySource(),
        },
        sections: [
          {
            id: 'sec-1',
            components: [
              {
                id: 'host-chart',
                type: 'barChart',
                data: { main: 'child-orders' },
                props: { title: '订单分布图' },
              },
              {
                id: 'parent-table',
                type: 'table',
                data: { main: 'other-main' },
                props: {
                  title: '区域父表',
                  rowExpansion: {
                    selection: {
                      parentLookup: { source: 'child-orders', field: 'dept' },
                    },
                    data: { type: 'query', source: 'child-orders' },
                  },
                },
              },
            ],
          },
        ],
      }),
      expectedShared: [
        {
          componentId: 'parent-table',
          title: '「区域父表」（行内子表格）',
          kind: 'row-expansion',
        },
        {
          componentId: 'parent-table',
          title: '「区域父表」（行内子表格父级定位）',
          kind: 'row-expansion',
        },
      ],
    },
    {
      scenario: 'AI 总结显式 relatedDataSources / relatedData 及分区推导（忽略静态固定正文摘要）',
      targetSourceId: 'region-sales',
      buildDoc: (): Record<string, unknown> => ({
        dataSources: {
          'region-sales': inlineSource(),
        },
        sections: [
          {
            id: 'sec-summary',
            components: [
              {
                id: 'explicit-ai',
                type: 'aiSummary',
                props: {
                  title: '全页经营摘要',
                  promptTemplate: '总结区域销售。',
                  relatedDataSources: ['region-sales'],
                },
              },
              {
                id: 'legacy-ai',
                type: 'aiSummary',
                props: {
                  promptTemplate: '历史声明总结。',
                  relatedData: {
                    sales: {
                      source: 'region-sales',
                      description: '销售',
                      fields: [{ field: 'amount', term: '签约额' }],
                    },
                  },
                },
              },
              {
                id: 'section-ref-ai',
                type: 'aiSummary',
                props: {
                  title: '章节联动摘要',
                  promptTemplate: '总结章节。',
                  relatedSections: ['sec-body'],
                },
              },
              {
                id: 'static-body-ai',
                type: 'aiSummary',
                props: {
                  title: '固定正文摘要',
                  body: '已固化文本，不消费数据源。',
                  relatedDataSources: ['region-sales'],
                },
              },
            ],
          },
          {
            id: 'sec-body',
            components: [
              {
                id: 'container-ai',
                type: 'aiSummary',
                props: {
                  title: '本区即时摘要',
                  promptTemplate: '总结所在容器。',
                  scope: 'container',
                },
              },
              {
                id: 'host-chart',
                type: 'barChart',
                data: { main: 'region-sales' },
                props: { title: '区域销售图' },
              },
            ],
          },
        ],
      }),
      expectedShared: [
        {
          componentId: 'explicit-ai',
          title: '全页经营摘要（关联数据）',
          kind: 'ai-summary',
        },
        {
          componentId: 'legacy-ai',
          title: 'AI 总结（关联数据）',
          kind: 'ai-summary',
        },
        {
          componentId: 'section-ref-ai',
          title: '章节联动摘要（关联数据）',
          kind: 'ai-summary',
        },
        {
          componentId: 'container-ai',
          title: '本区即时摘要（关联数据）',
          kind: 'ai-summary',
        },
      ],
    },
    {
      scenario: '详情视图（detailViews）浮层内组件引用与页面筛选器动态候选项引用',
      targetSourceId: 'dept-source',
      buildDoc: (): Record<string, unknown> => ({
        filters: [
          {
            id: 'dept-filter',
            type: 'dimension',
            dimension: 'dept',
            label: '地区部',
            candidates: { dataSource: 'dept-source', valueField: 'dept' },
          },
          {
            id: 'region',
            type: 'dimension',
            dimension: 'dept',
            candidates: { dataSource: 'dept-source', valueField: 'dept' },
          },
        ],
        dataSources: {
          'dept-source': querySource(),
        },
        sections: [
          {
            id: 'sec-1',
            components: [
              {
                id: 'host-chart',
                type: 'barChart',
                data: { main: 'dept-source' },
                props: { title: '地区部总览图' },
              },
            ],
          },
        ],
        detailViews: [
          {
            id: 'dept-drawer',
            mode: 'query',
            filters: ['dept-filter'],
            components: [
              {
                id: 'drawer-kv',
                type: 'keyValuePanel',
                data: { main: 'dept-source' },
                props: { title: '地区部详情卡' },
              },
            ],
          },
        ],
      }),
      expectedShared: [
        {
          componentId: 'drawer-kv',
          title: '详情视图「地区部详情卡」',
          kind: 'detail-view',
          slot: 'main',
        },
        {
          componentId: 'filter:dept-filter',
          title: '筛选器「地区部」候选项',
          kind: 'filter-candidates',
        },
        {
          componentId: 'filter:region',
          title: '筛选器「代表处区域」候选项',
          kind: 'filter-candidates',
        },
      ],
    },
  ])('完整覆盖非 data 槽与筛选器依赖：$scenario', ({ targetSourceId, buildDoc, expectedShared }): void => {
    const doc = buildDoc();
    const usage = analyzeDataSourceUsage(doc, targetSourceId, {
      componentId: 'host-chart',
      slot: 'main',
    });
    expect(usage.directConsumers).toEqual(expectedShared);
    expect(usage.indirectConsumers).toEqual([]);
    expect(usage.sharedWith).toEqual(expectedShared);
  });

  it('覆盖 pagedJoin / pagedUnion / joinAggregate / unionKeys / resultBindings（含分支模式）多跳传递闭包与去重', (): void => {
    const doc: Record<string, unknown> = {
      filters: [
        {
          id: 'union-filter',
          type: 'dimension',
          dimension: 'dept',
          label: '合并组织',
          candidates: { dataSource: 'ds-union', valueField: 'dept' },
        },
      ],
      dataSources: {
        'ds-root': querySource(),
        'ds-join': {
          fields: { dept: { type: 'string', role: 'dimension' } },
          source: {
            type: 'pagedJoin',
            domainMember: 'm1',
            members: {
              m1: { source: 'ds-root', key: { field: 'dept', queryField: '地区部' }, canSelectPage: true },
            },
          },
        },
        'ds-union': {
          fields: { dept: { type: 'string', role: 'dimension' } },
          source: {
            type: 'pagedUnion',
            members: {
              u1: { source: 'ds-root', projection: { dept: { field: 'dept' } }, rowKey: 'dept' },
              u2: { source: 'ds-join', projection: { dept: { field: 'dept' } }, rowKey: 'dept' },
            },
          },
        },
        'ds-compute': {
          ...inlineSource(),
          compute: [
            { op: 'unionKeys', sources: ['ds-union'], keys: ['dept'] },
            {
              op: 'joinAggregate',
              source: 'ds-join',
              keys: [{ local: 'dept', foreign: 'dept' }],
              values: [{ field: 'amount', output: 'joined', aggregate: 'sum' }],
              onMissing: 'null',
            },
          ],
        },
        'ds-result-bound': querySource({
          resultBindings: [
            {
              source: 'ds-compute',
              field: 'dept',
              target: 'dimension',
              queryField: '地区部',
              maxValues: 20,
            },
          ],
        }),
        'ds-mode-bound': {
          fields: { dept: { type: 'string', role: 'dimension', queryField: '地区部' } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              queryModes: {
                filterId: 'union-filter',
                cases: {
                  byMonth: {
                    body: { dsl_list: [{ output_dims: ['地区部'] }] },
                    filterBindings: {},
                    resultBindings: [{ source: 'ds-root', field: 'dept' }],
                  },
                },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'sec-1',
          components: [
            {
              id: 'root-table',
              type: 'table',
              data: { main: 'ds-root' },
              props: { title: '基础明细表' },
            },
            {
              id: 'bound-chart',
              type: 'barChart',
              data: { main: 'ds-result-bound' },
              props: { title: '联动排行图' },
            },
            {
              id: 'mode-card',
              type: 'metricCard',
              data: { main: 'ds-mode-bound' },
              props: { rows: [{ label: '模式签约额', valueField: 'dept' }] },
            },
          ],
        },
      ],
    };

    const usage = analyzeDataSourceUsage(doc, 'ds-root', {
      componentId: 'root-table',
      slot: 'main',
    });

    // 直接下游派生源：ds-join、ds-union、ds-mode-bound
    expect(usage.directConsumers).toEqual([
      {
        componentId: 'dataSource:ds-join',
        title: '组合查询源「ds-join」',
        kind: 'derived-data-source',
      },
      {
        componentId: 'dataSource:ds-union',
        title: '分页合并源「ds-union」',
        kind: 'derived-data-source',
      },
      {
        componentId: 'dataSource:ds-mode-bound',
        title: '查询结果绑定数据源「ds-mode-bound」',
        kind: 'derived-data-source',
      },
    ]);

    // 菱形与多跳传递闭包：ds-compute 与 ds-result-bound 只出现一次，且携带各自直接上游 viaDataSourceId
    expect(usage.indirectConsumers).toEqual([
      {
        componentId: 'dataSource:ds-compute',
        title: '跨源计算数据源「ds-compute」（经由「ds-join」）',
        kind: 'derived-data-source',
        viaDataSourceId: 'ds-join',
      },
      {
        componentId: 'filter:union-filter',
        title: '筛选器「合并组织」候选项（经由「ds-union」）',
        kind: 'filter-candidates',
        viaDataSourceId: 'ds-union',
      },
      {
        componentId: 'mode-card',
        title: '模式签约额（经由「ds-mode-bound」）',
        kind: 'component-slot',
        slot: 'main',
        viaDataSourceId: 'ds-mode-bound',
      },
      {
        componentId: 'dataSource:ds-result-bound',
        title: '查询结果绑定数据源「ds-result-bound」（经由「ds-compute」）',
        kind: 'derived-data-source',
        viaDataSourceId: 'ds-compute',
      },
      {
        componentId: 'bound-chart',
        title: '联动排行图（经由「ds-result-bound」）',
        kind: 'component-slot',
        slot: 'main',
        viaDataSourceId: 'ds-result-bound',
      },
    ]);
  });

  it('面对草稿中的自环与跨源双向循环依赖时安全有界终止且不产生重复消费者', (): void => {
    const cyclicDoc: Record<string, unknown> = {
      dataSources: {
        'cycle-a': {
          ...querySource({
            timeModes: {
              filterId: 'f1',
              cases: {
                day: {
                  body: { dsl_list: [{}] },
                  resultBindings: [{ source: 'cycle-b' }, { source: 'cycle-a' }],
                },
              },
            },
          }),
        },
        'cycle-b': {
          ...inlineSource(),
          compute: [{ op: 'joinAggregate', source: 'cycle-a', keys: [], values: [] }],
        },
      },
      sections: [
        {
          id: 'sec-1',
          components: [
            {
              id: 'comp-a',
              type: 'table',
              data: { main: 'cycle-a' },
              props: { title: '表 A' },
            },
            {
              id: 'comp-b',
              type: 'barChart',
              data: { main: 'cycle-b' },
              props: { title: '图 B' },
            },
          ],
        },
      ],
    };

    const graph = buildDataSourceDependencyGraph(cyclicDoc);
    expect(graph.upstreamBySource.get('cycle-a')).toEqual(['cycle-b', 'cycle-a']);
    expect(graph.upstreamBySource.get('cycle-b')).toEqual(['cycle-a']);

    const usage = analyzeDataSourceUsage(cyclicDoc, 'cycle-a', {
      componentId: 'comp-a',
      slot: 'main',
    });
    expect(usage.sharedWith).toEqual([
      {
        componentId: 'dataSource:cycle-b',
        title: '跨源计算数据源「cycle-b」',
        kind: 'derived-data-source',
      },
      {
        componentId: 'comp-b',
        title: '图 B（经由「cycle-b」）',
        kind: 'component-slot',
        slot: 'main',
        viaDataSourceId: 'cycle-b',
      },
    ]);
  });

  it('上游页面数据源被组合查询源引用时，拆离直接绑定组件后新数据源完全独立且不破坏原组合查询源', (): void => {
    const detailsRaw: Record<string, unknown> = JSON.parse(
      readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'),
    );
    // 在真实页面上让一张新增明细表直接绑定组合查询源的上游成员数据源 decision-details
    const sections = detailsRaw.sections as Array<{
      id: string;
      components: Array<Record<string, unknown>>;
    }>;
    const lastSection = requireFixtureValue(sections.at(-1), '末尾内容分区');
    lastSection.components.push({
      id: 'direct-member-table',
      type: 'table',
      layout: { span: 12 },
      data: { main: 'decision-details' },
      props: {
        title: '上游成员直连表',
        columns: [{ field: 'project-name', title: '项目名称' }],
        pagination: { mode: 'local', pageSize: 10 },
      },
    });

    const draft = requireDataDraft(createCanvasAuthoringDraft(detailsRaw));
    const locator = { sectionId: lastSection.id, componentId: 'direct-member-table' };
    const beforeSlots = componentDataSlots(draft, locator);
    expect(beforeSlots[0].dataSourceId).toBe('decision-details');
    // 拆离前能够识别出组合查询源 decision-overview 及其下游消费组件
    expect(beforeSlots[0].sharedWith).toContainEqual({
      componentId: 'dataSource:decision-overview',
      title: '组合查询源「decision-overview」',
      kind: 'derived-data-source',
    });
    expect(
      beforeSlots[0].sharedWith.some(
        (item): boolean => item.viaDataSourceId === 'decision-overview',
      ),
    ).toBe(true);

    const detached = detachDataSourceForComponent(draft, locator, 'main');
    const afterDraft = requireDataDraft(detached.result);
    expect(detached.newDataSourceId).toBe('decision-details-direct-member-table');
    expect(validate(afterDraft.pageDocument)).toEqual([]);

    const afterSlots = componentDataSlots(afterDraft, locator);
    expect(afterSlots[0]).toEqual({
      slot: 'main',
      slotLabel: '主数据',
      dataSourceId: 'decision-details-direct-member-table',
      sharedWith: [],
    });
    const overviewSummary = inspectDataSource(
      afterDraft.pageDocument as Record<string, unknown>,
      'decision-overview',
    );
    expect(overviewSummary?.compositeMembers.map((m): string => m.sourceId)).toContain(
      'decision-details',
    );
  });

  it('共享数据源默认只读锁定，显式确认仅授权当前草稿与当前作用域，变化后须重新确认', (): void => {
    const overview = requireDataDraft(
      createCanvasAuthoringDraft(JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'))),
    );
    const tableLocator = { sectionId: 'overview-content', componentId: 'global-overview-table' };
    const sharedScope = sourceEditScope(overview, tableLocator, 'main', 'regions', 'regions');
    expect(sharedScope).not.toBeNull();
    expect(sharedScope?.sharedWith.length).toBeGreaterThan(0);

    // 共享源默认只读锁定，仅在显式确认同一作用域对象后解锁
    expect(canEditSource(sharedScope, null)).toBe(false);
    expect(canEditSource(sharedScope, sharedScope)).toBe(true);

    // 模拟撤销、外部刷新或重新打开（同内容新对象）后，旧确认态立即失效
    const refreshedScope = sourceEditScope(
      structuredClone(overview),
      tableLocator,
      'main',
      'regions',
      'regions',
    );
    expect(canEditSource(refreshedScope, sharedScope)).toBe(false);
    expect(canEditSource(null, sharedScope)).toBe(false);

    // 拆出独立副本后不再有其他消费方，无需二次确认即可直接编辑
    const detached = detachDataSourceForComponent(overview, tableLocator, 'main', 'regions');
    const localDraft = requireDataDraft(detached.result);
    const detachedId = requireFixtureValue(detached.newDataSourceId, '拆离后新数据源');
    const exclusiveScope = sourceEditScope(localDraft, tableLocator, 'main', detachedId, detachedId);
    expect(exclusiveScope?.sharedWith).toEqual([]);
    expect(exclusiveScope?.hasNonSlotReferences).toBe(false);
    expect(canEditSource(exclusiveScope, null)).toBe(true);
  });

  it('下钻组合查询成员按实际影响范围判断锁定，拆离仅复制选中槽至该成员的路径', (): void => {
    const details = requireDataDraft(
      createCanvasAuthoringDraft(JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'))),
    );
    const table = { sectionId: 'main', componentId: 'decision-details-table' };

    // 独占组合查询成员：不应把自身根组合源或当前表槽误判为共享
    const exclusiveMember = sourceEditScope(
      details,
      table,
      'main',
      'decision-overview',
      'decision-details',
    );
    expect(exclusiveMember?.sharedWith).toEqual([]);
    expect(canEditSource(exclusiveMember, null)).toBe(true);

    // 构造另一张表的组合源共用 decision-details，但仍各自拥有独立组合源根
    const input = structuredClone(details.pageDocument);
    const sections = input.sections as Array<{
      components: Array<{ id: string; data: { main: string } }>;
    }>;
    const components = requireFixtureValue(
      sections.find((s): boolean => s.components.some((c): boolean => c.id === table.componentId))
        ?.components,
      '分页表格所在分区',
    );
    const sources = input.dataSources as Record<string, unknown>;
    sources['another-overview'] = structuredClone(sources['decision-overview']);
    components.push({
      ...components[0],
      id: 'another-table',
      data: { main: 'another-overview' },
    });
    const shared = requireDataDraft(createCanvasAuthoringDraft(input));

    const childScope = sourceEditScope(
      shared,
      table,
      'main',
      'decision-overview',
      'decision-details',
    );
    expect(childScope?.sharedWith.map((c): string => c.componentId)).toContain('another-table');
    expect(childScope?.sharedWith.some((c): boolean => c.componentId === table.componentId)).toBe(
      false,
    );
    expect(
      childScope?.sharedWith.some(
        (c): boolean => c.componentId === 'dataSource:decision-overview',
      ),
    ).toBe(false);
    expect(canEditSource(childScope, null)).toBe(false);
    expect(canEditSource(childScope, childScope)).toBe(true);
    // 切换至另一成员时旧确认态失效
    const siblingScope = sourceEditScope(
      shared,
      table,
      'main',
      'decision-overview',
      'business-basic',
    );
    expect(canEditSource(siblingScope, childScope)).toBe(false);

    // 下钻拆离 decision-details：保留 pagedJoin 根壳体，仅克隆 decision-details 成员
    const detached = detachDataSourceForComponent(
      shared,
      table,
      'main',
      'decision-overview',
      'decision-details',
    );
    const local = requireDataDraft(detached.result);
    const root = requireFixtureValue(detached.newDataSourceId, '拆离返回根源');
    expect(root).toBe('decision-overview');
    const rootSummary = inspectDataSource(local.pageDocument, root);
    expect(rootSummary?.compositeMembers.map((m): string => m.sourceId)).toEqual([
      'decision-details-decision-details-table',
      'business-basic',
    ]);
    // 已拆离的成员转为独占，未拆离的 business-basic 仍被 another-table 共用
    const detachedMemberScope = sourceEditScope(
      local,
      table,
      'main',
      'decision-overview',
      'decision-details-decision-details-table',
    );
    expect(detachedMemberScope?.sharedWith).toEqual([]);
    expect(canEditSource(detachedMemberScope, null)).toBe(true);
    const untouchedSiblingScope = sourceEditScope(
      local,
      table,
      'main',
      'decision-overview',
      'business-basic',
    );
    expect(untouchedSiblingScope?.sharedWith.map((c): string => c.componentId)).toContain(
      'another-table',
    );
    expect(canEditSource(untouchedSiblingScope, null)).toBe(false);
    expect(shared.pageDocument).toEqual(input);
  });

  it('非组件槽位引用（AI 总结、筛选候选、详情视图）同样触发编辑作用域锁定，且拆离保留其他引用', (): void => {
    // 1. 显式 AI 总结引用触发只读锁定
    const report = requireDataDraft(
      createCanvasAuthoringDraft(
        JSON.parse(readFileSync('pages/capabilities/report/report-ai-summary-and-export.json', 'utf8')),
      ),
    );
    const reportLocator = { sectionId: 'comparison-region', componentId: 'comparison-table' };
    const aiScope = sourceEditScope(
      report,
      reportLocator,
      'main',
      'ais-comparison',
      'ais-comparison',
    );
    expect(aiScope?.hasNonSlotReferences).toBe(true);
    expect(aiScope?.sharedWith).toContainEqual(
      expect.objectContaining({ kind: 'ai-summary', componentId: 'comparison-summary' }),
    );
    expect(canEditSource(aiScope, null)).toBe(false);
    expect(canEditSource(aiScope, aiScope)).toBe(true);

    // 2. 筛选器动态候选项引用触发只读锁定
    const filterPage = requireDataDraft(
      createCanvasAuthoringDraft({
        schemaVersion: '6.151',
        id: 'filter-candidate-guard-page',
        layout: 'dashboard',
        filters: [
          {
            id: 'dept-filter',
            type: 'dimension',
            dimension: 'dept',
            label: '地区部',
            candidates: { dataSource: 'dept-source', valueField: 'dept' },
          },
        ],
        dataSources: { 'dept-source': inlineSource() },
        sections: [
          {
            id: 'sec-1',
            components: [
              {
                id: 'dept-table',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'dept-source' },
                props: { title: '地区部表', columns: [{ field: 'dept' }, { field: 'amount' }] },
              },
            ],
          },
        ],
      }),
    );
    const filterLocator = { sectionId: 'sec-1', componentId: 'dept-table' };
    const filterScope = sourceEditScope(
      filterPage,
      filterLocator,
      'main',
      'dept-source',
      'dept-source',
    );
    expect(filterScope?.hasNonSlotReferences).toBe(true);
    expect(filterScope?.sharedWith).toContainEqual(
      expect.objectContaining({ kind: 'filter-candidates', componentId: 'filter:dept-filter' }),
    );
    expect(canEditSource(filterScope, null)).toBe(false);

    // 3. 列表与详情浮层同源时触发锁定，拆离主列表保留 detailViews 原绑定
    const detailInput = JSON.parse(
      readFileSync(
        'tools/authoring-governance/dashboard/examples/golden-dashboard-detail-table.json',
        'utf8',
      ),
    );
    const detailDraft = requireDataDraft(createCanvasAuthoringDraft(detailInput));
    const oppLocator = { sectionId: detailInput.sections[1].id, componentId: 'opp-table' };
    const detailScope = sourceEditScope(
      detailDraft,
      oppLocator,
      'main',
      'opportunities',
      'opportunities',
    );
    expect(detailScope?.hasNonSlotReferences).toBe(true);
    expect(detailScope?.sharedWith).toContainEqual(
      expect.objectContaining({ kind: 'detail-view', componentId: 'modal-trend' }),
    );
    expect(canEditSource(detailScope, null)).toBe(false);

    const detached = detachDataSourceForComponent(detailDraft, oppLocator, 'main', 'opportunities');
    const afterDetail = requireDataDraft(detached.result);
    expect(afterDetail.pageDocument.detailViews).toEqual(detailDraft.pageDocument.detailViews);
    expect(componentDataSlots(afterDetail, oppLocator)).toMatchObject([
      { dataSourceId: 'opportunities-opp-table', sharedWith: [] },
    ]);
  });

  it('失效的完整定位、原数据槽绑定或不相关下钻源均被作用域与拆离拒绝', (): void => {
    const details = requireDataDraft(
      createCanvasAuthoringDraft(JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'))),
    );
    const table = { sectionId: 'main', componentId: 'decision-details-table' };
    const stale = { ...table, sectionId: 'another-section' };

    expect(componentDataSlots(details, stale)).toEqual([]);
    expect(sourceEditScope(details, stale, 'main', 'decision-overview')).toBeNull();
    expect(sourceEditScope(details, table, 'main', 'wrong-id')).toBeNull();
    expect(sourceEditScope(details, table, 'main', 'decision-overview', 'missing-source')).toBeNull();
    expect(detachDataSourceForComponent(details, stale, 'main').result.ok).toBe(false);
    expect(detachDataSourceForComponent(details, table, 'main', 'wrong-id').result.ok).toBe(false);
    expect(
      detachDataSourceForComponent(details, table, 'main', 'decision-overview', 'missing-source')
        .result.ok,
    ).toBe(false);
  });
});
