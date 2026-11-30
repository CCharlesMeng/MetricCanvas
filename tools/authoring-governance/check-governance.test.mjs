import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkCapabilityMatrix,
  checkReportProfile,
  runFullGovernanceChecks,
} from './check-governance.mjs';

const governanceRoot = resolve(fileURLToPath(import.meta.url), '..');
const repoRoot = resolve(governanceRoot, '../..');

function withTempGovernance(fn) {
  const tempDir = mkdtempSync(join(tmpdir(), 'mc-governance-full-'));
  try {
    cpSync(governanceRoot, tempDir, { recursive: true });
    return fn(tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

describe('full authoring governance checks (Phase 1)', () => {
  it('passes dashboard + report profiles, 264-page inventory, and 213-capability matrix', () => {
    const result = runFullGovernanceChecks(repoRoot, governanceRoot);
    assert.equal(result.ok, true, result.violations.join('\n'));
    assert.ok(result.summary.pagesInventoried >= 264);
    assert.ok(result.summary.totalCapabilities >= 213);
    assert.equal(result.summary.pilotUncovered, 0);
  });

  it('rejects dashboard-only specs added into report profile', () => {
    withTempGovernance((tempDir) => {
      writeFileSync(join(tempDir, 'report/specs/interactions-and-export.md'), '# extra\n');
      const result = checkReportProfile(repoRoot, tempDir, { runProductValidator: false });
      assert.equal(result.ok, false);
      assert.ok(result.violations.some((item) => item.startsWith('REPORT_SPEC_NOT_ALLOWED:')));
    });
  });

  it('detects missing capabilities when capability-matrix drops an entry', () => {
    withTempGovernance((tempDir) => {
      const path = join(tempDir, 'capability-matrix.json');
      const matrix = JSON.parse(readFileSync(path, 'utf8'));
      matrix.entries = matrix.entries.filter((item) => item.capability !== 'page-i18n');
      writeFileSync(path, JSON.stringify(matrix));
      const result = checkCapabilityMatrix(repoRoot, tempDir);
      assert.ok(result.violations.includes('CAPABILITY_UNCOVERED: page-i18n'));
    });
  });
});
