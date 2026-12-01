import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  componentDataSlots,
  detachDataSourceForComponent,
  inspectDataSource,
  renameDataSourceFieldLabel,
  toggleDataSourceFilterBinding,
} from '../../src/lib/workbench/data-source-studio';
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/document-edit';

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
});
