import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRelayHandoffBundle } from '../tools/authoring-governance/relay-handoff-cli';

const repoRoot = resolve(import.meta.dirname, '..');

describe('pure-JS Relay 3.0.0 dual-pack handoff CLI', (): void => {
  it('packs deterministic <400KB pure-JS archives and installs via zero-dependency install.mjs', (): void => {
    const tmp = mkdtempSync(join(tmpdir(), 'mc-handoff-test-'));
    try {
      const outDir = join(tmp, 'handoff');
      const installDest = join(tmp, 'installed-packs');
      const manifest = buildRelayHandoffBundle(repoRoot, outDir) as {
        engine: string;
        runtime: { pythonRequired: boolean };
        packs: Record<string, { archiveBytes: number; contentBytes: number; releaseId: string }>;
      };

      expect(manifest.engine).toBe('pure-nodejs-esm');
      expect(manifest.runtime.pythonRequired).toBe(false);
      expect(manifest.packs.dashboard!.archiveBytes).toBeLessThan(400_000);
      expect(manifest.packs.report!.archiveBytes).toBeLessThan(400_000);
      expect(manifest.packs.dashboard!.contentBytes).toBeLessThan(400_000);
      expect(manifest.packs.report!.contentBytes).toBeLessThan(250_000);

      const receiptText = execFileSync(
        process.execPath,
        [join(outDir, 'install.mjs'), '--dest', installDest],
        {
          cwd: tmp,
          encoding: 'utf8',
        },
      );
      expect(receiptText).toContain('VERIFIED');
      expect(receiptText).toContain(manifest.packs.dashboard!.releaseId);
      expect(receiptText).toContain(manifest.packs.report!.releaseId);
      expect(existsSync(join(installDest, 'dashboard/mc-tools/cli.mjs'))).toBe(true);
      expect(existsSync(join(installDest, 'report/mc-tools/cli.mjs'))).toBe(true);
      expect(existsSync(join(installDest, 'dashboard/mc-tools/requirements.txt'))).toBe(false);
      expect(readFileSync(join(outDir, 'README.md'), 'utf8')).toContain('node install.mjs --dest');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});
