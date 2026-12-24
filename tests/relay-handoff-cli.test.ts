import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { versionPolicy } from '../packages/page/src/version';
import { buildRelayHandoffBundle } from '../tools/authoring-governance/relay-handoff-cli';
import { createDeterministicTarGz, extractTarGz } from '../tools/authoring-governance/relay-tar';

const repoRoot = resolve(import.meta.dirname, '..');

function invokePackCli(
  cliPath: string,
  operation: string,
  input: Record<string, unknown>,
): { exitCode: number; payload: Record<string, unknown> } {
  const envelope = JSON.stringify({
    format: 'metriccanvas-mc-request/1',
    requestId: `test-${operation}`,
    input,
  });
  try {
    const stdout = execFileSync(process.execPath, [cliPath, 'invoke', operation], {
      input: envelope,
      encoding: 'utf8',
    });
    return { exitCode: 0, payload: JSON.parse(stdout) as Record<string, unknown> };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string };
    return {
      exitCode: failed.status ?? 1,
      payload: JSON.parse(String(failed.stdout ?? '{}')) as Record<string, unknown>,
    };
  }
}

describe('pure-JS Relay 3.0.0 dual-pack handoff CLI', (): void => {
  it('packs deterministic <400KB pure-JS archives and installs via zero-dependency install.mjs', (): void => {
    const tmp = mkdtempSync(join(tmpdir(), 'mc-handoff-test-'));
    try {
      const outDir = join(tmp, 'handoff');
      const installDest = join(tmp, 'installed-packs');
      const manifest = buildRelayHandoffBundle(repoRoot, outDir) as {
        engine: string;
        runtime: { pythonRequired: boolean };
        docs: Record<string, { file: string; bytes: number; sha256: string }>;
        packs: Record<string, { archiveBytes: number; contentBytes: number; releaseId: string }>;
      };

      expect(manifest.engine).toBe('pure-nodejs-esm');
      expect(manifest.runtime.pythonRequired).toBe(false);
      expect(manifest.packs.dashboard.archiveBytes).toBeLessThan(400_000);
      expect(manifest.packs.report.archiveBytes).toBeLessThan(400_000);
      expect(manifest.packs.dashboard.contentBytes).toBeLessThan(400_000);
      expect(manifest.packs.report.contentBytes).toBeLessThan(250_000);

      const receiptText = execFileSync(
        process.execPath,
        [join(outDir, 'install.mjs'), '--dest', installDest],
        {
          cwd: tmp,
          encoding: 'utf8',
        },
      );
      expect(receiptText).toContain('VERIFIED');
      expect(receiptText).toContain(manifest.packs.dashboard.releaseId);
      expect(receiptText).toContain(manifest.packs.report.releaseId);
      expect(existsSync(join(installDest, 'dashboard/mc-tools/cli.mjs'))).toBe(true);
      expect(existsSync(join(installDest, 'report/mc-tools/cli.mjs'))).toBe(true);
      expect(existsSync(join(installDest, 'dashboard/mc-tools/requirements.txt'))).toBe(false);
      expect(existsSync(join(outDir, 'DASHBOARD-PROMPT-DICTIONARY.md'))).toBe(true);
      expect(existsSync(join(outDir, 'RELAY-DASHBOARD-INTEGRATION-GUIDE.md'))).toBe(true);
      expect(manifest.docs.relayDashboardIntegrationGuide.file).toBe(
        'RELAY-DASHBOARD-INTEGRATION-GUIDE.md',
      );
      expect(manifest.docs.relayDashboardIntegrationGuide.bytes).toBeGreaterThan(0);
      expect(manifest.docs.relayDashboardIntegrationGuide.sha256).toMatch(/^[a-f0-9]{64}$/);
      const readme = readFileSync(join(outDir, 'README.md'), 'utf8');
      expect(readme).toContain('node install.mjs --dest');
      expect(readme).toContain('DASHBOARD-PROMPT-DICTIONARY.md');
      expect(readme).toContain('RELAY-DASHBOARD-INTEGRATION-GUIDE.md');
      expect(readme).toContain('mc_patch_draft');

      // Verify same-major higher-minor forward-compatible precheck in packaged dashboard mc-tools
      const futureMinor = `${versionPolicy.major}.${versionPolicy.minor + 1}`;
      const dashboardCli = join(installDest, 'dashboard/mc-tools/cli.mjs');
      const forwardDoc = {
        schemaVersion: futureMinor,
        id: 'forward-minor-dashboard-smoke',
        layout: 'dashboard',
        dataSources: {},
        sections: [
          {
            id: 's1',
            components: [
              { id: 't1', type: 'text', layout: { span: 12 }, props: { body: 'before' } },
            ],
          },
        ],
      };
      const proj = invokePackCli(dashboardCli, 'page.project', { document: forwardDoc });
      expect(proj.exitCode).toBe(0);
      expect(proj.payload).toMatchObject({
        status: 'ok',
        data: { readable: true, declaredVersion: futureMinor, status: 'readable' },
      });

      const dryOk = invokePackCli(dashboardCli, 'page.dry-run', {
        document: forwardDoc,
        expectedLayout: 'dashboard',
        patch: [{ op: 'replace', path: '/sections/0/components/0/props/body', value: 'after' }],
      });
      expect(dryOk.exitCode).toBe(0);
      expect(dryOk.payload).toMatchObject({
        status: 'ok',
        data: { ok: true, patchApplied: true, document: { schemaVersion: futureMinor } },
      });

      const incompatibleDoc = {
        ...forwardDoc,
        sections: [
          {
            id: 's1',
            components: [
              {
                id: 't1',
                type: 'text',
                layout: { span: 12 },
                props: { body: 'before', futureFeature: true },
              },
            ],
          },
        ],
      };
      const valFail = invokePackCli(dashboardCli, 'page.validate', { document: incompatibleDoc });
      expect(valFail.exitCode).toBe(2);
      expect(valFail.payload).toMatchObject({
        status: 'error',
        data: {
          ok: false,
          errors: expect.arrayContaining([
            expect.objectContaining({ path: '/schemaVersion' }),
            expect.objectContaining({ path: '/sections/0/components/0/props/futureFeature' }),
          ]),
        },
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});

describe('Relay evaluation archive', (): void => {
  it('reads regular files and rejects excessive file counts before writing any file', (): void => {
    const tmp = mkdtempSync(join(tmpdir(), 'mc-relay-extract-'));
    try {
      writeFileSync(join(tmp, 'note'), 'ok');
      const archive = createDeterministicTarGz(tmp, ['note']);
      expect(extractTarGz(archive, join(tmp, 'valid'))).toEqual(['note']);
      expect(readFileSync(join(tmp, 'valid/note'), 'utf8')).toBe('ok');

      const repeated = createDeterministicTarGz(tmp, Array<string>(1025).fill('note'));
      const dest = join(tmp, 'over-budget');
      expect((): string[] => extractTarGz(repeated, dest)).toThrow('Too many Relay archive files');
      expect(existsSync(dest)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('limits compressed archive size', (): void => {
    const padded = Buffer.alloc(2_000_001);
    gzipSync('').copy(padded);
    expect((): string[] => extractTarGz(padded, '.')).toThrow('Relay archive too large');
  });

  it('limits decompressed tar bytes before extracting entries', (): void => {
    const oversized = gzipSync(Buffer.alloc(8_000_001));
    expect((): string[] => extractTarGz(oversized, '.')).toThrow(
      expect.objectContaining({ code: 'ERR_BUFFER_TOO_LARGE' }),
    );
  });
});
