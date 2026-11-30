import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintPageTables } from '../src/lint/table-linter';

const repoRoot = resolve(import.meta.dirname, '../../..');

function readGolden(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(repoRoot, rel), 'utf8'));
}

describe('Table Capability Linter (Phase 2)', () => {
  it('emits zero static warnings on all 4 multi-source table L1 golden examples', () => {
    for (const file of [
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-record-join.json',
      'tools/authoring-governance/dashboard/examples/golden-multi-object-paged-union.json',
      'tools/authoring-governance/dashboard/examples/golden-multi-slot-pinned-table.json',
    ]) {
      const report = lintPageTables(readGolden(file));
      expect(report.warnings, file).toEqual([]);
      expect(report.ok, file).toBe(true);
    }
  });

  it('flags defaultSort under query pagination with relatedPaths and fixOptions', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const sections = doc.sections as Array<{ components: Array<{ props: Record<string, unknown> }> }>;
    sections[0].components[1].props.defaultSort = [{ field: 'contract-code', direction: 'desc' }];

    const report = lintPageTables(doc);
    expect(report.ok).toBe(false);
    const finding = report.warnings.find((w) => w.code === 'TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION');
    expect(finding).toBeDefined();
    expect(finding?.relatedPaths).toContain('/dataSources/contract-joined/source');
    expect(finding?.fixOptions?.length).toBeGreaterThan(0);
  });

  it('flags sortable columns missing from ordering.sortableFields or on non-page-selecting members', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-record-join.json',
    );
    const sections = doc.sections as Array<{
      components: Array<{ props: { columns: Array<Record<string, unknown>> } }>;
    }>;
    // owner-name belongs to basic member (canSelectPage: false) and is not in sortableFields
    sections[0].components[1].props.columns[1].sortable = true;

    const report = lintPageTables(doc);
    expect(report.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining([
        'TABLE_SORTABLE_NOT_IN_ORDERING',
        'TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER',
      ]),
    );
  });

  it('separates external multi-field OR gateway requirement into runtimePreconditions (not warnings)', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const sections = doc.sections as Array<{
      components: Array<{ props: { toolbar: { search: { fields: string[] } } } }>;
    }>;
    sections[0].components[1].props.toolbar.search.fields = ['contract-code', 'owner-name'];

    const report = lintPageTables(doc);
    expect(report.warnings).toEqual([]);
    expect(report.runtimePreconditions.map((p) => p.code)).toContain(
      'GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED',
    );
  });

  it('flags asymmetric filterBindings on standard pagedJoin and suggests records + notApplicableFilters', () => {
    const doc = readGolden(
      'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json',
    );
    const dataSources = doc.dataSources as Record<string, { source: { query?: Record<string, unknown> } }>;
    delete dataSources['contract-basic'].source.query?.filterBindings;

    const report = lintPageTables(doc);
    const finding = report.warnings.find((w) => w.code === 'PAGED_JOIN_ASYMMETRIC_FILTERS');
    expect(finding).toBeDefined();
    expect(finding?.fixOptions?.[0]).toContain('notApplicableFilters');
  });
});
