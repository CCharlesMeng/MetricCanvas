import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { pageSchema } from '../src/schema';
import { deriveAuthoringSchema } from '../src/schema-canonical';
import { deriveProfileAuthoringSchema } from '../src/schema-profile';
import { parsePage } from '../src/validate';
import { versionPolicy } from '../src/version';

const repoRoot = resolve(import.meta.dirname, '../../..');

describe('profile-scoped authoring schemas (Phase 3)', () => {
  const fullAuthoring = deriveAuthoringSchema(pageSchema, versionPolicy.current);
  const reportSchema = deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, 'report');
  const dashboardSchema = deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, 'dashboard');

  it('shrinks definitions and isolates report vs dashboard constructs', () => {
    const fullBytes = JSON.stringify(fullAuthoring).length;
    const reportBytes = JSON.stringify(reportSchema).length;
    const dashboardBytes = JSON.stringify(dashboardSchema).length;

    expect(reportBytes).toBeLessThan(fullBytes);
    expect(dashboardBytes).toBeLessThan(fullBytes);

    const reportDefs = Object.keys((reportSchema.definitions as Record<string, unknown>) ?? {});
    const dashboardDefs = Object.keys((dashboardSchema.definitions as Record<string, unknown>) ?? {});

    expect(reportDefs).not.toContain('iocHeaderComponent');
    expect(reportDefs).not.toContain('pagedJoinDataSource');
    expect(reportDefs).not.toContain('pagedUnionDataSource');
    expect(reportDefs).not.toContain('groupedQueryFields');
    expect(reportDefs).toContain('reportHeaderComponent');
    expect(reportDefs).toContain('aiSummaryComponent');

    expect(dashboardDefs).not.toContain('reportHeaderComponent');
    expect(dashboardDefs).not.toContain('aiSummaryComponent');
    expect(dashboardDefs).not.toContain('embeddedInitialRows');
    expect(dashboardDefs).not.toContain('groupedQueryFields');
    expect(dashboardDefs).toContain('iocHeaderComponent');
    expect(dashboardDefs).toContain('pagedJoinDataSource');
    expect(dashboardDefs).toContain('pagedUnionDataSource');

    const dashDefsMap = dashboardSchema.definitions as Record<string, { properties?: Record<string, unknown> }>;
    expect(dashDefsMap.queryDataSource?.properties?.fields).toEqual({
      $ref: '#/definitions/queryFields',
    });
    for (const defName of ['querySource', 'pagedJoinSource', 'pagedUnionSource']) {
      expect(dashDefsMap[defName]?.properties).not.toHaveProperty('initial');
    }
    const reportDefsMap = reportSchema.definitions as Record<string, { properties?: Record<string, unknown> }>;
    expect(reportDefsMap.queryDataSource?.properties?.fields).toEqual({
      $ref: '#/definitions/queryFields',
    });
    expect(reportDefsMap.querySource?.properties).toHaveProperty('initial');
  });

  it('validates all report L1 examples against reportSchema and rejects dashboard examples', () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validateReport = ajv.compile(reportSchema);
    const reportDir = resolve(repoRoot, 'tools/authoring-governance/report/examples');
    for (const file of readdirSync(reportDir).sort()) {
      const doc = JSON.parse(readFileSync(join(reportDir, file), 'utf8'));
      expect(validateReport(doc), file).toBe(true);
    }
    const dashDoc = JSON.parse(
      readFileSync(
        resolve(repoRoot, 'tools/authoring-governance/dashboard/examples/golden-multi-metric-paged-join.json'),
        'utf8',
      ),
    );
    expect(validateReport(dashDoc)).toBe(false);
  });

  it('validates all dashboard L1 examples against dashboardSchema and rejects report examples', () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validateDashboard = ajv.compile(dashboardSchema);
    const dashDir = resolve(repoRoot, 'tools/authoring-governance/dashboard/examples');
    for (const file of readdirSync(dashDir).sort()) {
      const doc = JSON.parse(readFileSync(join(dashDir, file), 'utf8'));
      expect(validateDashboard(doc), file).toBe(true);
    }
    const reportDoc = JSON.parse(
      readFileSync(
        resolve(repoRoot, 'tools/authoring-governance/report/examples/golden-report-business-overview.json'),
        'utf8',
      ),
    );
    expect(validateDashboard(reportDoc)).toBe(false);
  });

  it('suppresses groupedQueryFields dimensions/measures noise when flat query fields contain a field error', () => {
    const parsed = parsePage({
      schemaVersion: versionPolicy.current,
      id: 'flat-fields-denoised',
      layout: 'dashboard',
      dataSources: {
        ds1: {
          fields: {
            office: { type: 'invalid_type', role: 'dimension', label: '代表处', queryField: '代表处' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: ['代表处'], output_metrics: [], filter: { dims: [], metrics: [] } }] },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            { id: 't1', type: 'table', layout: { span: 12 }, data: { main: 'ds1' }, props: { columns: [{ field: 'office', title: '代表处' }] } },
          ],
        },
      ],
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.errors.some((e) => e.path.startsWith('/dataSources/ds1/fields/office'))).toBe(true);
      expect(parsed.errors.some((e) => e.message.includes('dimensions') || e.message.includes('measures'))).toBe(false);
    }
  });
});
