import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageSchema, validate } from '@metriccanvas/page';
import { versionPolicy } from '@metriccanvas/page/internal';
import { componentFieldManifest, valueFormatPresets } from '../../src/lib/page-bridge';
import {
  deleteChartSeries,
  editCategoryBreakdownColumn,
  editKeyValueItem,
  moveCategoryBreakdownColumn,
  moveChartSeries,
  moveKeyValueItem,
  moveMetricRow,
} from '../../src/lib/workbench/editing/collection-mutations';
import {
  COMPONENT_EDITOR_REGISTRY,
  hasDynamicComponentTitle,
  hasLegacyRootHeader,
  readComponentTitle,
} from '../../src/lib/workbench/editing/component-editor-registry';
import {
  applyCompiledFieldEdit,
  compileComponentControls,
  type CompiledFieldControl,
} from '../../src/lib/workbench/editing/control-compiler';
import {
  type CanvasAuthoringDraft,
  type ComponentLocator,
  createCanvasAuthoringDraft,
  editComponent,
  editSectionTitle,
  findComponent,
} from '../../src/lib/workbench/editing/document-edit';
import {
  COMPONENT_FIELD_LEDGER,
  summarizeLedgerCoverage,
} from '../../src/lib/workbench/editing/field-ledger';
import { editProperty, propertyControls } from '../../src/lib/workbench/editing/property-edit';
import {
  businessEnumLabel,
  businessPropLabel,
  complexFallbackSummary,
  VALUE_FORMAT_LABELS,
} from '../../src/lib/workbench/editing/schema-editor-labels';
import {
  applySchemaScalarEdit,
  componentSchemaProps,
  editIocHeader,
  editTabLabel,
  editTableColumn,
  inspectComponentSchema,
  migrateLegacyHeaderInDraft,
  moveTabItem,
  moveTableColumn,
  projectInspectorScalars,
} from '../../src/lib/workbench/editing/schema-editor';
import { workbenchPageViewModel } from '../../src/lib/workbench/transient-page';
import { propertyFixture } from './property-fixture';
import { requireFixtureValue } from '../support/require-fixture-value';

it('未登记的属性和枚举值保持用户原文，不读取对象继承成员', (): void => {
  for (const key of ['constructor', 'toString', '__proto__']) {
    expect(businessPropLabel(key)).toBe(key);
    expect(businessEnumLabel(key)).toBe(key);
    expect(complexFallbackSummary(key)).toMatchObject({ label: key });
  }
});

const COMMERCIAL_OVERVIEW_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
);

const UNION_FILTER_PAGE_PATH = resolve(
  process.cwd(),
  'pages/capabilities/table/table-presentation-and-columns.json',
);

describe('schema-editor (3-tier adaptive property editor)', (): void => {
  it('inspects all 20 component schemas in pageSchema cleanly in memory', (): void => {
    const defs = (pageSchema as { definitions?: Record<string, unknown> }).definitions ?? {};
    const componentTypes = Object.keys(defs)
      .filter((k): boolean => k.endsWith('Component'))
      .map((k): string => k.slice(0, -'Component'.length));
    expect(componentTypes.length).toBeGreaterThanOrEqual(20);

    for (const type of componentTypes) {
      const result = inspectComponentSchema(type, {});
      expect(result.type).toBe(type);
      expect(Array.isArray(result.scalars)).toBe(true);
      expect(Array.isArray(result.complexFallbacks)).toBe(true);
    }
  });

  it('automatically reflects schema scalar addition, enum modification, and deletion', (): void => {
    const syntheticSchema = {
      definitions: {
        demoWidgetComponent: {
          type: 'object',
          properties: {
            props: {
              type: 'object',
              properties: {
                showBadge: { type: 'boolean' },
                density: { type: 'string', enum: ['compact', 'comfortable'] },
                complexRule: { type: 'object', properties: { nested: { type: 'array' } } },
              },
            },
          },
        },
      },
    };
    const v1 = inspectComponentSchema(
      'demoWidget',
      { complexRule: { nested: [1] } },
      syntheticSchema,
    );
    expect(v1.scalars.map((s): string => s.key)).toEqual(['showBadge', 'density']);
    expect(v1.scalars[1].choices?.map((c): string => c.value)).toEqual(['compact', 'comfortable']);
    expect(v1.complexFallbacks.map((c): string => c.key)).toEqual(['complexRule']);

    // Simulate schema evolution: delete showBadge, add 'spacious' to density, add new scalar maxItems
    const v2Schema = {
      definitions: {
        demoWidgetComponent: {
          type: 'object',
          properties: {
            props: {
              type: 'object',
              properties: {
                density: { type: 'string', enum: ['compact', 'comfortable', 'spacious'] },
                maxItems: { type: 'integer', minimum: 1 },
                complexRule: { type: 'object', properties: { nested: { type: 'array' } } },
              },
            },
          },
        },
      },
    };
    const v2 = inspectComponentSchema('demoWidget', { complexRule: { nested: [1] } }, v2Schema);
    expect(v2.scalars.map((s): string => s.key)).toEqual(['density', 'maxItems']);
    expect(v2.scalars[0].choices?.map((c): string => c.value)).toEqual([
      'compact',
      'comfortable',
      'spacious',
    ]);
  });

  it('applies scalar edit atomically while preserving complex Tier 3 fields untouched', (): void => {
    const created = createCanvasAuthoringDraft(propertyFixture());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const edited = applySchemaScalarEdit(
      created.draft,
      { sectionId: 's', componentId: 'bar' },
      'rounded',
      true,
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) {
      return;
    }
    const sections = edited.draft.pageDocument.sections as Array<{
      components: Array<{ id: string; props: Record<string, unknown> }>;
    }>;
    const bar = requireFixtureValue(
      sections[0].components.find((c): boolean => c.id === 'bar'),
      '柱状图',
    );
    expect(bar.props.rounded).toBe(true);
    expect(bar.props.actions).toEqual(propertyFixture().sections[0].components[2].props.actions);
  });

  it('provides Chinese labels for every valueFormatPreset', (): void => {
    for (const preset of valueFormatPresets) {
      expect(VALUE_FORMAT_LABELS[preset], `missing label for ${preset}`).toBeTruthy();
    }
  });

  it('moves table columns cleanly and edits column-level click navigation & sorting', (): void => {
    const overview: {
      sections: Array<{
        components: Array<{ id: string; props: { columns: Array<{ title?: string }> } }>;
      }>;
    } = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const locator = { sectionId: 'overview-content', componentId: 'global-overview-table' };
    const beforeCols = requireFixtureValue(
      overview.sections[1].components.find(
        (component): boolean => component.id === locator.componentId,
      ),
      '移动前的表格',
    ).props.columns;

    const moved = moveTableColumn(created.draft, locator, 0, 1);
    expect(moved.ok).toBe(true);
    if (!moved.ok) {
      return;
    }
    const afterTable = requireFixtureValue(
      (
        moved.draft.pageDocument.sections as Array<{
          components: Array<{
            id: string;
            props: {
              columns: Array<{ title?: string; sortable?: boolean; navigate?: { page: string } }>;
            };
          }>;
        }>
      )[1].components.find((c): boolean => c.id === 'global-overview-table'),
      '移动后的表格',
    );
    expect(afterTable.props.columns[0].title).toBe(beforeCols[1].title);
    expect(afterTable.props.columns[1].title).toBe(beforeCols[0].title);

    const updated = editTableColumn(moved.draft, locator, [0], {
      sortable: false,
      clickMode: 'navigate',
      targetPageId: 'business-decision-all-details',
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) {
      return;
    }
    const col0 = requireFixtureValue(
      (
        updated.draft.pageDocument.sections as Array<{
          components: Array<{
            id: string;
            props: {
              columns: Array<{ sortable?: boolean; link?: boolean; navigate?: { href: string } }>;
            };
          }>;
        }>
      )[1].components.find((c): boolean => c.id === 'global-overview-table'),
      '更新后的首列',
    ).props.columns[0];
    expect(col0.sortable).toBe(false);
    expect(col0.link).toBe(true);
    expect(col0.navigate).toEqual({ href: '/pages/business-decision-all-details' });
  });

  it('edits iocHeader title and page-level filter checkboxes cleanly', (): void => {
    const overview: unknown = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const locator = { sectionId: 'overview-header', componentId: 'contract-header' };
    const edited = editIocHeader(created.draft, locator, {
      title: '合同商务驾驶舱',
      filterIds: ['mtime'],
    });
    expect(edited.ok).toBe(true);
    if (!edited.ok) {
      return;
    }
    const header = (
      edited.draft.pageDocument.sections as Array<{
        components: Array<{
          id: string;
          props: { identity: { title: string }; components: Array<{ type: string }> };
        }>;
      }>
    )[0].components[0];
    expect(header.props.identity.title).toBe('合同商务驾驶舱');
    expect(header.props.components.some((c): boolean => c.type === 'filterControl')).toBe(true);
  });

  it('projects and edits 6.144 metricCard with filterTable losslessly and exposes Chinese labels', (): void => {
    expect(businessPropLabel('filterTable')).toBe('联动表格表头筛选');
    expect(businessPropLabel('followFilters')).toBe('跟随表头筛选');
    expect(businessPropLabel('byMember')).toBe('按合并成员汇总');
    expect(businessPropLabel('sum')).toBe('汇总求和');
    expect(businessPropLabel('ratio')).toBe('汇总比率');

    const doc: unknown = JSON.parse(readFileSync(UNION_FILTER_PAGE_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(doc);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const commercialLocator = {
      sectionId: 'union-pinned-metric-filter',
      componentId: 'upm-kpi-commercial-card',
    };
    const allLocator = { sectionId: 'union-pinned-metric-filter', componentId: 'upm-kpi-all-card' };

    const kpiSection = requireFixtureValue(
      (
        created.draft.pageDocument.sections as Array<{
          id: string;
          components: Array<{ id: string; props: Record<string, unknown> }>;
        }>
      ).find((s): boolean => s.id === 'union-pinned-metric-filter'),
      '指标分区',
    );
    const commercialProps = requireFixtureValue(
      kpiSection.components.find((c): boolean => c.id === 'upm-kpi-commercial-card'),
      '经营指标卡',
    ).props;
    const inspection = inspectComponentSchema('metricCard', commercialProps);
    expect(inspection.type).toBe('metricCard');
    expect(inspection.scalars.some((field): boolean => field.key === 'showTrendArrows')).toBe(true);

    const rowEdited = editProperty(created.draft, commercialLocator, {
      kind: 'metric-row',
      rows: 'rows',
      index: 0,
      field: 'label',
      value: '商务决策有效占比',
    });
    expect(rowEdited.ok).toBe(true);
    if (!rowEdited.ok) {
      return;
    }

    const scalarEdited = applySchemaScalarEdit(
      rowEdited.draft,
      allLocator,
      'showTrendArrows',
      false,
    );
    expect(scalarEdited.ok).toBe(true);
    if (!scalarEdited.ok) {
      return;
    }

    const afterSection = requireFixtureValue(
      (
        scalarEdited.draft.pageDocument.sections as Array<{
          id: string;
          components: Array<{ id: string; props: Record<string, unknown> }>;
        }>
      ).find((s): boolean => s.id === 'union-pinned-metric-filter'),
      '修改后的指标分区',
    );
    const commercialAfter = requireFixtureValue(
      afterSection.components.find((c): boolean => c.id === 'upm-kpi-commercial-card'),
      '修改后的经营指标卡',
    );
    const allAfter = requireFixtureValue(
      afterSection.components.find((c): boolean => c.id === 'upm-kpi-all-card'),
      '修改后的全部指标卡',
    );

    expect(
      (commercialAfter.props.rows as Array<{ label: string; action: unknown }>)[0],
    ).toMatchObject({
      label: '商务决策有效占比',
      action: {
        on: 'click',
        selectTab: { componentId: 'upm-detail-tabs', tabId: 'decision-tab' },
        filterTable: {
          componentId: 'upm-union-decision-table',
          field: 'biz-type',
          values: ['商务'],
        },
      },
    });
    expect(allAfter.props.showTrendArrows).toBe(false);
    expect((allAfter.props.rows as Array<{ action: unknown }>)[0].action).toEqual({
      on: 'click',
      filterTable: {
        componentId: 'upm-union-decision-table',
        field: 'biz-type',
        values: ['商务', '合同'],
      },
    });
  });
});

describe('属性编辑器的选择失效和分组列边界', (): void => {
  const created = createCanvasAuthoringDraft({
    ...propertyFixture(),
    schemaVersion: versionPolicy.current,
  });
  if (!created.ok) {
    throw new Error(created.message);
  }
  const draft = created.draft;
  const table = { sectionId: 's', componentId: 'table' };
  const bar = { sectionId: 's', componentId: 'bar' };

  it('不允许把失效组件、多值配置或表格专属编辑写到其他类型', (): void => {
    const original = structuredClone(draft);
    const missing = { ...bar, sectionId: 'gone' };
    expect(applySchemaScalarEdit(draft, missing, 'rounded', false)).toMatchObject({ ok: false });
    expect(applySchemaScalarEdit(draft, bar, 'actions', '')).toMatchObject({ ok: false });
    expect(editTableColumn(draft, bar, [0], { title: '标题' })).toMatchObject({ ok: false });
    expect(editIocHeader(draft, bar, { title: '标题' })).toMatchObject({ ok: false });
    expect(moveTableColumn(draft, bar, 0, 1)).toMatchObject({ ok: false });
    expect(draft).toEqual(original);
    const rounded = applySchemaScalarEdit(draft, bar, 'rounded', true);
    if (!rounded.ok) {
      throw new Error(rounded.message);
    }
    expect(applySchemaScalarEdit(rounded.draft, bar, 'rounded', undefined)).toEqual({
      ok: true,
      draft,
    });
  });

  it('错误列位置不移动分组，列设置只接受叶列', (): void => {
    for (const [from, to] of [
      [-1, 0],
      [0, -1],
      [1, 0],
      [0, 1],
      [0, 0],
    ]) {
      const result = moveTableColumn(draft, table, from, to);
      if (!result.ok) {
        throw new Error(result.message);
      }
      expect(result.draft).toBe(draft);
    }
    for (const path of [[], [0], [0, 0, 0], [0, -1], [0, 2]]) {
      expect(editTableColumn(draft, table, path, { align: 'left' })).toEqual({
        ok: false,
        message: '未找到指定表格列。',
      });
    }
    const cleared = editTableColumn(draft, table, [0, 1], { width: undefined });
    if (!cleared.ok) {
      throw new Error(cleared.message);
    }
    const restored = editTableColumn(cleared.draft, table, [0, 1], {
      width: 120,
      clickMode: 'none',
    });
    expect(restored).toEqual({ ok: true, draft });
  });

  it('属性定义缺失时不创建控件，组合属性保留首个同名声明', (): void => {
    expect(inspectComponentSchema('missing', {}, {}).scalars).toEqual([]);
    const props = {
      oneOf: [
        null,
        { properties: { invalid: null, fixed: { const: 'auto' } } },
        { properties: { fixed: { type: 'number' }, amount: { type: 'integer', minimum: 0 } } },
      ],
    };
    const schema = { definitions: { suiteComponent: { properties: { props } } } };
    expect(inspectComponentSchema('suite', {}, schema).scalars).toMatchObject([
      { key: 'fixed', kind: 'choice' },
      { key: 'amount', kind: 'number' },
    ]);
  });
});

interface SampleComponentLocation {
  type: string;
  file: string;
  document: Record<string, unknown>;
  sectionId: string;
  componentId: string;
  dynamicTitle: boolean;
}

function recordPageSamples(file: string, found: Map<string, SampleComponentLocation>): void {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const sections = Array.isArray(doc.sections)
    ? (doc.sections as Array<Record<string, unknown>>)
    : [];
  for (const section of sections) {
    const sectionId = typeof section.id === 'string' ? section.id : '';
    const components = Array.isArray(section.components)
      ? (section.components as Array<Record<string, unknown>>)
      : [];
    for (const comp of components) {
      const type = typeof comp.type === 'string' ? comp.type : '';
      const componentId = typeof comp.id === 'string' ? comp.id : '';
      if (!type || !componentId || !sectionId) {
        continue;
      }
      const compProps = (comp.props as Record<string, unknown> | undefined) ?? null;
      const dynamicTitle = hasDynamicComponentTitle(type, compProps);
      const existing = found.get(type);
      if (!existing || (!dynamicTitle && existing.dynamicTitle)) {
        found.set(type, { type, file, document: doc, sectionId, componentId, dynamicTitle });
      }
    }
  }
}

function collectSamplePagesForAllTypes(): Map<string, SampleComponentLocation> {
  const found = new Map<string, SampleComponentLocation>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name.endsWith('.json')) {
        recordPageSamples(full, found);
      }
    }
  };
  walk(resolve(process.cwd(), 'pages'));
  return found;
}

describe('20 类组件编辑器静态契约、往返与覆盖矩阵防线', (): void => {
  const defs = (pageSchema as { definitions?: Record<string, unknown> }).definitions ?? {};
  const schemaComponentTypes = Object.keys(defs)
    .filter((k): boolean => k.endsWith('Component'))
    .map((k): string => k.slice(0, -'Component'.length))
    .sort();
  const registryTypes = Object.keys(COMPONENT_EDITOR_REGISTRY).sort();
  const CJK_PATTERN = /[\u4e00-\u9fff]/u;

  it('COMPONENT_EDITOR_REGISTRY 与 pageSchema 的全部 20 类组件严格一一对应，且与 README 覆盖矩阵同步', (): void => {
    expect(registryTypes).toEqual(schemaComponentTypes);
    const readme = readFileSync(
      resolve(process.cwd(), 'apps/platform/src/lib/workbench/editing/README.md'),
      'utf8',
    );
    for (const type of registryTypes) {
      expect(readme, `README 覆盖矩阵缺少组件 ${type}`).toContain(`| \`${type}\` |`);
    }
  });

  it.each(registryTypes)(
    '静态契约：组件 %s 零裸英文标签、零 const 伪下拉且 titleAccess 与 Schema 一致',
    (type): void => {
      const spec = COMPONENT_EDITOR_REGISTRY[type as keyof typeof COMPONENT_EDITOR_REGISTRY];
      const propsSchema = componentSchemaProps(type);

      if (spec.titleAccess === 'props.title') {
        expect(Object.hasOwn(propsSchema, 'title')).toBe(true);
      } else if (spec.titleAccess === 'props.identity.title') {
        expect(Object.hasOwn(propsSchema, 'identity')).toBe(true);
      } else {
        expect(Object.hasOwn(propsSchema, 'title')).toBe(false);
      }

      const scalars = projectInspectorScalars(type, {}, new Set());
      for (const field of scalars) {
        expect(field.isConst, `${type}.${field.key} 不应暴露 const 伪下拉`).not.toBe(true);
        expect(
          CJK_PATTERN.test(field.label),
          `${type}.${field.key} 缺少中文标签（当前为 ${field.label}）`,
        ).toBe(true);
        for (const choice of field.choices ?? []) {
          expect(
            CJK_PATTERN.test(choice.label),
            `${type}.${field.key} 枚举 ${choice.value} 缺少中文标签（当前为 ${choice.label}）`,
          ).toBe(true);
        }
      }
    },
  );

  it('20 类真实 pages/ 样例全量往返：读回标题一致、编辑过校验且兄弟组件与数据源无污染', (): void => {
    const samples = collectSamplePagesForAllTypes();
    for (const type of registryTypes) {
      const sample = requireFixtureValue(samples.get(type), `真实页面样例 ${type}`);
      const spec = COMPONENT_EDITOR_REGISTRY[type as keyof typeof COMPONENT_EDITOR_REGISTRY];
      const created = createCanvasAuthoringDraft(sample.document);
      expect(created.ok, `${type} 创建草稿失败: ${sample.file}`).toBe(true);
      if (!created.ok) {
        continue;
      }
      const locator = { sectionId: sample.sectionId, componentId: sample.componentId };
      const view = requireFixtureValue(
        workbenchPageViewModel(created.draft.pageDocument).components.find(
          (item): boolean => item.componentId === locator.componentId,
        ),
        `${type} 视图投影`,
      );
      const rawComp = requireFixtureValue(
        (
          created.draft.pageDocument.sections as Array<{
            id: string;
            components: Array<Record<string, unknown>>;
          }>
        )
          .find((s): boolean => s.id === locator.sectionId)
          ?.components.find((c): boolean => c.id === locator.componentId),
        `${type} 原始组件`,
      );
      expect(view.title).toBe(readComponentTitle(rawComp));

      // 标题往返（不支持标题的组件必须原子拒绝）
      const titleEdited = editComponent(created.draft, locator, { title: `往返标题-${type}` });
      if (spec.titleAccess === 'none') {
        expect(titleEdited.ok).toBe(false);
      } else {
        expect(titleEdited.ok, `${type} 改标题失败`).toBe(true);
        if (titleEdited.ok) {
          expect(validate(titleEdited.draft.pageDocument)).toEqual([]);
          const reopened = createCanvasAuthoringDraft(titleEdited.draft.pageDocument);
          expect(reopened.ok).toBe(true);
          if (reopened.ok) {
            const afterView = workbenchPageViewModel(reopened.draft.pageDocument).components.find(
              (item): boolean => item.componentId === locator.componentId,
            );
            expect(afterView?.title).toBe(`往返标题-${type}`);
          }
          expect(titleEdited.draft.pageDocument.dataSources).toEqual(
            created.draft.pageDocument.dataSources,
          );
        }
      }

      // 宽度约束：iocHeader 锁定全宽，其余组件校验无重复投影键
      if (!spec.resizable) {
        expect(editComponent(created.draft, locator, { span: 6 }).ok).toBe(false);
      }
      const controls = propertyControls(created.draft, locator);
      const covered = new Set(controls.map((c): string => c.id));
      if (covered.has('chart-empty')) {
        covered.add('emptyBehavior');
      }
      const extraScalars = projectInspectorScalars(
        type,
        (rawComp.props as Record<string, unknown> | undefined) ?? null,
        covered,
      );
      const extraKeys = extraScalars.map((s): string => s.key);
      expect(new Set(extraKeys).size).toBe(extraKeys.length);
    }
  });

  it('iocHeader 支持标题回显、动态标题检测、样式与内建控件编辑，且旧版根页头可一键迁移', (): void => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8')) as Record<
      string,
      unknown
    >;
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const locator = { sectionId: 'overview-header', componentId: 'contract-header' };
    const updated = editIocHeader(created.draft, locator, {
      title: '新版驾驶舱顶栏',
      note: '口径说明',
      readOnly: true,
      back: 'auto',
      presentation: { density: 'compact', layout: 'stacked' },
      builtinControl: { type: 'keyOfficeFilter', enabled: true },
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) {
      return;
    }
    const view = workbenchPageViewModel(updated.draft.pageDocument).components.find(
      (c): boolean => c.componentId === locator.componentId,
    );
    expect(view?.title).toBe('新版驾驶舱顶栏');
    expect(
      hasDynamicComponentTitle('iocHeader', {
        identity: { title: { template: '{region} 概览' } },
      }),
    ).toBe(true);

    // 构造旧版根级 iocHeader 文档并验证一键迁移
    const legacyDoc: Record<string, unknown> = {
      schemaVersion: '6.80',
      id: 'legacy-root-header-demo',
      layout: 'dashboard',
      dataSources: {},
      iocHeader: { identity: { title: '旧版根级页头' }, note: '旧备注' },
      sections: [
        {
          id: 'content',
          components: [
            {
              id: 'note-1',
              type: 'text',
              layout: { span: 12 },
              props: { title: '说明', body: '正文' },
            },
          ],
        },
      ],
    };
    const legacyDraft = createCanvasAuthoringDraft(legacyDoc);
    expect(legacyDraft.ok).toBe(true);
    if (!legacyDraft.ok) {
      return;
    }
    expect(hasLegacyRootHeader(legacyDraft.draft.canvasDocument)).toBe(true);
    const migrated = migrateLegacyHeaderInDraft(legacyDraft.draft);
    expect(migrated.ok).toBe(true);
    if (!migrated.ok) {
      return;
    }
    expect(hasLegacyRootHeader(migrated.draft.canvasDocument)).toBe(false);
    const migratedView = workbenchPageViewModel(migrated.draft.pageDocument);
    expect(migratedView.components[0]).toMatchObject({
      componentType: 'iocHeader',
      title: '旧版根级页头',
    });
  });

  it('支持编辑与清空分区标题，以及编辑与重排 tabContainer 页签标题', (): void => {
    const doc: Record<string, unknown> = {
      schemaVersion: versionPolicy.current,
      id: 'section-and-tab-title-demo',
      layout: 'dashboard',
      meta: { title: '原始页面标题' },
      dataSources: {},
      sections: [
        {
          id: 'main-sec',
          title: '原始分区标题',
          components: [
            {
              id: 'tabs-1',
              type: 'tabContainer',
              layout: { span: 12 },
              props: {
                title: '明细容器',
                tabs: [
                  {
                    id: 'tab-a',
                    label: '总览',
                    components: [
                      { id: 't1', type: 'text', layout: { span: 12 }, props: { body: '内容 A' } },
                    ],
                  },
                  {
                    id: 'tab-b',
                    label: '详情',
                    components: [
                      { id: 't2', type: 'text', layout: { span: 12 }, props: { body: '内容 B' } },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const created = createCanvasAuthoringDraft(doc);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const secUpdated = editSectionTitle(created.draft, 'main-sec', '经营概览分区');
    expect(secUpdated.ok).toBe(true);
    if (!secUpdated.ok) {
      return;
    }
    expect(secUpdated.draft.authoringSections[0]?.title).toBe('经营概览分区');

    const secCleared = editSectionTitle(secUpdated.draft, 'main-sec', '   ');
    expect(secCleared.ok).toBe(true);
    if (!secCleared.ok) {
      return;
    }
    expect(secCleared.draft.authoringSections[0]?.title).toBeUndefined();
    expect(editSectionTitle(secCleared.draft, 'missing', 'x')).toMatchObject({ ok: false });

    const locator = { sectionId: 'main-sec', componentId: 'tabs-1' };
    expect(editTabLabel(created.draft, locator, 0, '  ')).toMatchObject({ ok: false });

    const labelEdited = editTabLabel(created.draft, locator, 0, '经营总览');
    expect(labelEdited.ok).toBe(true);
    if (!labelEdited.ok) {
      return;
    }
    const moved = moveTabItem(labelEdited.draft, locator, 0, 1);
    expect(moved.ok).toBe(true);
    if (!moved.ok) {
      return;
    }
    const tabs = (
      moved.draft.pageDocument.sections as Array<{
        components: Array<{ props: { tabs: Array<{ id: string; label: string }> } }>;
      }>
    )[0].components[0].props.tabs;
    expect(tabs.map((item): string => item.label)).toEqual(['详情', '经营总览']);
    expect(validate(moved.draft.pageDocument)).toEqual([]);
  });
});

interface RatchetComponentEntry {
  totalFields: number;
  editableFields: number;
  compiled: number;
  collection: number;
  custom: number;
  protected: number;
  hidden: number;
  editLevel: 'summary' | 'partial' | 'full';
  browserVerified: boolean;
}

interface RatchetLedgerFile {
  format: string;
  adr: string;
  totals: {
    components: number;
    totalFields: number;
    editableFields: number;
    compiled: number;
    collection: number;
    custom: number;
    protected: number;
    hidden: number;
    browserVerified: number;
  };
  components: Record<string, RatchetComponentEntry>;
}

interface ParsedReadmeRow {
  type: string;
  titleAccess: string;
  resizable: boolean;
  dataTabLabel: string | null;
  editLevel: string;
  coverageRatio: string;
}

function parseReadmeCoverageRows(readme: string): Map<string, ParsedReadmeRow> {
  const rows = new Map<string, ParsedReadmeRow>();
  const rowPattern =
    /^\|\s*`(?<type>[a-zA-Z]+)`\s*\|\s*`(?<titleAccess>[^`]+)`\s*\|\s*(?<resizable>[^|]+)\|\s*(?<tab>[^|]+)\|\s*`(?<editLevel>[^`]+)`\s*\|\s*`(?<ratio>\d+\/\d+)`\s*\|/u;
  for (const line of readme.split(/\r?\n/u)) {
    const match = rowPattern.exec(line.trim());
    if (!match?.groups) {
      continue;
    }
    const tabText = match.groups.tab.trim();
    rows.set(match.groups.type, {
      type: match.groups.type,
      titleAccess: match.groups.titleAccess,
      resizable: match.groups.resizable.trim().startsWith('是'),
      dataTabLabel: tabText === '无' ? null : tabText,
      editLevel: match.groups.editLevel,
      coverageRatio: match.groups.ratio,
    });
  }
  return rows;
}

function findComponentProps(
  document: Record<string, unknown>,
  locator: ComponentLocator,
): Record<string, unknown> {
  const comp = requireFixtureValue(
    findComponent(document, locator),
    `组件 ${locator.sectionId}/${locator.componentId}`,
  );
  return (comp.props as Record<string, unknown>) ?? {};
}

function snapshotSiblings(
  document: Record<string, unknown>,
  locator: ComponentLocator,
): Array<{ sectionId: string; component: unknown }> {
  const sections = (document.sections as Array<Record<string, unknown>>) ?? [];
  const siblings: Array<{ sectionId: string; component: unknown }> = [];
  for (const section of sections) {
    const sectionId = String(section.id ?? '');
    const components = (section.components as Array<Record<string, unknown>>) ?? [];
    for (const comp of components) {
      if (sectionId === locator.sectionId && comp.id === locator.componentId) {
        continue;
      }
      siblings.push({ sectionId, component: comp });
    }
  }
  return siblings;
}

function snapshotProtectedProps(
  props: Record<string, unknown>,
  type: keyof typeof COMPONENT_FIELD_LEDGER,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, binding] of Object.entries(COMPONENT_FIELD_LEDGER[type])) {
    if (binding.kind === 'protected' && Object.hasOwn(props, key)) {
      result[key] = props[key];
    }
  }
  return result;
}

function matchesFilterOptions(
  filterDef: Record<string, unknown>,
  props: Record<string, unknown>,
): boolean {
  const options = Array.isArray(props.options)
    ? (props.options as Array<Record<string, unknown>>)
    : [];
  if (options.length === 0) {
    return true;
  }
  const allowed = new Set(options.map((opt): unknown => opt.value));
  const rawDefault = filterDef.default;
  if (rawDefault === undefined) {
    return true;
  }
  const defaults = Array.isArray(rawDefault) ? rawDefault : [rawDefault];
  return defaults.every((item): boolean => allowed.has(item));
}

function pickDimensionFilterCandidate(
  document: Record<string, unknown>,
  props: Record<string, unknown>,
  control: CompiledFieldControl,
): string {
  const rawFilters = Array.isArray(document.filters)
    ? (document.filters as Array<Record<string, unknown>>)
    : [];
  const validDimIds = new Set(
    rawFilters
      .filter(
        (item): boolean =>
          item.type === 'dimension' && !item.hierarchy && matchesFilterOptions(item, props),
      )
      .map((item): string => String(item.id ?? '')),
  );
  const candidates = (control.choices ?? [])
    .map((item): string => item.value)
    .filter((id): boolean => validDimIds.has(id));
  const alt = candidates.find((id): boolean => id !== String(control.value ?? ''));
  return alt ?? candidates[0] ?? String(control.value ?? '');
}

function pickChoiceValue(control: CompiledFieldControl): unknown {
  const nonEmpty = (control.choices ?? []).filter((item): boolean => item.value !== '');
  const alt = nonEmpty.find((item): boolean => item.value !== String(control.value ?? ''));
  return alt ? alt.value : (nonEmpty[0]?.value ?? control.value);
}

function pickNumberValue(control: CompiledFieldControl): number {
  if (control.key === 'min') {
    return 1;
  }
  if (control.key === 'max') {
    return 10;
  }
  return Math.max(control.min ?? 1, 200);
}

function pickNextCompiledValue(
  type: string,
  document: Record<string, unknown>,
  props: Record<string, unknown>,
  control: CompiledFieldControl,
): unknown {
  if (control.controlKind === 'switch') {
    return type === 'categoryBreakdown' && control.key === 'swatches'
      ? false
      : !Boolean(control.value);
  }
  if (control.semanticKind === 'ref.pageFilter') {
    return pickDimensionFilterCandidate(document, props, control);
  }
  if (['segmented', 'select', 'preset'].includes(control.controlKind)) {
    return pickChoiceValue(control);
  }
  if (control.controlKind === 'number') {
    return pickNumberValue(control);
  }
  if (control.semanticKind === 'string.plain') {
    return control.key === 'tipCode' ? 'KPI_CODE_01' : 'tab_view';
  }
  return control.controlKind === 'textarea'
    ? '第一行业务分析说明\n第二行业务补充说明'
    : '往返校验中文标题';
}

function clearMetricRowDefinitions(props: Record<string, unknown>): void {
  props.title = '指标口径卡片';
  delete props.tipCode;
  delete props.definition;
  for (const rowListKey of ['rows', 'secondaryRows'] as const) {
    const rows = props[rowListKey];
    if (!Array.isArray(rows)) {
      continue;
    }
    for (const row of rows as Array<Record<string, unknown>>) {
      delete row.showDefinition;
      delete row.definition;
    }
  }
}

function prepareBarChartValueLabelsDraft(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
): CanvasAuthoringDraft {
  const step1 = applyCompiledFieldEdit(draft, locator, 'showSegmentLabels', undefined);
  const step2 = step1.ok
    ? applyCompiledFieldEdit(step1.draft, locator, 'showStackTotalLabels', undefined)
    : step1;
  return step2.ok ? step2.draft : draft;
}

function prepareDraftForProtocolPrecondition(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  type: string,
  key: string,
): CanvasAuthoringDraft {
  if (type === 'barChart' && key === 'showValueLabels') {
    return prepareBarChartValueLabelsDraft(draft, locator);
  }
  if (type === 'lineChart' && key === 'showValueLabels') {
    const step = applyCompiledFieldEdit(draft, locator, 'showPointLabels', false);
    return step.ok ? step.draft : draft;
  }
  if (type === 'metricCard' && (key === 'tipCode' || key === 'definition')) {
    const cloned = structuredClone(draft.pageDocument);
    if (key === 'definition') {
      cloned.schemaVersion = '6.154';
    }
    const props =
      (findComponent(cloned, locator)?.props as Record<string, unknown> | undefined) ?? null;
    if (props) {
      clearMetricRowDefinitions(props);
    }
    const rebuilt = createCanvasAuthoringDraft(cloned);
    return rebuilt.ok ? rebuilt.draft : draft;
  }
  return draft;
}

function assertCompiledFieldRoundTrip(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  type: keyof typeof COMPONENT_FIELD_LEDGER,
  control: CompiledFieldControl,
): void {
  const baseDraft = prepareDraftForProtocolPrecondition(draft, locator, type, control.key);
  const baseProps = findComponentProps(baseDraft.pageDocument, locator);
  const nextValue = pickNextCompiledValue(type, baseDraft.pageDocument, baseProps, control);
  const beforeDataSources = structuredClone(baseDraft.pageDocument.dataSources);
  const beforeSiblings = structuredClone(snapshotSiblings(baseDraft.pageDocument, locator));
  const beforeProtected = structuredClone(snapshotProtectedProps(baseProps, type));

  const edited = applyCompiledFieldEdit(baseDraft, locator, control.key, nextValue);
  expect(edited.ok, `${type}.${control.key} 写入 ${String(nextValue)} 失败`).toBe(true);
  if (!edited.ok) {
    return;
  }
  expect(validate(edited.draft.pageDocument), `${type}.${control.key} 校验失败`).toEqual([]);
  expect(edited.draft.pageDocument.dataSources).toEqual(beforeDataSources);
  expect(snapshotSiblings(edited.draft.pageDocument, locator)).toEqual(beforeSiblings);
  expect(
    snapshotProtectedProps(findComponentProps(edited.draft.pageDocument, locator), type),
  ).toEqual(beforeProtected);

  const reopened = createCanvasAuthoringDraft(edited.draft.pageDocument);
  expect(reopened.ok, `${type}.${control.key} 重开草稿失败`).toBe(true);
  if (reopened.ok) {
    const recompiled = compileComponentControls(reopened.draft, locator);
    const readBack = [...recompiled.styleControls, ...recompiled.dataControls].find(
      (item): boolean => item.key === control.key,
    );
    expect(readBack, `${type}.${control.key} 重开后丢失控件`).toBeDefined();
    expect(readBack?.value, `${type}.${control.key} 重开后读回值不一致`).toEqual(nextValue);
  }

  if (control.optional) {
    const draftForClear =
      type === 'aiSummary' && control.key === 'promptTemplate'
        ? (() => {
            const withBody = applyCompiledFieldEdit(edited.draft, locator, 'body', '静态摘要正文');
            return withBody.ok ? withBody.draft : edited.draft;
          })()
        : edited.draft;
    const cleared = applyCompiledFieldEdit(draftForClear, locator, control.key, undefined);
    expect(cleared.ok, `${type}.${control.key} 清除可选属性失败`).toBe(true);
    if (cleared.ok) {
      expect(validate(cleared.draft.pageDocument), `${type}.${control.key} 清除后校验失败`).toEqual(
        [],
      );
      const afterClearProps = findComponentProps(cleared.draft.pageDocument, locator);
      expect(Object.hasOwn(afterClearProps, control.key)).toBe(false);
    }
  }
}

function assertInvalidInputsRejected(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  type: keyof typeof COMPONENT_FIELD_LEDGER,
  controls: readonly CompiledFieldControl[],
): void {
  const original = structuredClone(draft);
  for (const control of controls) {
    if (control.semanticKind === 'number.bounded') {
      expect(applyCompiledFieldEdit(draft, locator, control.key, Number.NaN)).toMatchObject({
        ok: false,
      });
      if (control.min !== undefined) {
        expect(applyCompiledFieldEdit(draft, locator, control.key, control.min - 10)).toMatchObject(
          { ok: false },
        );
      }
    }
  }
  const protectedKey = Object.entries(COMPONENT_FIELD_LEDGER[type]).find(
    ([, binding]): boolean => binding.kind === 'protected',
  )?.[0];
  if (protectedKey) {
    expect(applyCompiledFieldEdit(draft, locator, protectedKey, 'illegal')).toMatchObject({
      ok: false,
    });
  }
  expect(draft).toEqual(original);
}

describe('ADR-0134 四方契约一致性、全字段自动往返矩阵与缺口/集合回归', (): void => {
  const CJK_PATTERN = /[\u4e00-\u9fff]/u;

  it('pageSchema、componentFieldManifest、COMPONENT_FIELD_LEDGER、COMPONENT_EDITOR_REGISTRY、README 与棘轮台账六方 1:1 一致', (): void => {
    const defs = (pageSchema as { definitions?: Record<string, unknown> }).definitions ?? {};
    const schemaTypes = Object.keys(defs)
      .filter((key): boolean => key.endsWith('Component'))
      .map((key): string => key.slice(0, -'Component'.length))
      .sort();
    const manifestTypes = Object.keys(componentFieldManifest).sort();
    const ledgerTypes = Object.keys(COMPONENT_FIELD_LEDGER).sort();
    const registryTypes = Object.keys(COMPONENT_EDITOR_REGISTRY).sort();
    const ratchet = JSON.parse(
      readFileSync(resolve(process.cwd(), 'tools/scripts/inspector-coverage-ratchet.json'), 'utf8'),
    ) as RatchetLedgerFile;
    const ratchetTypes = Object.keys(ratchet.components).sort();
    const readme = readFileSync(
      resolve(process.cwd(), 'apps/platform/src/lib/workbench/editing/README.md'),
      'utf8',
    );
    const readmeRows = parseReadmeCoverageRows(readme);

    expect(schemaTypes.length).toBe(20);
    expect(manifestTypes).toEqual(schemaTypes);
    expect(ledgerTypes).toEqual(schemaTypes);
    expect(registryTypes).toEqual(schemaTypes);
    expect(ratchetTypes).toEqual(schemaTypes);
    expect([...readmeRows.keys()].sort()).toEqual(schemaTypes);

    const coverageSummary = summarizeLedgerCoverage();
    let totalFields = 0;
    let editableFields = 0;
    let compiledTotal = 0;
    let collectionTotal = 0;
    let customTotal = 0;
    let protectedTotal = 0;
    let hiddenTotal = 0;
    let browserVerifiedTotal = 0;

    for (const type of schemaTypes as Array<keyof typeof COMPONENT_FIELD_LEDGER>) {
      const schemaKeys = Object.keys(componentSchemaProps(type)).sort();
      const manifestKeys = Object.keys(componentFieldManifest[type]).sort();
      const ledgerKeys = Object.keys(COMPONENT_FIELD_LEDGER[type]).sort();
      expect(manifestKeys, `${type} manifest 字段与 pageSchema 不一致`).toEqual(schemaKeys);
      expect(ledgerKeys, `${type} ledger 字段与 pageSchema 不一致`).toEqual(schemaKeys);

      const summary = coverageSummary[type];
      const spec = COMPONENT_EDITOR_REGISTRY[type];
      const ratchetEntry = ratchet.components[type];
      expect(ratchetEntry).toMatchObject({
        totalFields: summary.total,
        editableFields: summary.editable,
        compiled: summary.compiled,
        collection: summary.collection,
        custom: summary.custom,
        protected: summary.protected,
        hidden: summary.hidden,
        editLevel: spec.editLevel,
      });

      const readmeRow = requireFixtureValue(readmeRows.get(type), `README 覆盖行 ${type}`);
      expect(readmeRow.titleAccess).toBe(spec.titleAccess);
      expect(readmeRow.resizable).toBe(spec.resizable);
      expect(readmeRow.dataTabLabel).toBe(spec.dataTabLabel);
      expect(readmeRow.editLevel).toBe(spec.editLevel);
      expect(readmeRow.coverageRatio).toBe(`${summary.editable}/${summary.total}`);

      totalFields += ratchetEntry.totalFields;
      editableFields += ratchetEntry.editableFields;
      compiledTotal += ratchetEntry.compiled;
      collectionTotal += ratchetEntry.collection;
      customTotal += ratchetEntry.custom;
      protectedTotal += ratchetEntry.protected;
      hiddenTotal += ratchetEntry.hidden;
      if (ratchetEntry.browserVerified) {
        browserVerifiedTotal += 1;
      }
    }

    expect(ratchet.totals).toEqual({
      components: schemaTypes.length,
      totalFields,
      editableFields,
      compiled: compiledTotal,
      collection: collectionTotal,
      custom: customTotal,
      protected: protectedTotal,
      hidden: hiddenTotal,
      browserVerified: browserVerifiedTotal,
    });
  });

  it('20 类真实 pages/ 样例 × 全量 compiled 字段自动往返矩阵：合法写入、重开读回、无损隔离、清空删键与非法原子拒绝', (): void => {
    const samples = collectSamplePagesForAllTypes();
    const coverageSummary = summarizeLedgerCoverage();
    const expectedCompiledCount = Object.values(coverageSummary).reduce(
      (sum, item): number => sum + item.compiled,
      0,
    );
    let testedCompiledFields = 0;

    for (const type of Object.keys(COMPONENT_FIELD_LEDGER).sort() as Array<
      keyof typeof COMPONENT_FIELD_LEDGER
    >) {
      const sample = requireFixtureValue(samples.get(type), `真实页面样例 ${type}`);
      const created = createCanvasAuthoringDraft(sample.document);
      expect(created.ok, `${type} 创建草稿失败`).toBe(true);
      if (!created.ok) {
        continue;
      }
      const locator: ComponentLocator = {
        sectionId: sample.sectionId,
        componentId: sample.componentId,
      };
      const compiled = compileComponentControls(created.draft, locator);
      const allControls = [...compiled.styleControls, ...compiled.dataControls];
      expect(allControls.length, `${type} 编译控件数量应与账本 compiled 数量一致`).toBe(
        coverageSummary[type].compiled,
      );

      for (const control of allControls) {
        expect(
          CJK_PATTERN.test(control.label),
          `${type}.${control.key} 缺少中文标签（当前 ${control.label}）`,
        ).toBe(true);
        assertCompiledFieldRoundTrip(created.draft, locator, type, control);
        testedCompiledFields += 1;
      }
      assertInvalidInputsRejected(created.draft, locator, type, allControls);
    }

    expect(testedCompiledFields).toBe(expectedCompiledCount);
    expect(testedCompiledFields).toBe(86);
  }, 20_000);

  it('4 处专项缺口回归：keyValuePanel.columns、ranking* valueField、filterId/defaultTab 动态候选与 optionalLiteral 开关', (): void => {
    const gapDoc: Record<string, unknown> = {
      schemaVersion: versionPolicy.current,
      id: 'adr-0134-gap-regression',
      layout: 'dashboard',
      meta: { title: '缺口专项回归页' },
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
          default: ['华东'],
        },
        {
          id: 'channel',
          type: 'dimension',
          dimension: 'channel',
          label: '渠道',
          default: ['华东'],
        },
      ],
      dataSources: {
        'ds-rank': {
          source: {
            type: 'inline',
            rows: [
              {
                cust_name: '客户甲',
                revenue: 1200,
                profit: 360,
                growth: 0.12,
                remark: '重点客户',
              },
            ],
          },
          fields: {
            cust_name: { type: 'string', role: 'dimension', label: '客户名称' },
            revenue: { type: 'number', role: 'measure', label: '营收金额' },
            profit: { type: 'number', role: 'measure', label: '毛利额' },
            growth: { type: 'number', role: 'measure', label: '同比增长' },
            remark: { type: 'string', role: 'dimension', label: '备注说明' },
          },
        },
        'ds-bar': {
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['month'],
                    output_metrics: ['actual'],
                    filter: {
                      time: { period: 'month', is_aggregate: false },
                      dims: [],
                      metrics: [],
                    },
                  },
                ],
              },
              filterBindings: {
                region: { target: 'dimension', queryField: 'region' },
                channel: { target: 'dimension', queryField: 'channel' },
              },
            },
          },
          fields: {
            month: { type: 'string', role: 'dimension', label: '月份', queryField: 'month' },
            actual: { type: 'number', role: 'measure', label: '实际值', queryField: 'actual' },
          },
        },
      },
      sections: [
        {
          id: 'sec-gaps',
          components: [
            {
              id: 'kv-1',
              type: 'keyValuePanel',
              layout: { span: 6 },
              data: { main: 'ds-rank' },
              props: {
                title: '核心信息',
                items: [{ label: '客户', field: 'cust_name' }],
              },
            },
            {
              id: 'rank-1',
              type: 'rankingCard',
              layout: { span: 6 },
              data: { main: 'ds-rank' },
              props: {
                title: '客户营收排行',
                nameField: 'cust_name',
                valueField: { field: 'revenue', format: 'compact-yi-1' },
              },
            },
            {
              id: 'rank-detail-1',
              type: 'rankingDetailCard',
              layout: { span: 6 },
              data: { main: 'ds-rank' },
              props: {
                title: '客户排行明细',
                nameField: 'cust_name',
                valueField: 'revenue',
                changeField: 'growth',
              },
            },
            {
              id: 'fg-1',
              type: 'filterGroup',
              layout: { span: 6 },
              props: {
                filterId: 'region',
                options: [
                  { label: '华东', value: '华东' },
                  { label: '华南', value: '华南' },
                ],
              },
            },
            {
              id: 'tabs-1',
              type: 'tabContainer',
              layout: { span: 6 },
              props: {
                title: '分析视图',
                tabs: [
                  {
                    id: 'tab-overview',
                    label: '经营概览',
                    components: [
                      { id: 't-a', type: 'text', layout: { span: 12 }, props: { body: 'A' } },
                    ],
                  },
                  {
                    id: 'tab-detail',
                    label: '明细列表',
                    components: [
                      { id: 't-b', type: 'text', layout: { span: 12 }, props: { body: 'B' } },
                    ],
                  },
                ],
              },
            },
            {
              id: 'bar-1',
              type: 'barChart',
              layout: { span: 6 },
              data: { main: 'ds-bar' },
              props: {
                title: '月度柱图',
                categoryField: 'month',
                series: [{ field: 'actual', label: '实际' }],
              },
            },
          ],
        },
      ],
    };

    const created = createCanvasAuthoringDraft(gapDoc);
    expect(created.ok, created.ok ? '' : created.message).toBe(true);
    if (!created.ok) {
      return;
    }

    // 1) keyValuePanel.columns 写入数字 2 / 4 与清空删键 + titleIcon ('reward') optionalLiteral 开关
    const kvLocator: ComponentLocator = { sectionId: 'sec-gaps', componentId: 'kv-1' };
    const kvCol2 = applyCompiledFieldEdit(created.draft, kvLocator, 'columns', '2');
    expect(kvCol2.ok).toBe(true);
    if (!kvCol2.ok) {
      return;
    }
    expect(findComponentProps(kvCol2.draft.pageDocument, kvLocator).columns).toBe(2);
    expect(validate(kvCol2.draft.pageDocument)).toEqual([]);

    const kvCol4 = applyCompiledFieldEdit(kvCol2.draft, kvLocator, 'columns', 4);
    expect(kvCol4.ok).toBe(true);
    if (!kvCol4.ok) {
      return;
    }
    expect(findComponentProps(kvCol4.draft.pageDocument, kvLocator).columns).toBe(4);
    expect(validate(kvCol4.draft.pageDocument)).toEqual([]);

    const kvColCleared = applyCompiledFieldEdit(kvCol4.draft, kvLocator, 'columns', undefined);
    expect(kvColCleared.ok).toBe(true);
    if (!kvColCleared.ok) {
      return;
    }
    expect(
      Object.hasOwn(findComponentProps(kvColCleared.draft.pageDocument, kvLocator), 'columns'),
    ).toBe(false);

    const kvIconOn = applyCompiledFieldEdit(kvColCleared.draft, kvLocator, 'titleIcon', true);
    expect(kvIconOn.ok).toBe(true);
    if (!kvIconOn.ok) {
      return;
    }
    expect(findComponentProps(kvIconOn.draft.pageDocument, kvLocator).titleIcon).toBe('reward');
    const kvIconOff = applyCompiledFieldEdit(kvIconOn.draft, kvLocator, 'titleIcon', false);
    expect(kvIconOff.ok).toBe(true);
    if (!kvIconOff.ok) {
      return;
    }
    expect(
      Object.hasOwn(findComponentProps(kvIconOff.draft.pageDocument, kvLocator), 'titleIcon'),
    ).toBe(false);

    // 2) rankingCard & rankingDetailCard valueField 从主数据源动态生成度量候选并合法改写（保留对象级 format）
    const rankLocator: ComponentLocator = { sectionId: 'sec-gaps', componentId: 'rank-1' };
    const rankCompiled = compileComponentControls(created.draft, rankLocator);
    const rankValueCtrl = requireFixtureValue(
      rankCompiled.dataControls.find((item): boolean => item.key === 'valueField'),
      'rankingCard.valueField 控件',
    );
    expect(rankValueCtrl.controlKind).toBe('select');
    expect(rankValueCtrl.choices?.map((item): string => item.value)).toEqual([
      'revenue',
      'profit',
      'growth',
    ]);
    const rankEdited = applyCompiledFieldEdit(created.draft, rankLocator, 'valueField', 'profit');
    expect(rankEdited.ok).toBe(true);
    if (!rankEdited.ok) {
      return;
    }
    expect(findComponentProps(rankEdited.draft.pageDocument, rankLocator).valueField).toEqual({
      field: 'profit',
      format: 'compact-yi-1',
    });
    expect(validate(rankEdited.draft.pageDocument)).toEqual([]);

    const rankDetailLocator: ComponentLocator = {
      sectionId: 'sec-gaps',
      componentId: 'rank-detail-1',
    };
    const rankDetailCompiled = compileComponentControls(created.draft, rankDetailLocator);
    const rankDetailValueCtrl = requireFixtureValue(
      rankDetailCompiled.dataControls.find((item): boolean => item.key === 'valueField'),
      'rankingDetailCard.valueField 控件',
    );
    expect(rankDetailValueCtrl.choices?.map((item): string => item.value)).toEqual([
      'revenue',
      'profit',
      'growth',
    ]);
    const rankDetailEdited = applyCompiledFieldEdit(
      created.draft,
      rankDetailLocator,
      'valueField',
      'profit',
    );
    expect(rankDetailEdited.ok).toBe(true);
    if (!rankDetailEdited.ok) {
      return;
    }
    expect(
      findComponentProps(rankDetailEdited.draft.pageDocument, rankDetailLocator).valueField,
    ).toBe('profit');

    // 3) filterGroup.filterId 读取页面 filters[] 候选 + tabContainer.defaultTab 读取 tabs[] 候选
    const fgLocator: ComponentLocator = { sectionId: 'sec-gaps', componentId: 'fg-1' };
    const fgCompiled = compileComponentControls(created.draft, fgLocator);
    const fgCtrl = requireFixtureValue(
      fgCompiled.styleControls.find((item): boolean => item.key === 'filterId'),
      'filterGroup.filterId 控件',
    );
    expect(fgCtrl.controlKind).toBe('select');
    expect(fgCtrl.choices).toEqual([
      { value: 'region', label: '区域' },
      { value: 'channel', label: '渠道' },
    ]);
    const fgEdited = applyCompiledFieldEdit(created.draft, fgLocator, 'filterId', 'channel');
    expect(fgEdited.ok).toBe(true);
    if (!fgEdited.ok) {
      return;
    }
    expect(findComponentProps(fgEdited.draft.pageDocument, fgLocator).filterId).toBe('channel');

    const tabsLocator: ComponentLocator = { sectionId: 'sec-gaps', componentId: 'tabs-1' };
    const tabsCompiled = compileComponentControls(created.draft, tabsLocator);
    const defaultTabCtrl = requireFixtureValue(
      tabsCompiled.styleControls.find((item): boolean => item.key === 'defaultTab'),
      'tabContainer.defaultTab 控件',
    );
    expect(defaultTabCtrl.controlKind).toBe('select');
    expect(defaultTabCtrl.choices).toEqual([
      { value: 'tab-overview', label: '经营概览' },
      { value: 'tab-detail', label: '明细列表' },
    ]);
    const tabsEdited = applyCompiledFieldEdit(
      created.draft,
      tabsLocator,
      'defaultTab',
      'tab-detail',
    );
    expect(tabsEdited.ok).toBe(true);
    if (!tabsEdited.ok) {
      return;
    }
    expect(findComponentProps(tabsEdited.draft.pageDocument, tabsLocator).defaultTab).toBe(
      'tab-detail',
    );

    // 4) barChart.variant ('reportForecast') 作为 toggle.optionalLiteral 开关开启写入字面量、关闭干净删键
    const barLocator: ComponentLocator = { sectionId: 'sec-gaps', componentId: 'bar-1' };
    const barCompiled = compileComponentControls(created.draft, barLocator);
    const barVariantCtrl = requireFixtureValue(
      barCompiled.styleControls.find((item): boolean => item.key === 'variant'),
      'barChart.variant 控件',
    );
    expect(barVariantCtrl.semanticKind).toBe('toggle.optionalLiteral');
    expect(barVariantCtrl.controlKind).toBe('switch');
    expect(barVariantCtrl.literalValue).toBe('reportForecast');
    expect(barVariantCtrl.value).toBe(false);

    const barOn = applyCompiledFieldEdit(created.draft, barLocator, 'variant', true);
    expect(barOn.ok).toBe(true);
    if (!barOn.ok) {
      return;
    }
    expect(findComponentProps(barOn.draft.pageDocument, barLocator).variant).toBe('reportForecast');
    expect(validate(barOn.draft.pageDocument)).toEqual([]);

    const barOff = applyCompiledFieldEdit(barOn.draft, barLocator, 'variant', false);
    expect(barOff.ok).toBe(true);
    if (!barOff.ok) {
      return;
    }
    expect(
      Object.hasOwn(findComponentProps(barOff.draft.pageDocument, barLocator), 'variant'),
    ).toBe(false);
    expect(validate(barOff.draft.pageDocument)).toEqual([]);
  });

  function buildCollectionMutationsDoc(): Record<string, unknown> {
    return {
      schemaVersion: versionPolicy.current,
      id: 'adr-0134-collection-mutations',
      layout: 'dashboard',
      meta: { title: '集合变更回归页' },
      dataSources: {
        'ds-main': {
          source: {
            type: 'inline',
            rows: [{ cat: '华东', rev: 100, cost: 60, profit: 40 }],
          },
          fields: {
            cat: { type: 'string', role: 'dimension', label: '区域' },
            rev: { type: 'number', role: 'measure', label: '收入' },
            cost: { type: 'number', role: 'measure', label: '成本' },
            profit: { type: 'number', role: 'measure', label: '利润' },
          },
        },
      },
      sections: [
        {
          id: 'sec-col',
          components: [
            {
              id: 'bar-multi',
              type: 'barChart',
              layout: { span: 6 },
              data: { main: 'ds-main' },
              props: {
                title: '多系列柱图',
                categoryField: 'cat',
                series: [
                  { field: 'rev', label: '收入' },
                  { field: 'cost', label: '成本' },
                ],
              },
            },
            {
              id: 'kpi-dual',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'ds-main' },
              props: {
                title: '双行指标卡',
                rows: [
                  { label: '主收入', valueField: 'rev' },
                  { label: '主成本', valueField: 'cost' },
                ],
                secondaryRows: [
                  { label: '次利润', valueField: 'profit' },
                  { label: '次收入', valueField: 'rev' },
                ],
              },
            },
            {
              id: 'kv-list',
              type: 'keyValuePanel',
              layout: { span: 6 },
              data: { main: 'ds-main' },
              props: {
                title: '信息面板',
                items: [
                  { label: '营收', field: { field: 'rev', format: 'compact-yi-1' }, unit: '万元' },
                  { label: '成本', field: 'cost' },
                ],
              },
            },
            {
              id: 'cb-list',
              type: 'categoryBreakdown',
              layout: { span: 6 },
              data: { main: 'ds-main' },
              props: {
                title: '分类明细',
                categoryField: 'cat',
                columns: [
                  { label: '收入列', field: { field: 'rev', format: 'compact-yi-1' } },
                  { label: '利润列', field: 'profit' },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  it('collection-mutations.ts 图表系列移动与最小保留一项删除保护', (): void => {
    const created = createCanvasAuthoringDraft(buildCollectionMutationsDoc());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    const barLoc: ComponentLocator = { sectionId: 'sec-col', componentId: 'bar-multi' };
    const seriesMoved = moveChartSeries(created.draft, barLoc, 0, 1);
    expect(seriesMoved.ok).toBe(true);
    if (!seriesMoved.ok) {
      return;
    }
    const movedSeries = findComponentProps(seriesMoved.draft.pageDocument, barLoc).series as Array<{
      label: string;
    }>;
    expect(movedSeries.map((item): string => item.label)).toEqual(['成本', '收入']);

    const seriesDeleted = deleteChartSeries(seriesMoved.draft, barLoc, 0);
    expect(seriesDeleted.ok).toBe(true);
    if (!seriesDeleted.ok) {
      return;
    }
    expect(validate(seriesDeleted.draft.pageDocument)).toEqual([]);
    const beforeLastDelete = structuredClone(seriesDeleted.draft);
    expect(deleteChartSeries(seriesDeleted.draft, barLoc, 0)).toMatchObject({ ok: false });
    expect(deleteChartSeries(seriesDeleted.draft, barLoc, 9)).toMatchObject({ ok: false });
    expect(seriesDeleted.draft).toEqual(beforeLastDelete);
  });

  it('collection-mutations.ts 指标行与次级指标行排序移动', (): void => {
    const created = createCanvasAuthoringDraft(buildCollectionMutationsDoc());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    // 指标行与次级指标行排序移动
    const kpiLoc: ComponentLocator = { sectionId: 'sec-col', componentId: 'kpi-dual' };
    const mainRowMoved = moveMetricRow(created.draft, kpiLoc, 'rows', 0, 1);
    expect(mainRowMoved.ok).toBe(true);
    if (!mainRowMoved.ok) {
      return;
    }
    const secRowMoved = moveMetricRow(mainRowMoved.draft, kpiLoc, 'secondaryRows', 1, 0);
    expect(secRowMoved.ok).toBe(true);
    if (!secRowMoved.ok) {
      return;
    }
    const kpiProps = findComponentProps(secRowMoved.draft.pageDocument, kpiLoc);
    expect((kpiProps.rows as Array<{ label: string }>).map((r): string => r.label)).toEqual([
      '主成本',
      '主收入',
    ]);
    expect(
      (kpiProps.secondaryRows as Array<{ label: string }>).map((r): string => r.label),
    ).toEqual(['次收入', '次利润']);
  });

  it('collection-mutations.ts 键值对条目移动、编辑与空白拒绝', (): void => {
    const created = createCanvasAuthoringDraft(buildCollectionMutationsDoc());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    // 保留对象级格式、清空单位与空白值拒绝
    const kvLoc: ComponentLocator = { sectionId: 'sec-col', componentId: 'kv-list' };
    const kvMoved = moveKeyValueItem(created.draft, kvLoc, 0, 1);
    expect(kvMoved.ok).toBe(true);
    if (!kvMoved.ok) {
      return;
    }
    const kvEdited = editKeyValueItem(kvMoved.draft, kvLoc, 1, {
      label: '主营收入',
      field: 'profit',
      unit: '   ',
    });
    expect(kvEdited.ok).toBe(true);
    if (!kvEdited.ok) {
      return;
    }
    const kvItems = findComponentProps(kvEdited.draft.pageDocument, kvLoc).items as Array<
      Record<string, unknown>
    >;
    expect(kvItems[0].label).toBe('成本');
    expect(kvItems[1]).toEqual({
      label: '主营收入',
      field: { field: 'profit', format: 'compact-yi-1' },
    });
    expect(editKeyValueItem(kvEdited.draft, kvLoc, 0, { label: '  ' })).toMatchObject({
      ok: false,
    });
    expect(editKeyValueItem(kvEdited.draft, kvLoc, 0, { field: '  ' })).toMatchObject({
      ok: false,
    });
    expect(validate(kvEdited.draft.pageDocument)).toEqual([]);
  });

  it('collection-mutations.ts 分类明细列移动、编辑与空白拒绝', (): void => {
    const created = createCanvasAuthoringDraft(buildCollectionMutationsDoc());
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }

    // 保留对象级格式与空白值拒绝
    const cbLoc: ComponentLocator = { sectionId: 'sec-col', componentId: 'cb-list' };
    const cbMoved = moveCategoryBreakdownColumn(created.draft, cbLoc, 0, 1);
    expect(cbMoved.ok).toBe(true);
    if (!cbMoved.ok) {
      return;
    }
    const cbEdited = editCategoryBreakdownColumn(cbMoved.draft, cbLoc, 1, {
      label: '毛利额列',
      field: 'cost',
    });
    expect(cbEdited.ok).toBe(true);
    if (!cbEdited.ok) {
      return;
    }
    const cbCols = findComponentProps(cbEdited.draft.pageDocument, cbLoc).columns as Array<
      Record<string, unknown>
    >;
    expect(cbCols[0].label).toBe('利润列');
    expect(cbCols[1]).toEqual({
      label: '毛利额列',
      field: { field: 'cost', format: 'compact-yi-1' },
    });
    expect(editCategoryBreakdownColumn(cbEdited.draft, cbLoc, 0, { label: '' })).toMatchObject({
      ok: false,
    });
    expect(editCategoryBreakdownColumn(cbEdited.draft, cbLoc, 0, { field: '' })).toMatchObject({
      ok: false,
    });
    expect(validate(cbEdited.draft.pageDocument)).toEqual([]);
  });
});
