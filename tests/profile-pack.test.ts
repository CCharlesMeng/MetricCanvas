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

describe('profile-scoped 4-artifact packs (Phase 3)', () => {
  it('builds deterministic, lean report and dashboard packs strictly containing 4 artifacts', () => {
    withTempDir((tmp) => {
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

      // Massive shrinkage vs ~34 MB monolithic mc-content (>98% reduction)
      expect(r1.contentBytes).toBeLessThan(500_000);
      expect(d1.contentBytes).toBeLessThan(700_000);
      expect(r1.contentBytes).toBeLessThan(d1.contentBytes);

      // Out-of-repo standalone execution from unrelated cwd
      const checkReport = JSON.parse(
        execFileSync('node', [join(reportOut, 'mc-tools/cli.mjs'), 'check-release'], {
          cwd: tmp,
          encoding: 'utf8',
        }),
      );
      expect(checkReport.ok).toBe(true);
      expect(checkReport.profile).toBe('report');

      const checkDash = JSON.parse(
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
      const valReport = JSON.parse(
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
      const scaffoldRes = JSON.parse(
        execFileSync('node', [join(dashOut, 'mc-tools/cli.mjs'), 'scaffold'], {
          cwd: tmp,
          input: intentJson,
          encoding: 'utf8',
        }),
      );
      expect(scaffoldRes.ok).toBe(true);
      expect(scaffoldRes.document.schemaVersion).toBe('6.143');

      const reportIface = JSON.parse(
        readFileSync(join(reportOut, 'mc-tools/interface.json'), 'utf8'),
      );
      expect(reportIface.operations['table.scaffold']).toBeUndefined();

      // Verify 100% lossless partitioned schema slices (<18KB each, readable via content.read)
      const compat = JSON.parse(
        readFileSync(join(repoRoot, 'contracts/metriccanvas/page/schema.json'), 'utf8'),
      );
      for (const [profile, outDir] of [
        ['dashboard', dashOut],
        ['report', reportOut],
      ] as const) {
        const fullSchema = deriveProfileAuthoringSchema(compat, versionPolicy.current, profile);
        const expectedDefs = new Set(Object.keys((fullSchema.definitions ?? {}) as object));
        const seenDefs = new Set<string>();
        const indexJson = JSON.parse(readFileSync(join(outDir, 'mc-content/index.json'), 'utf8'));
        const schemaEntries = Object.entries<string>(indexJson.schemas ?? {});
        expect(schemaEntries.length).toBeGreaterThan(20);
        for (const [, relPath] of schemaEntries) {
          const raw = readFileSync(join(outDir, 'mc-content', relPath));
          const parsed = JSON.parse(raw.toString('utf8'));
          for (const defKey of Object.keys(parsed.definitions ?? {})) {
            expect(seenDefs.has(defKey)).toBe(false);
            seenDefs.add(defKey);
          }
        }
        expect([...seenDefs].sort()).toEqual([...expectedDefs].sort());
      }

      const sliceRead = JSON.parse(
        execFileSync('node', [join(dashOut, 'mc-tools/cli.mjs'), 'invoke', 'content.read'], {
          cwd: tmp,
          input: JSON.stringify({
            format: 'metriccanvas-mc-request/1',
            requestId: 'read-schema-slice',
            input: { topic: 'schemas', key: 'components/table' },
          }),
          encoding: 'utf8',
        }),
      );
      expect(sliceRead.status).toBe('ok');
      expect(sliceRead.data.truncated).toBe(false);
      expect(sliceRead.data.json.definitions.tableComponent).toBeDefined();
    });
  });
});
