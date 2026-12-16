import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { timeIssue } from '../metriccanvas-authoring/core/data/time-range';
import { issueDetails } from '../metriccanvas-authoring/core/data/types';
import { scanPageData, projectDataSources } from '../metriccanvas-authoring/core/page/data-scan';
import { scopePageData } from '../metriccanvas-authoring/core/page/data-scope';
import {
  scanPageData as legacyScan,
  hashBytes,
} from '../tools/scripts/local-authoring/local-authoring-data-analysis';
import { scopePageData as legacyScope } from '../tools/scripts/local-authoring/local-authoring-data-scope';

const schema: typeof import('../metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/schema.json') =
  JSON.parse(
    readFileSync(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/schema.json',
      'utf8',
    ),
  );
interface ScanVector {
  page: string;
  document?: Record<string, unknown>;
  components: string[];
  scanSha256: string;
  scopeSha256: string | null;
  diagnostics: unknown[];
}
const parity: { cases: ScanVector[] } = JSON.parse(
  readFileSync('tools/fixtures/local-authoring-data/scan-parity.json', 'utf8'),
);
const isolated = mkdtempSync(path.join(tmpdir(), 'authoring-data-core-'));
beforeAll((): void =>
  cpSync(
    'metriccanvas-authoring/skill/metriccanvas-local-authoring',
    path.join(isolated, 'skill'),
    { recursive: true },
  ),
);
afterAll((): void => rmSync(isolated, { recursive: true, force: true }));

describe('product authoring scan/scope preserve the frozen CLI behavior', (): void => {
  it.each(parity.cases)('complete ordered output and unchanged inputs: $page', (vector): void => {
    const page: NonNullable<ScanVector['document']> =
      vector.document ?? JSON.parse(readFileSync(vector.page, 'utf8'));
    const before = JSON.stringify({ page, schema });
    const scan = scanPageData(page, schema);
    expect(hashBytes(JSON.stringify(scan))).toBe(vector.scanSha256);
    expect(scan.diagnostics).toEqual(vector.diagnostics);
    expect(legacyScan(page, schema)).toEqual(scan);
    const input = path.join(isolated, 'page.json');
    writeFileSync(input, JSON.stringify(page));
    const args = vector.components.flatMap((id): string[] => ['--component', id]);
    const cli = spawnSync(
      process.execPath,
      [path.join(isolated, 'skill/scripts/cli.mjs'), 'scan', '--page', input, ...args],
      { cwd: isolated, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } },
    );
    expect(cli.status, cli.stderr).toBe(0);
    const { pageSha256, ...cliScan } = JSON.parse(cli.stdout);
    expect(pageSha256).toBe(hashBytes(JSON.stringify(page)));
    if (vector.components.length > 0) {
      const scoped = scopePageData(page, scan, vector.components);
      expect(hashBytes(JSON.stringify(scoped))).toBe(vector.scopeSha256);
      expect(legacyScope(page, scan, vector.components)).toEqual(scoped);
      expect(cliScan).toEqual(scoped);
    } else {
      expect(cliScan).toEqual(scan);
    }
    expect(JSON.stringify({ page, schema })).toBe(before);
  });

  it('the shared dependency graph needs no Node or filesystem adapter', (): void => {
    const result = buildSync({
      entryPoints: [
        'metriccanvas-authoring/core/page/data-scan.ts',
        'metriccanvas-authoring/core/page/data-scope.ts',
      ],
      bundle: true,
      platform: 'neutral',
      format: 'esm',
      outdir: '/unused',
      write: false,
      metafile: true,
    });
    expect(Object.keys(result.metafile.inputs).some((file): boolean => file.startsWith('tools/'))).toBe(
      false,
    );
    expect(result.outputFiles).toHaveLength(2);
  });

  it('projection does not expose inline rows or query initial rows', (): void => {
    const sources = {
      a: { fields: {}, source: { type: 'inline', rows: [{ secret: 'inline' }] } },
      b: { fields: {}, source: { type: 'query', query: { initial: [{ secret: 'query' }] } } },
    };
    const before = JSON.stringify(sources);
    const result = projectDataSources(sources);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(sources)).toBe(before);
  });
});

it('includes source-candidate outputs in complete scans and component reading closures', (): void => {
  const page: typeof import('../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json') =
    JSON.parse(
      readFileSync(
        'pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
        'utf8',
      ),
    );
  const scan = scanPageData(page, schema);
  expect(
    scan.uses
      .filter((use): boolean => use.path.includes('/candidates/'))
      .map((use): Array<string | undefined> => [use.source, use.field]),
  ).toEqual([
    ['office-options', 'office'],
    ['office-options', 'office'],
    ['office-options', 'office'],
    ['office-options', 'office'],
    ['organization-options', 'code'],
    ['organization-options', 'name'],
    ['organization-options', 'parent'],
    ['channel-options', 'code'],
    ['channel-options', 'name'],
    ['organizations', 'code'],
    ['organizations', 'name'],
    ['organizations', 'parent'],
    ['fscp-service-options', 'service'],
    ['fscp-service-options', 'service'],
    ['fexc-service-options', 'service'],
    ['fexc-service-options', 'service'],
    ['fced-service-options', 'service'],
    ['fced-service-options', 'service'],
  ]);
  const scope = scopePageData(page, scan, ['fsc-organization-picker']);
  expect(Object.keys(scope.sources)).toContain('organization-options');
  expect(Object.keys(scope.sources)).toContain('channel-options');
  expect(scope.diagnostics).toEqual([]);
});

it('uses declared time granularities and error guidance only', (): void => {
  expect(timeIssue({ granularity: 'constructor', start: '2024', end: '2025' }, '/time')).toEqual({
    code: 'TIME_GRANULARITY_UNSUPPORTED',
    path: '/time/granularity',
  });
  expect(issueDetails('constructor')).toMatchObject({
    action: 'correct_affected_input',
    recoveryOwner: 'model',
  });
});
