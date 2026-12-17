import { expect, it } from 'vitest';
import fixture from '../../../../pages/capabilities/table/table-presentation-and-columns.json';
const unionFixture = fixture;
import { createCanvasAuthoringDraft } from '../../src/lib/workbench/editing/document-edit';
import { propertyControls, editProperty } from '../../src/lib/workbench/editing/property-edit';
import {
  editPinnedTable,
  pinnedTableControl,
} from '../../src/lib/workbench/editing/table-pinned-edit';
import { versionPolicy } from '@metriccanvas/page/internal';
import { requireFixtureValue } from '../support/require-fixture-value';

function findTable(
  document: Record<string, unknown>,
  sectionId: string,
  componentId: string,
): Record<string, unknown> {
  const sections = document.sections as Array<{
    id: string;
    components: Array<Record<string, unknown>>;
  }>;
  const section = requireFixtureValue(
    sections.find((item): boolean => item.id === sectionId),
    '表格分区',
  );
  return requireFixtureValue(
    section.components.find((item): boolean => item.id === componentId),
    '表格组件',
  );
}

function buildTopLevelUnionDoc(): Record<string, unknown> {
  const doc = structuredClone(unionFixture) as Record<string, unknown>;
  const sections = doc.sections as Array<{
    id: string;
    components: Array<Record<string, unknown>>;
  }>;
  const unionSection = requireFixtureValue(
    sections.find((item): boolean => item.id === 'union-pinned-metric-filter'),
    '固定表头分区',
  );
  const tabs = unionSection.components.find((item): boolean => item.id === 'upm-detail-tabs') as {
    props: { tabs: Array<{ components: Array<Record<string, unknown>> }> };
  };
  const table = structuredClone(tabs.props.tabs[0].components[0]);
  // Drop selectTab references so the hoisted table can be tested directly in a top-level section.
  for (const card of unionSection.components) {
    if (card.type !== 'metricCard') {
      continue;
    }
    const rows = (card.props as { rows: Array<{ action?: Record<string, unknown> }> }).rows;
    for (const row of rows) {
      delete row.action?.selectTab;
    }
  }
  unionSection.components = [
    ...unionSection.components.filter((item): boolean => item.id !== 'upm-detail-tabs'),
    table,
  ];
  return doc;
}

it('edits the pinned source and its fields atomically and preserves body configuration', (): void => {
  const original = { ...structuredClone(fixture), schemaVersion: versionPolicy.current };
  const created = createCanvasAuthoringDraft(original);
  if (!created.ok) {
    throw Error(created.message);
  }
  const locator = { sectionId: 'table-pinned-summary', componentId: 'regional-table' };
  const control = propertyControls(created.draft, locator).find(
    (item): boolean => item.id === 'table-pinned',
  );
  expect(control?.kind).toBe('json');
  expect(control?.value).toMatchObject({
    slot: 'china',
    source: 'summary',
    cells: expect.any(Array),
  });
  const removed = editProperty(created.draft, locator, { kind: 'table-pinned', value: undefined });
  expect(removed.ok).toBe(true);
  if (!removed.ok) {
    return;
  }
  const restored = editProperty(removed.draft, locator, {
    kind: 'table-pinned',
    value: control?.value,
  });
  expect(restored.ok).toBe(true);
  expect(created.draft.pageDocument).toEqual(original);
  const invalid = editProperty(created.draft, locator, {
    kind: 'table-pinned',
    value: { slot: 'china', source: 'regions', cells: [] },
  });
  expect(invalid.ok).toBe(false);
  expect(created.draft.pageDocument).toEqual(original);
});

it('preserves followFilters and additionalData for single-slot pinnedTop and cleans removed extra slots', (): void => {
  const doc = { ...structuredClone(fixture), schemaVersion: versionPolicy.current } as Record<
    string,
    unknown
  >;
  const dataSources = doc.dataSources as Record<string, Record<string, unknown>>;
  dataSources['summary-extra'] = structuredClone(dataSources.summary);
  const table = findTable(doc, 'table-pinned-summary', 'regional-table');
  const data = table.data as Record<string, string>;
  data['china-extra'] = 'summary-extra';
  const props = table.props as {
    pinnedTop: Record<string, unknown>;
    columns: Array<Record<string, unknown>>;
  };
  props.pinnedTop = { data: 'china', additionalData: ['china-extra'], followFilters: true };

  const created = createCanvasAuthoringDraft(doc);
  expect(created.ok).toBe(true);
  if (!created.ok) {
    return;
  }

  const locator = { sectionId: 'table-pinned-summary', componentId: 'regional-table' };
  const control = propertyControls(created.draft, locator).find(
    (item): boolean => item.id === 'table-pinned',
  );
  expect(control?.value).toMatchObject({
    slot: 'china',
    source: 'summary',
    additionalData: { 'china-extra': 'summary-extra' },
    followFilters: true,
    cells: expect.any(Array),
  });

  const value = control?.value as Record<string, unknown>;
  const toggled = editProperty(created.draft, locator, {
    kind: 'table-pinned',
    value: { ...value, followFilters: false },
  });
  expect(toggled.ok).toBe(true);
  if (!toggled.ok) {
    return;
  }
  const toggledTable = findTable(
    toggled.draft.pageDocument,
    'table-pinned-summary',
    'regional-table',
  );
  expect((toggledTable.props as { pinnedTop: unknown }).pinnedTop).toEqual({
    data: 'china',
    additionalData: ['china-extra'],
    followFilters: false,
  });
  expect((toggledTable.data as Record<string, unknown>)['china-extra']).toBe('summary-extra');

  const trimmed = editProperty(toggled.draft, locator, {
    kind: 'table-pinned',
    value: { slot: 'china', source: 'summary', followFilters: true, cells: value.cells },
  });
  expect(trimmed.ok).toBe(true);
  if (!trimmed.ok) {
    return;
  }
  const trimmedTable = findTable(
    trimmed.draft.pageDocument,
    'table-pinned-summary',
    'regional-table',
  );
  expect((trimmedTable.props as { pinnedTop: unknown }).pinnedTop).toEqual({
    data: 'china',
    followFilters: true,
  });
  expect(trimmedTable.data).not.toHaveProperty('china-extra');
});

const UNION_PINNED_LOCATOR = {
  sectionId: 'union-pinned-metric-filter',
  componentId: 'upm-union-decision-table',
} as const;

const INVALID_UNION_PINNED_CASES = [
  {
    slot: 'biz-summary',
    source: 'upm-biz-decision-summary',
    byMember: {
      commercial: { slot: 'a', source: 'upm-biz-decision-summary' },
      contract: { slot: 'b', source: 'upm-contract-decision-summary' },
    },
    cells: [],
  },
  {
    byMember: {
      commercial: { slot: 'dup', source: 'upm-biz-decision-summary' },
      contract: { slot: 'dup', source: 'upm-contract-decision-summary' },
    },
    cells: [],
  },
  {
    byMember: {
      commercial: { slot: 'a', source: 'upm-biz-decision-summary' },
      contract: { slot: 'b', source: 'upm-contract-decision-summary' },
    },
    followFilters: 'yes',
    cells: [],
  },
  { byMember: { commercial: { slot: 'a', source: 'upm-biz-decision-summary' } }, cells: [] },
];

function assertUnionPinnedEdit(
  draft: Extract<ReturnType<typeof createCanvasAuthoringDraft>, { ok: true }>['draft'],
): Extract<ReturnType<typeof editProperty>, { ok: true }>['draft'] | null {
  const edited = editProperty(draft, UNION_PINNED_LOCATOR, {
    kind: 'table-pinned',
    value: {
      byMember: {
        commercial: { slot: 'biz-pin', source: 'upm-biz-decision-summary' },
        contract: { slot: 'contract-pin', source: 'upm-contract-decision-summary' },
      },
      followFilters: false,
      cells: [
        { path: [0], text: '总计' },
        { path: [3], sum: 'total-count' },
        { path: [4], sum: true },
        { path: [5], ratio: ['valid-count', 'total-count'] },
      ],
    },
  });
  expect(edited.ok).toBe(true);
  if (!edited.ok) {
    return null;
  }

  const editedTable = findTable(
    edited.draft.pageDocument,
    UNION_PINNED_LOCATOR.sectionId,
    UNION_PINNED_LOCATOR.componentId,
  );
  expect(editedTable.data).toEqual({
    main: 'upm-decision-union',
    'biz-pin': 'upm-biz-decision-summary',
    'contract-pin': 'upm-contract-decision-summary',
  });
  expect((editedTable.props as { pinnedTop: unknown }).pinnedTop).toEqual({
    byMember: { commercial: 'biz-pin', contract: 'contract-pin' },
    followFilters: false,
  });
  const editedCols = (editedTable.props as { columns: Array<Record<string, unknown>> }).columns;
  expect(editedCols[0].pinnedTop).toEqual({ text: '总计' });
  expect(editedCols[3].pinnedTop).toEqual({ sum: 'total-count' });
  expect(editedCols[5].pinnedTop).toEqual({ ratio: ['valid-count', 'total-count'] });
  return edited.draft;
}

function assertUnionPinnedRemoveAndRestore(
  initialDraft: Extract<ReturnType<typeof createCanvasAuthoringDraft>, { ok: true }>['draft'],
  editedDraft: Extract<ReturnType<typeof editProperty>, { ok: true }>['draft'],
  originalValue: unknown,
): void {
  const removed = editProperty(editedDraft, UNION_PINNED_LOCATOR, {
    kind: 'table-pinned',
    value: undefined,
  });
  expect(removed.ok).toBe(true);
  if (!removed.ok) {
    return;
  }
  const removedTable = findTable(
    removed.draft.pageDocument,
    UNION_PINNED_LOCATOR.sectionId,
    UNION_PINNED_LOCATOR.componentId,
  );
  expect(removedTable.data).toEqual({ main: 'upm-decision-union' });
  expect(removedTable.props).not.toHaveProperty('pinnedTop');
  expect(
    (removedTable.props as { columns: Array<Record<string, unknown>> }).columns.some(
      (col): boolean => 'pinnedTop' in col,
    ),
  ).toBe(false);

  const restored = editProperty(removed.draft, UNION_PINNED_LOCATOR, {
    kind: 'table-pinned',
    value: originalValue,
  });
  expect(restored.ok).toBe(true);
  if (!restored.ok) {
    return;
  }
  expect(restored.draft.pageDocument).toEqual(initialDraft.pageDocument);
}

it('reads, edits, removes, and restores byMember + followFilters + sum/ratio/text pinnedTop atomically', (): void => {
  const doc = buildTopLevelUnionDoc();
  const created = createCanvasAuthoringDraft(doc);
  expect(created.ok).toBe(true);
  if (!created.ok) {
    return;
  }

  const control = propertyControls(created.draft, UNION_PINNED_LOCATOR).find(
    (item): boolean => item.id === 'table-pinned',
  );
  expect(control?.kind).toBe('json');
  expect(control?.value).toEqual({
    byMember: {
      commercial: { slot: 'biz-summary', source: 'upm-biz-decision-summary' },
      contract: { slot: 'contract-summary', source: 'upm-contract-decision-summary' },
    },
    followFilters: true,
    cells: [
      { path: [0], text: '合计' },
      { path: [3], sum: true },
      { path: [4], sum: true },
      { path: [5], ratio: ['valid-count', 'total-count'] },
    ],
  });

  const editedDraft = assertUnionPinnedEdit(created.draft);
  if (!editedDraft) {
    return;
  }
  assertUnionPinnedRemoveAndRestore(created.draft, editedDraft, control?.value);

  const snapshot = structuredClone(created.draft);
  for (const bad of INVALID_UNION_PINNED_CASES) {
    expect(
      editProperty(created.draft, UNION_PINNED_LOCATOR, { kind: 'table-pinned', value: bad }).ok,
    ).toBe(false);
  }
  expect(created.draft).toEqual(snapshot);
});

it('supports direct pinnedTableControl and editPinnedTable on 6.144 acceptance fixture nested inside tabContainer', (): void => {
  const doc = structuredClone(unionFixture) as Record<string, unknown>;
  const sections = doc.sections as Array<{
    id: string;
    components: Array<{
      id: string;
      props: { tabs: Array<{ components: Array<Record<string, unknown>> }> };
    }>;
  }>;
  const tabsComp = requireFixtureValue(
    requireFixtureValue(
      sections.find((item): boolean => item.id === 'union-pinned-metric-filter'),
      '固定表头分区',
    ).components.find((item): boolean => item.id === 'upm-detail-tabs'),
    '嵌套标签组件',
  );
  const nestedTable = tabsComp.props.tabs[0].components[0];

  const control = pinnedTableControl(nestedTable);
  expect(control.value).toMatchObject({
    byMember: {
      commercial: { slot: 'biz-summary', source: 'upm-biz-decision-summary' },
      contract: { slot: 'contract-summary', source: 'upm-contract-decision-summary' },
    },
    followFilters: true,
  });

  const removed = editPinnedTable(doc, nestedTable, undefined);
  expect(removed.ok).toBe(true);
  if (!removed.ok) {
    return;
  }
  expect(nestedTable.data).toEqual({ main: 'upm-decision-union' });
  expect(nestedTable.props).not.toHaveProperty('pinnedTop');
});
