import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pageSchema } from '@metriccanvas/page';
import { describe, expect, it } from 'vitest';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/document-edit';
import {
  applySchemaScalarEdit,
  editIocHeader,
  editTableColumn,
  inspectComponentSchema,
  moveTableColumn,
} from '../../src/lib/workbench/schema-editor';
import { propertyFixture } from './property-fixture';

const COMMERCIAL_OVERVIEW_PATH = resolve(
  process.cwd(),
  'pages/business/dashboard/ioc/commercial/contract-business-overview.json',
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
});
