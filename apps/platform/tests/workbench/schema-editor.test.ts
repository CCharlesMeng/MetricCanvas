import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageSchema } from '@metriccanvas/page';
import { describe, expect, it } from 'vitest';
import { valueFormatPresets } from '../../src/lib/page-bridge';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/editing/document-edit';
import { editProperty } from '../../src/lib/workbench/editing/property-edit';
import { businessPropLabel, VALUE_FORMAT_LABELS } from '../../src/lib/workbench/editing/schema-editor-labels';
import {
  applySchemaScalarEdit,
  editIocHeader,
  editTableColumn,
  inspectComponentSchema,
  moveTableColumn,
} from '../../src/lib/workbench/editing/schema-editor';
import { propertyFixture } from './property-fixture';

const COMMERCIAL_OVERVIEW_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
);

const UNION_FILTER_PAGE_PATH = resolve(
  process.cwd(),
  'pages/capabilities/table/table-presentation-and-columns.json',
);

describe('schema-editor (3-tier adaptive property editor)', () => {
  it('inspects all 20 component schemas in pageSchema cleanly in memory', () => {
    const defs = (pageSchema as { definitions?: Record<string, unknown> }).definitions ?? {};
    const componentTypes = Object.keys(defs)
      .filter((k) => k.endsWith('Component'))
      .map((k) => k.slice(0, -'Component'.length));
    expect(componentTypes.length).toBeGreaterThanOrEqual(20);

    for (const type of componentTypes) {
      const result = inspectComponentSchema(type, {});
      expect(result.type).toBe(type);
      expect(Array.isArray(result.scalars)).toBe(true);
      expect(Array.isArray(result.complexFallbacks)).toBe(true);
    }
  });

  it('automatically reflects schema scalar addition, enum modification, and deletion', () => {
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
    const v1 = inspectComponentSchema('demoWidget', { complexRule: { nested: [1] } }, syntheticSchema);
    expect(v1.scalars.map((s) => s.key)).toEqual(['showBadge', 'density']);
    expect(v1.scalars[1].choices?.map((c) => c.value)).toEqual(['compact', 'comfortable']);
    expect(v1.complexFallbacks.map((c) => c.key)).toEqual(['complexRule']);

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
    expect(v2.scalars.map((s) => s.key)).toEqual(['density', 'maxItems']);
    expect(v2.scalars[0].choices?.map((c) => c.value)).toEqual(['compact', 'comfortable', 'spacious']);
  });

  it('applies scalar edit atomically while preserving complex Tier 3 fields untouched', () => {
    const created = createCanvasAuthoringDraft(propertyFixture());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const edited = applySchemaScalarEdit(created.draft, { sectionId: 's', componentId: 'bar' }, 'rounded', true);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const sections = edited.draft.pageDocument.sections as { components: { id: string; props: Record<string, unknown> }[] }[];
    const bar = sections[0].components.find((c) => c.id === 'bar')!;
    expect(bar.props.rounded).toBe(true);
    expect(bar.props.actions).toEqual(propertyFixture().sections[0].components[2].props.actions);
  });

  it('provides Chinese labels for every valueFormatPreset', () => {
    for (const preset of valueFormatPresets) {
      expect(VALUE_FORMAT_LABELS[preset], `missing label for ${preset}`).toBeTruthy();
    }
  });

  it('moves table columns cleanly and edits column-level click navigation & sorting', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const locator = { sectionId: 'overview-content', componentId: 'global-overview-table' };
    const beforeCols = ((overview.sections[1].components.find((c: { id: string }) => c.id === 'global-overview-table')).props.columns) as { title?: string }[];

    const moved = moveTableColumn(created.draft, locator, 0, 1);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const afterTable = (moved.draft.pageDocument.sections as { components: { id: string; props: { columns: { title?: string; sortable?: boolean; navigate?: { page: string } }[] } }[] }[])[1].components.find(
      (c) => c.id === 'global-overview-table',
    )!;
    expect(afterTable.props.columns[0].title).toBe(beforeCols[1].title);
    expect(afterTable.props.columns[1].title).toBe(beforeCols[0].title);

    const updated = editTableColumn(moved.draft, locator, [0], {
      sortable: false,
      clickMode: 'navigate',
      targetPageId: 'business-decision-all-details',
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    const col0 = (updated.draft.pageDocument.sections as { components: { id: string; props: { columns: { sortable?: boolean; link?: boolean; navigate?: { href: string } }[] } }[] }[])[1].components.find(
      (c) => c.id === 'global-overview-table',
    )!.props.columns[0];
    expect(col0.sortable).toBe(false);
    expect(col0.link).toBe(true);
    expect(col0.navigate).toEqual({ href: '/pages/business-decision-all-details' });
  });

  it('edits iocHeader title and page-level filter checkboxes cleanly', () => {
    const overview = JSON.parse(readFileSync(COMMERCIAL_OVERVIEW_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(overview);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const locator = { sectionId: 'overview-header', componentId: 'contract-header' };
    const edited = editIocHeader(created.draft, locator, { title: '合同商务驾驶舱', filterIds: ['mtime'] });
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const header = (edited.draft.pageDocument.sections as { components: { id: string; props: { identity: { title: string }; components: { type: string }[] } }[] }[])[0].components[0];
    expect(header.props.identity.title).toBe('合同商务驾驶舱');
    expect(header.props.components.some((c) => c.type === 'filterControl')).toBe(true);
  });

  it('projects and edits 6.144 metricCard with filterTable losslessly and exposes Chinese labels', () => {
    expect(businessPropLabel('filterTable')).toBe('联动表格表头筛选');
    expect(businessPropLabel('followFilters')).toBe('跟随表头筛选');
    expect(businessPropLabel('byMember')).toBe('按合并成员汇总');
    expect(businessPropLabel('sum')).toBe('汇总求和');
    expect(businessPropLabel('ratio')).toBe('汇总比率');

    const doc = JSON.parse(readFileSync(UNION_FILTER_PAGE_PATH, 'utf8'));
    const created = createCanvasAuthoringDraft(doc);
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const commercialLocator = { sectionId: 'union-pinned-metric-filter', componentId: 'upm-kpi-commercial-card' };
    const allLocator = { sectionId: 'union-pinned-metric-filter', componentId: 'upm-kpi-all-card' };

    const kpiSection = (created.draft.pageDocument.sections as Array<{ id: string; components: Array<{ id: string; props: Record<string, unknown> }> }>).find((s) => s.id === 'union-pinned-metric-filter')!;
    const commercialProps = kpiSection.components.find((c) => c.id === 'upm-kpi-commercial-card')!.props;
    const inspection = inspectComponentSchema('metricCard', commercialProps);
    expect(inspection.type).toBe('metricCard');
    expect(inspection.scalars.some((field) => field.key === 'showTrendArrows')).toBe(true);

    const rowEdited = editProperty(created.draft, commercialLocator, {
      kind: 'metric-row',
      rows: 'rows',
      index: 0,
      field: 'label',
      value: '商务决策有效占比',
    });
    expect(rowEdited.ok).toBe(true);
    if (!rowEdited.ok) return;

    const scalarEdited = applySchemaScalarEdit(rowEdited.draft, allLocator, 'showTrendArrows', false);
    expect(scalarEdited.ok).toBe(true);
    if (!scalarEdited.ok) return;

    const afterSection = (scalarEdited.draft.pageDocument.sections as Array<{ id: string; components: Array<{ id: string; props: Record<string, unknown> }> }>).find((s) => s.id === 'union-pinned-metric-filter')!;
    const commercialAfter = afterSection.components.find((c) => c.id === 'upm-kpi-commercial-card')!;
    const allAfter = afterSection.components.find((c) => c.id === 'upm-kpi-all-card')!;

    expect((commercialAfter.props.rows as Array<{ label: string; action: unknown }>)[0]).toMatchObject({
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
