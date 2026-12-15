import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DataGateway } from '@metriccanvas/engine';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { validate } from '@metriccanvas/page';
import { describe, expect, it, vi } from 'vitest';
import type { DataContextSnapshot } from '../../src/lib/integration/contract';
import {
  extractPageDataContext,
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
import { verifyCandidateDraftWithGateway } from '../../src/lib/workbench/data-studio/data-source-verify';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/editing/document-edit';

const COMMERCIAL_OVERVIEW_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
);
const COMMERCIAL_DETAILS_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/business-decision-all-details.json',
);

describe('data-source-studio (component-agnostic data inspection & isolation)', () => {
  it('distinguishes metric tables vs object tables accurately', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const metricInfo = inspectDataSource(overview, 'regions');
    expect(metricInfo?.kind).toBe('metric');
    expect(metricInfo?.kindLabel).toBe('指标表');
    expect(metricInfo?.dimensions).toContain('地区部');
    expect(metricInfo?.metrics.length).toBeGreaterThan(0);
    expect(metricInfo?.computeSteps.length).toBeGreaterThan(0);
    expect(metricInfo?.consumers.length).toBeGreaterThan(1);

    const details = JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'));
    const objectInfo = inspectDataSource(details, 'decision-details');
    expect(objectInfo?.kind).toBe('object');
    expect(objectInfo?.kindLabel).toBe('对象表');
    expect(objectInfo?.objectType).toBe('Business/Commercial Review Decision Details');
    expect(objectInfo?.objectFields).toContain('项目名称');

    const compositeInfo = inspectDataSource(details, 'decision-overview');
    expect(compositeInfo?.kind).toBe('composite');
    expect(compositeInfo?.kindLabel).toBe('多表关联');
    expect(compositeInfo?.compositeMembers.map((m) => m.sourceId)).toEqual(['decision-details', 'business-basic']);
    expect(compositeInfo?.compositeMembers[0].roleLabel).toBe('主表');
    expect(compositeInfo?.compositeMembers[0].joinKey).toBe('商务ID');
    expect(compositeInfo?.filterLinks.some((f) => f.enabled)).toBe(true);
    expect(compositeInfo?.fields.every((f) => !f.isComputed)).toBe(true);
  });

  it('lists multi-slot data bindings with shared consumers and detaches cleanly into an isolated copy', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const tableLocator = { sectionId: 'overview-content', componentId: 'global-overview-table' };
    const tableSlots = componentDataSlots(created.draft, tableLocator);
    expect(tableSlots.map((s) => s.slot)).toContain('main');
    expect(tableSlots[0].dataSourceId).toBe('regions');
    expect(tableSlots[0].sharedWith.length).toBeGreaterThan(0);

    // Multi-slot binding (e.g. table with main + pinned) lists every bound slot cleanly.
    const multiDoc = structuredClone(overview);
    const overviewSection = multiDoc.sections.find((s: { id: string }) => s.id === 'overview-content');
    const overviewTable = overviewSection.components.find((c: { id: string }) => c.id === 'global-overview-table');
    overviewTable.data = { main: 'regions', pinned: 'regions' };
    const multiCreated = createCanvasAuthoringDraft(multiDoc);
    expect(multiCreated.ok).toBe(true);
    if (!multiCreated.ok) return;
    expect(componentDataSlots(multiCreated.draft, tableLocator).map((s) => s.slot)).toEqual(['main', 'pinned']);

    const detached = detachDataSourceForComponent(created.draft, tableLocator, 'main');
    expect(detached.result.ok).toBe(true);
    if (!detached.result.ok || !detached.newDataSourceId) return;
    const afterSlots = componentDataSlots(detached.result.draft, tableLocator);
    expect(afterSlots[0].dataSourceId).toBe(detached.newDataSourceId);
    expect(afterSlots[0].sharedWith).toEqual([]);
  });

  it('toggles filter bindings cleanly (keeping document minimal) and renames field labels', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const off = toggleDataSourceFilterBinding(created.draft, 'regions', 'mtime', false);
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    const offInfo = inspectDataSource(off.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(offInfo?.filterLinks.find((f) => f.filterId === 'mtime')?.enabled).toBe(false);

    const renamed = renameDataSourceFieldLabel(off.draft, 'regions', 'discount', '净商务折扣率');
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    const renamedInfo = inspectDataSource(renamed.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(renamedInfo?.fields.find((f) => f.fieldId === 'discount')?.label).toBe('净商务折扣率');
  });

  it('edits metric table metrics, dimensions, fixed filters, and sort cleanly while keeping time page-scoped', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const beforeTime = (
      (created.draft.pageDocument.dataSources as Record<string, any>).regions.source.query.body.dsl_list[0].filter.time
    );

    // Add & remove a metric
    const addedMetric = addMetricToDataSource(created.draft, 'regions', {
      queryField: '合同总数',
      label: '合同总数',
      type: 'number',
      role: 'measure',
    });
    expect(addedMetric.ok).toBe(true);
    if (!addedMetric.ok) return;
    expect(validate(addedMetric.draft.pageDocument as any)).toEqual([]);
    const afterAddInfo = inspectDataSource(addedMetric.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(afterAddInfo?.metrics).toContain('合同总数');

    // Add & edit & remove fixed filter condition
    const addedFilter = upsertDataSourceFilterCondition(addedMetric.draft, 'regions', null, {
      fieldName: '决策业务类型',
      operator: '=',
      values: ['商务', '合同'],
    });
    expect(addedFilter.ok).toBe(true);
    if (!addedFilter.ok) return;
    const withFilterInfo = inspectDataSource(addedFilter.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(withFilterInfo?.filterItems).toHaveLength(1);
    expect(withFilterInfo?.filterItems[0].values).toEqual(['商务', '合同']);

    // Update sort to the newly added metric, then remove metric -> sort cleans up automatically
    const sorted = updateDataSourceSort(addedFilter.draft, 'regions', {
      field: '合同总数',
      direction: 'desc',
    });
    expect(sorted.ok).toBe(true);
    if (!sorted.ok) return;
    expect(inspectDataSource(sorted.draft.pageDocument as Record<string, unknown>, 'regions')?.sortConfig).toEqual({
      field: '合同总数',
      direction: 'desc',
      limit: undefined,
    });
    // Complete-scope source cleanly refuses row truncation limit
    const limitBlocked = updateDataSourceSort(sorted.draft, 'regions', { limit: 20 });
    expect(limitBlocked.ok).toBe(false);

    const removedMetric = removeMetricFromDataSource(sorted.draft, 'regions', '合同总数');
    expect(removedMetric.ok).toBe(true);
    if (!removedMetric.ok) return;
    expect(validate(removedMetric.draft.pageDocument as any)).toEqual([]);
    const afterRemoveInfo = inspectDataSource(removedMetric.draft.pageDocument as Record<string, unknown>, 'regions');
    expect(afterRemoveInfo?.metrics).not.toContain('合同总数');
    expect(afterRemoveInfo?.fields.some((f) => f.queryField === '合同总数')).toBe(false);
    expect(afterRemoveInfo?.sortConfig.field).toBe('');

    // Add & remove dimension
    const addedDim = addDimensionToDataSource(removedMetric.draft, 'regions', { queryField: '代表处', label: '代表处' });
    expect(addedDim.ok).toBe(true);
    if (!addedDim.ok) return;
    const removedDim = removeDimensionFromDataSource(addedDim.draft, 'regions', '代表处');
    expect(removedDim.ok).toBe(true);
    if (!removedDim.ok) return;

    // Remove fixed filter condition
    const removedFilter = removeDataSourceFilterCondition(removedDim.draft, 'regions', 0);
    expect(removedFilter.ok).toBe(true);
    if (!removedFilter.ok) return;
    expect(inspectDataSource(removedFilter.draft.pageDocument as Record<string, unknown>, 'regions')?.filterItems).toEqual([]);

    // Time granularity untouched (follows page)
    const afterTime = (
      (removedFilter.draft.pageDocument.dataSources as Record<string, any>).regions.source.query.body.dsl_list[0].filter.time
    );
    expect(afterTime).toEqual(beforeTime);
  });

  it('edits object table output_fields, filter.fields, and order cleanly without touching filter.dims/time', () => {
    const details = JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(details);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const added = addObjectFieldToDataSource(created.draft, 'decision-details', {
      queryField: '合同编号',
      label: '合同编号',
      type: 'string',
      role: 'dimension',
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(validate(added.draft.pageDocument as any)).toEqual([]);

    const filtered = upsertDataSourceFilterCondition(added.draft, 'decision-details', null, {
      fieldName: '地区部',
      operator: '=',
      values: ['中国区'],
    });
    expect(filtered.ok).toBe(true);
    if (!filtered.ok) return;
    const dsl = (filtered.draft.pageDocument.dataSources as Record<string, any>)['decision-details'].source.query.body.dsl_list[0];
    expect(dsl.filter.dims).toBeUndefined();
    expect(dsl.filter.time).toBeUndefined();
    expect(dsl.filter.fields).toEqual([{ field_name: '地区部', operator: '=', value_list: ['中国区'] }]);

    const removed = removeObjectFieldFromDataSource(filtered.draft, 'decision-details', '合同编号');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(validate(removed.draft.pageDocument as any)).toEqual([]);
    expect(inspectDataSource(removed.draft.pageDocument as Record<string, unknown>, 'decision-details')?.objectFields).not.toContain('合同编号');
  });

  it('adds and removes delta, ratio, and sumFields formula columns cleanly', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const withDelta = addFormulaColumn(created.draft, 'regions', {
      op: 'delta',
      leftFieldId: 'settlement-rate',
      rightFieldId: 'calc-rate',
      label: '测试毛利差值',
      format: 'points',
    });
    expect(withDelta.ok).toBe(true);
    if (!withDelta.ok) return;
    expect(validate(withDelta.draft.pageDocument as any)).toEqual([]);

    const withRatio = addFormulaColumn(withDelta.draft, 'regions', {
      op: 'ratio',
      leftFieldId: 'closed-count',
      rightFieldId: 'task-count',
      label: '测试闭环占比',
      format: 'percent',
    });
    expect(withRatio.ok).toBe(true);
    if (!withRatio.ok) return;
    expect(validate(withRatio.draft.pageDocument as any)).toEqual([]);

    const withSum = addFormulaColumn(withRatio.draft, 'regions', {
      op: 'sumFields',
      leftFieldId: 'closed-count',
      rightFieldId: 'task-count',
      label: '任务总计',
      format: 'integer',
    });
    expect(withSum.ok).toBe(true);
    if (!withSum.ok) return;
    expect(validate(withSum.draft.pageDocument as any)).toEqual([]);

    const summary = inspectDataSource(withSum.draft.pageDocument as Record<string, unknown>, 'regions')!;
    const addedSum = summary.formulaItems.find((item) => item.outputLabel === '任务总计');
    expect(addedSum?.op).toBe('sumFields');

    // Remove the newly added formula column -> removes both operator and field definition
    const removed = removeFormulaColumn(withSum.draft, 'regions', addedSum!.computeIndex);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(validate(removed.draft.pageDocument as any)).toEqual([]);
    const afterRemove = inspectDataSource(removed.draft.pageDocument as Record<string, unknown>, 'regions')!;
    expect(afterRemove.formulaItems.some((item) => item.outputLabel === '任务总计')).toBe(false);
    expect(afterRemove.fields.some((f) => f.fieldId === addedSum!.outputFieldId)).toBe(false);
  });

  it('resolves read-only dataContext port with local fallback and verifies manual entries via real dataGateway', async () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // 1. Portal read-only context port takes precedence without mutating page document
    const pageSnapshotBefore = JSON.stringify(created.draft.pageDocument);
    const fromPortal = await resolveDataContextCatalog({
      document: created.draft.pageDocument as Record<string, unknown>,
      kind: 'metric',
      dataContextPort: {
        read: async () => ({
          metrics: [{ queryField: '签约毛利额', label: '签约毛利额', type: 'number', role: 'measure' }],
          dimensions: [{ queryField: '产品线', label: '产品线', type: 'string', role: 'dimension' }],
        }),
      },
    });
    expect(fromPortal.source).toBe('portal');
    expect(fromPortal.metrics.some((m) => m.queryField === '签约毛利额')).toBe(true);
    expect(fromPortal.dimensions.some((d) => d.queryField === '产品线')).toBe(true);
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
    if (!candidate.ok) return;

    const okGateway: DataGateway = {
      fetchData: async (query) => {
        const entries = Object.entries(query.fieldMappings).map(([fieldId, def]) => [
          fieldId,
          def.role === 'measure' ? 12.5 : '中国区',
        ]);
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
      fetchData: async () => {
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
      fetchData: async () => {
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
  it.each(['constructor', '__proto__', 'toString', 'project'])('提取并合并类型 %s 的真实字段', async (objectType): Promise<void> => {
    const doc = JSON.parse(readFileSync(COMMERCIAL_DETAILS_PATH, 'utf8'));
    doc.dataSources['decision-details'].source.query.body.dsl_list[0].object_type = objectType;
    expect(validate(doc)).toEqual([]);
    const snapshot = extractPageDataContext(doc);
    expect(Object.hasOwn(snapshot.objectFieldsByType ?? {}, objectType)).toBe(true);
    expect(snapshot.objectFieldsByType?.[objectType]).toContainEqual(expect.objectContaining({ queryField: '项目名称' }));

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
  });

  it.each(['constructor', '__proto__', 'toString', ''])('未声明类型 "%s" 时不从原型或空键读取', async (objectType): Promise<void> => {
    const input = { document: {}, kind: 'object' as const, objectType };
    const snapshot = { objectFieldsByType: { '': [{ queryField: '空键' }] } };
    const fromPortal = await resolveDataContextCatalog({
      ...input, dataContextPort: { read: (): DataContextSnapshot => snapshot },
    });
    expect(fromPortal.objectFields).toEqual([]);
    vi.stubGlobal('window', { __METRICCANVAS_DATA_CONTEXT__: snapshot });
    try {
      const local = await resolveDataContextCatalog(input);
      expect(local.objectFields).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
