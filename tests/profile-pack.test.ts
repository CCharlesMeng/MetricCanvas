import type { JsonObject } from '../packages/page/src/query';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deriveProfileAuthoringSchema } from '../packages/page/src/schema-profile';
import { versionPolicy } from '../packages/page/src/version';
import { buildProfilePack } from '../tools/authoring-governance/build-profile-pack';

const repoRoot = resolve(import.meta.dirname, '..');

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'mc-profile-pack-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function collectAllFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectAllFiles(abs, out);
      continue;
    }
    if (entry.isFile()) {
      out.push(abs);
    }
  }
  return out;
}

interface ToolOperation {
  inputSchema: { properties: Record<string, JsonObject> };
}
interface ToolInterface {
  operations: Record<string, ToolOperation> & {
    'results.normalize.v2': {
      inputSchema: {
        properties: {
          executions: { items: { oneOf: Array<{ properties: Record<string, JsonObject> }> } };
        };
      };
    };
    'query.prepare': { inputSchema: { properties: { spec: { $comment: string } } } };
  };
}

interface ToolSchema { format: string; examples: object[] }
interface SchemaViews {
  spec: ToolSchema & {
    $defs: {
      unit: { properties: { intent: { enum: string[] }; pinnedComponent: { enum: string[] } } };
    };
  };
  executions: ToolSchema & { $defs: { canonicalExecution: object; rawDqeExecution: object } };
  'components/table': { definitions: { tableComponent: object } };
}

function invokeContentRead<K extends keyof SchemaViews>(
  packDir: string,
  cwd: string,
  input: { topic: 'schemas'; key: K },
): { status: string; data: { truncated: boolean; json: SchemaViews[K] } } {
  return JSON.parse(
    execFileSync('node', [join(packDir, 'mc-tools/cli.mjs'), 'invoke', 'content.read'], {
      cwd,
      input: JSON.stringify({
        format: 'metriccanvas-mc-request/1',
        requestId: 'profile-pack-test',
        input,
      }),
      encoding: 'utf8',
    }),
  );
}

describe('profile-scoped 4-artifact packs (Phase 3)', (): void => {
  it('builds deterministic, lean report and dashboard packs strictly containing 4 artifacts', (): void => {
    withTempDir((tmp): void => {
      const reportOut = join(tmp, 'report-a');
      const reportOut2 = join(tmp, 'report-b');
      const dashOut = join(tmp, 'dashboard');

      const r1 = buildProfilePack(repoRoot, 'report', reportOut);
      const r2 = buildProfilePack(repoRoot, 'report', reportOut2);
      const d1 = buildProfilePack(repoRoot, 'dashboard', dashOut);

      // Deterministic releaseId across two independent exports
      expect(r1.releaseId).toBe(r2.releaseId);

      // Strict 4-artifact layout
      expect(readdirSync(reportOut).sort()).toEqual([
        'mc-content',
        'mc-content.md',
        'mc-tools',
        'mc-tools.md',
      ]);
      expect(readdirSync(dashOut).sort()).toEqual([
        'mc-content',
        'mc-content.md',
        'mc-tools',
        'mc-tools.md',
      ]);

      // Relaxed total pack budget + strict per-file anti-truncation caps
      expect(r1.contentBytes).toBeLessThan(1_500_000);
      expect(d1.contentBytes).toBeLessThan(2_000_000);
      expect(r1.contentBytes).toBeLessThan(d1.contentBytes);

      for (const outDir of [reportOut, dashOut]) {
        const toolsGuideBytes = readFileSync(join(outDir, 'mc-tools.md')).length;
        expect(toolsGuideBytes).toBeGreaterThan(6_000);
        expect(toolsGuideBytes).toBeLessThan(16_384);
        const contentGuideBytes = readFileSync(join(outDir, 'mc-content.md')).length;
        expect(contentGuideBytes).toBeLessThan(16_384);
        for (const filePath of collectAllFiles(join(outDir, 'mc-content'))) {
          const byteLen = readFileSync(filePath).length;
          expect(byteLen, `file exceeds 32KB cap: ${filePath}`).toBeLessThan(32_768);
          if (filePath.endsWith('.md')) {
            expect(byteLen, `markdown card exceeds 16KB cap: ${filePath}`).toBeLessThan(16_384);
          }
        }
      }

      checkStandaloneTools(tmp, reportOut, dashOut);
      checkInterfaces(tmp, reportOut, dashOut);
      checkSchemaSlices(tmp, reportOut, dashOut);
    });
  }, 30_000);
});

function checkStandaloneTools(tmp: string, reportOut: string, dashOut: string): void {
  // Out-of-repo standalone execution from unrelated cwd
  const checkReport: { ok: boolean; profile: string } = JSON.parse(
    execFileSync('node', [join(reportOut, 'mc-tools/cli.mjs'), 'check-release'], {
      cwd: tmp,
      encoding: 'utf8',
    }),
  );
  expect(checkReport.ok).toBe(true);
  expect(checkReport.profile).toBe('report');

  const checkDash: { ok: boolean; profile: string } = JSON.parse(
    execFileSync('node', [join(dashOut, 'mc-tools/cli.mjs'), 'check-release'], {
      cwd: tmp,
      encoding: 'utf8',
    }),
  );
  expect(checkDash.ok).toBe(true);
  expect(checkDash.profile).toBe('dashboard');

  // Validate L1 golden example with bundled standalone CLI
  const sampleReport = join(
    reportOut,
    'mc-content/examples/golden-report-business-overview.json',
  );
  const valReport: { ok: boolean; warnings: string[] } = JSON.parse(
    execFileSync('node', [join(reportOut, 'mc-tools/cli.mjs'), 'validate', sampleReport], {
      cwd: tmp,
      encoding: 'utf8',
    }),
  );
  expect(valReport.ok).toBe(true);
  expect(valReport.warnings).toEqual([]);

  // Dashboard CLI supports table.scaffold; Report CLI explicitly rejects it
  const intentJson = JSON.stringify({
    kind: 'multi-metric-record-join',
    pageId: 'out-of-repo-scaffold',
    title: '仓外脚手架测试',
  });
  const scaffoldRes: { ok: boolean; document: { schemaVersion: string } } = JSON.parse(
    execFileSync('node', [join(dashOut, 'mc-tools/cli.mjs'), 'scaffold'], {
      cwd: tmp,
      input: intentJson,
      encoding: 'utf8',
    }),
  );
  expect(scaffoldRes.ok).toBe(true);
  expect(scaffoldRes.document.schemaVersion).toBe(versionPolicy.current);

  const reportIface: { operations: Record<string, ToolOperation> } = JSON.parse(
    readFileSync(join(reportOut, 'mc-tools/interface.json'), 'utf8'),
  );
  expect(reportIface.operations['table.scaffold']).toBeUndefined();
  expect(reportIface.operations['page.scaffold']).toBeUndefined();

  const dashIface: { operations: Record<string, ToolOperation> } = JSON.parse(
    readFileSync(join(dashOut, 'mc-tools/interface.json'), 'utf8'),
  );
  expect(dashIface.operations['page.scaffold']).toBeDefined();

  const dashToolsGuide = readFileSync(join(dashOut, 'mc-tools.md'), 'utf8');
  expect(dashToolsGuide).toContain('pendingSlots: []');
  expect(dashToolsGuide).toContain('无需再重复把整页 JSON 传给');
}

function checkInterfaces(tmp: string, reportOut: string, dashOut: string): void {
  // Verify interface.json preserves nested input schemas (prevents compactInputSchema regression)
  for (const outDir of [reportOut, dashOut]) {
    const iface: ToolInterface = JSON.parse(
      readFileSync(join(outDir, 'mc-tools/interface.json'), 'utf8'),
    );
    expect(iface.operations['page.normalize']).toBeDefined();
    expect(iface.operations['page.bind']).toBeDefined();
    const normExec = iface.operations['results.normalize.v2'].inputSchema.properties.executions;
    expect(normExec.items).toBeDefined();
    expect(Array.isArray(normExec.items.oneOf)).toBe(true);
    expect(normExec.items.oneOf[0].properties.rows).toBeDefined();
    expect(normExec.items.oneOf[1].properties.data).toBeDefined();
    expect(normExec.items.oneOf[1].properties.total_count).toBeDefined();
    const prepSpec = iface.operations['query.prepare'].inputSchema.properties.spec;
    expect(prepSpec.$comment).toContain("content.read(topic='schemas', key='spec')");
    const stRes: { status: string; checks: Array<{ passed: boolean }> } = JSON.parse(
      execFileSync('node', [join(outDir, 'mc-tools/cli.mjs'), 'self-test'], {
        cwd: tmp,
        encoding: 'utf8',
      }),
    );
    expect(stRes.status).toBe('ok');
    expect(stRes.checks.every((c: { passed: boolean }): boolean => c.passed)).toBe(true);
  }
}

function checkSchemaSlices(tmp: string, reportOut: string, dashOut: string): void {
  // Verify 100% lossless partitioned page schema slices + materialized tool input schemas
  const compat: typeof import('../contracts/metriccanvas/page/schema.json') = JSON.parse(
    readFileSync(join(repoRoot, 'contracts/metriccanvas/page/schema.json'), 'utf8'),
  );
  const expectedIntents = JSON.parse(
    readFileSync(
      join(repoRoot, 'metriccanvas-authoring/contracts/exported/analysis-intents.json'),
      'utf8',
    ),
  ).intents as string[];

  for (const [profile, outDir, expectedCompCount] of [
    ['dashboard', dashOut, 13],
    ['report', reportOut, 12],
  ] as const) {
    const fullSchema = deriveProfileAuthoringSchema(compat, versionPolicy.current, profile);
    const expectedDefs = new Set(Object.keys((fullSchema.definitions ?? {}) as object));
    const seenDefs = new Set<string>();
    const indexJson: { schemas: Record<string, string> } = JSON.parse(
      readFileSync(join(outDir, 'mc-content/index.json'), 'utf8'),
    );
    const schemaEntries = Object.entries<string>(indexJson.schemas ?? {});
    expect(schemaEntries.length).toBeGreaterThan(20);
    for (const [, relPath] of schemaEntries) {
      const raw = readFileSync(join(outDir, 'mc-content', relPath));
      const parsed: { format: string; definitions?: Record<string, JsonObject> } = JSON.parse(
        raw.toString('utf8'),
      );
      if (parsed.format !== 'metriccanvas-schema-slice/1') {
        continue;
      }
      for (const defKey of Object.keys(parsed.definitions ?? {})) {
        expect(seenDefs.has(defKey)).toBe(false);
        seenDefs.add(defKey);
      }
    }
    expect([...seenDefs].sort()).toEqual([...expectedDefs].sort());

    const tableGuide = readFileSync(join(outDir, 'mc-content/components/table.md'), 'utf8');
    expect(tableGuide).toContain('schemas/components/table');
    expect(tableGuide).toContain('### 最小片段');
    const catalog = JSON.parse(readFileSync(join(outDir, 'mc-content/protocols/error-catalog.json'), 'utf8'));
    const rules = JSON.parse(readFileSync(join(outDir, 'mc-content', catalog.invariantSource), 'utf8'));
    const ruleIds = rules.invariants.map((rule: { id: string }) => rule.id);
    for (const item of Object.values<{ invariantIds?: string[] }>(catalog.errors)) {
      expect(ruleIds).toEqual(expect.arrayContaining(item.invariantIds ?? []));
    }
    expect(catalog.errors.QUERY_MAPPING_ERROR.guidance[0]).toContain('保留字段');

    const specRead = invokeContentRead(outDir, tmp, { topic: 'schemas', key: 'spec' });
    expect(specRead.status).toBe('ok');
    expect(specRead.data.truncated).toBe(false);
    expect(specRead.data.json.format).toBe('metriccanvas-tool-schema/1');
    expect(JSON.stringify(specRead.data.json)).not.toContain('x-metriccanvas-closed-set');
    expect(specRead.data.json.$defs.unit.properties.intent.enum).toEqual(expectedIntents);
    expect(specRead.data.json.$defs.unit.properties.pinnedComponent.enum).toHaveLength(
      expectedCompCount,
    );
    expect(specRead.data.json.examples.length).toBeGreaterThanOrEqual(2);

    const execRead = invokeContentRead(outDir, tmp, { topic: 'schemas', key: 'executions' });
    expect(execRead.status).toBe('ok');
    expect(execRead.data.truncated).toBe(false);
    expect(execRead.data.json.format).toBe('metriccanvas-tool-schema/1');
    expect(execRead.data.json.$defs.canonicalExecution).toBeDefined();
    expect(execRead.data.json.$defs.rawDqeExecution).toBeDefined();
    expect(execRead.data.json.examples.length).toBeGreaterThanOrEqual(2);
  }

  const sliceRead = invokeContentRead(dashOut, tmp, {
    topic: 'schemas',
    key: 'components/table',
  });
  expect(sliceRead.status).toBe('ok');
  expect(sliceRead.data.truncated).toBe(false);
  expect(sliceRead.data.json.definitions.tableComponent).toBeDefined();
}
