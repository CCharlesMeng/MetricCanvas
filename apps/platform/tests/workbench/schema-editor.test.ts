import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageSchema, validate } from '@metriccanvas/page';
import { versionPolicy } from '@metriccanvas/page/internal';
import { valueFormatPresets } from '../../src/lib/page-bridge';
import {
  COMPONENT_EDITOR_REGISTRY,
  hasDynamicComponentTitle,
  hasLegacyRootHeader,
  readComponentTitle,
} from '../../src/lib/workbench/editing/component-editor-registry';
import {
  createCanvasAuthoringDraft,
  editComponent,
  editSectionTitle,
} from '../../src/lib/workbench/editing/document-edit';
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

function recordPageSamples(
  file: string,
  found: Map<string, SampleComponentLocation>,
): void {
  const doc = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const sections = Array.isArray(doc.sections) ? (doc.sections as Array<Record<string, unknown>>) : [];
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
      } else if (entry.name.endsWith('.json')) {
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

  it.each(registryTypes)('静态契约：组件 %s 零裸英文标签、零 const 伪下拉且 titleAccess 与 Schema 一致', (type): void => {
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
  });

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
      (
        moved.draft.pageDocument.sections as Array<{
          components: Array<{ props: { tabs: Array<{ id: string; label: string }> } }>;
        }>
      )[0].components[0].props.tabs
    );
    expect(tabs.map((item): string => item.label)).toEqual(['详情', '经营总览']);
    expect(validate(moved.draft.pageDocument)).toEqual([]);
  });
});
