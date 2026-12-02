import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkCapabilityMatrix,
  checkComponentCardBijection,
  checkComponentL1Coverage,
  checkPagesInventory,
  checkProtectedAssets,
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

describe('full authoring governance checks (Batch 1)', () => {
  it('passes dashboard + report profiles, 1:1 component bijection (18/18 & 15/15), bounded L2 + protected L3 page inventory, and capability matrix', () => {
    const result = runFullGovernanceChecks(repoRoot, governanceRoot);
    assert.equal(result.ok, true, result.violations.join('\n'));
    const inventory = JSON.parse(readFileSync(join(governanceRoot, 'pages-inventory.json'), 'utf8'));
    const l2Count = inventory.pages.filter((item) => item.tier.startsWith('L2-')).length;
    assert.ok(l2Count <= 25, `L2 capability/platform regression pages exceeded cap: ${l2Count}`);
    assert.equal(result.summary.pagesInventoried, inventory.pages.length);
    assert.ok(result.summary.protectedAssets >= 40, `Expected >=40 protected core assets, got ${result.summary.protectedAssets}`);
    assert.ok(result.summary.totalCapabilities >= 215);
    assert.equal(result.summary.pilotUncovered, 0);
    assert.equal(result.summary.dashboardComponents, '18/18');
    assert.equal(result.summary.reportComponents, '15/15');
  });

  it('rejects missing protected L3 business pages, missing L1 golden examples, or stripped protected flag on L3', () => {
    withTempGovernance((tempDir) => {
      const invPath = join(tempDir, 'pages-inventory.json');
      const inventory = JSON.parse(readFileSync(invPath, 'utf8'));
      const firstL3 = inventory.pages.find((item) => item.tier === 'L3-business');
      delete firstL3.protected;
      inventory.pages.push({
        path: 'pages/business/dashboard/ioc/missing-protected.json',
        id: 'missing-protected',
        layout: 'dashboard',
        schemaVersion: '6.144',
        bytes: 100,
        tier: 'L3-business',
        protected: true,
      });
      writeFileSync(invPath, JSON.stringify(inventory));
      unlinkSync(join(tempDir, 'dashboard/examples/golden-multi-object-paged-union.json'));

      const result = checkProtectedAssets(repoRoot, tempDir);
      assert.ok(result.violations.includes(`PROTECTED_FLAG_MISSING: ${firstL3.path}`));
      assert.ok(result.violations.includes('PROTECTED_ASSET_MISSING: pages/business/dashboard/ioc/missing-protected.json'));
      assert.ok(result.violations.includes('PROTECTED_ASSET_MISSING: dashboard/examples/golden-multi-object-paged-union.json'));
    });
  });

  it('Gate A rejects missing or orphan component cards against profile schema enum', () => {
    withTempGovernance((tempDir) => {
      unlinkSync(join(tempDir, 'dashboard/components/gauge.md'));
      writeFileSync(join(tempDir, 'dashboard/components/chart.md'), '# merged\n');
      const result = checkComponentCardBijection(repoRoot, tempDir, 'dashboard');
      assert.ok(result.violations.includes('COMPONENT_CARD_MISSING(dashboard): components/gauge.md'));
      assert.ok(result.violations.includes('COMPONENT_CARD_EXTRA(dashboard): components/chart.md'));
    });
  });

  it('Gate B rejects uncovered component types in L1 golden examples', () => {
    withTempGovernance((tempDir) => {
      unlinkSync(join(tempDir, 'dashboard/examples/golden-dashboard-line-gauge-kv.json'));
      const result = checkComponentL1Coverage(repoRoot, tempDir, 'dashboard');
      assert.ok(result.violations.includes('COMPONENT_L1_UNCOVERED(dashboard): lineChart'));
      assert.ok(result.violations.includes('COMPONENT_L1_UNCOVERED(dashboard): gauge'));
    });
  });

  it('rejects dashboard-only specs added into report profile', () => {
    withTempGovernance((tempDir) => {
      writeFileSync(join(tempDir, 'report/specs/interactions-and-export.md'), '# extra\n');
      const result = checkReportProfile(repoRoot, tempDir, { runProductValidator: false });
      assert.equal(result.ok, false);
      assert.ok(result.violations.some((item) => item.startsWith('REPORT_SPEC_NOT_ALLOWED:')));
    });
  });

  it('allows capability page changes without inventory churn while still protecting pages/business/**', () => {
    withTempGovernance((tempDir) => {
      const invPath = join(tempDir, 'pages-inventory.json');
      const inventory = JSON.parse(readFileSync(invPath, 'utf8'));
      inventory.pages = inventory.pages.filter((item) => item.path.startsWith('pages/business/'));
      writeFileSync(invPath, JSON.stringify(inventory));
      const clean = checkPagesInventory(repoRoot, tempDir);
      assert.deepEqual(clean.violations, []);

      inventory.pages.push({
        path: 'pages/business/dashboard/ioc/missing-business.json',
        tier: 'L3-business',
        protected: true,
      });
      writeFileSync(invPath, JSON.stringify(inventory));
      const missing = checkPagesInventory(repoRoot, tempDir);
      assert.ok(
        missing.violations.includes(
          'PROTECTED_BUSINESS_PAGE_MISSING: pages/business/dashboard/ioc/missing-business.json',
        ),
      );
    });
  });

  it('defaults unlisted capabilities to implicit SCHEMA_ONLY while still validating explicit matrix entries', () => {
    withTempGovernance((tempDir) => {
      const reportPath = join(tempDir, 'capabilities', 'report-and-export.json');
      const reportDomain = JSON.parse(readFileSync(reportPath, 'utf8'));
      reportDomain.entries = reportDomain.entries.filter((item) => item.capability !== 'page-i18n');
      const cardEntry = reportDomain.entries.find((item) => item.disposition === 'LINTER_AND_CARD');
      cardEntry.componentCard = 'report/components/nonexistent.md';
      writeFileSync(reportPath, JSON.stringify(reportDomain));

      const tablePath = join(tempDir, 'capabilities', 'table.json');
      const tableDomain = JSON.parse(readFileSync(tablePath, 'utf8'));
      tableDomain.entries[0].verificationTarget = 'L3_PLAYGROUND:nonexistent-page#main';
      writeFileSync(tablePath, JSON.stringify(tableDomain));

      const result = checkCapabilityMatrix(repoRoot, tempDir);
      assert.equal(result.implicitSchemaOnly, 1);
      assert.ok(!result.violations.some((v) => v.startsWith('CAPABILITY_UNCOVERED:')));
      assert.ok(result.violations.some((v) => v.startsWith('CAPABILITY_MISSING_CARD(')));
      assert.ok(result.violations.some((v) => v.startsWith('CAPABILITY_MISSING_PLAYGROUND_TARGET(')));
    });
  });
});
