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
  checkInvariantsCatalog,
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
  it('passes dashboard + report profiles, 1:1 component bijection (13/13 & 12/12), bounded L2 + protected L3 page inventory, and capability matrix', () => {
    const result = runFullGovernanceChecks(repoRoot, governanceRoot);
    assert.equal(result.ok, true, result.violations.join('\n'));
    const inventory = JSON.parse(readFileSync(join(governanceRoot, 'pages-inventory.json'), 'utf8'));
    const l2Count = inventory.pages.filter((item) => item.tier.startsWith('L2-')).length;
    assert.ok(l2Count <= 25, `L2 capability/platform regression pages exceeded cap: ${l2Count}`);
    assert.equal(result.summary.pagesInventoried, inventory.pages.length);
    assert.ok(result.summary.protectedAssets >= 40, `Expected >=40 protected core assets, got ${result.summary.protectedAssets}`);
    assert.ok(result.summary.totalCapabilities >= 215);
    assert.equal(result.summary.pilotUncovered, 0);
    assert.equal(result.summary.dashboardComponents, '13/13');
    assert.equal(result.summary.reportComponents, '12/12');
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
      unlinkSync(join(tempDir, 'dashboard/components/button.md'));
      writeFileSync(join(tempDir, 'dashboard/components/chart.md'), '# merged\n');
      const result = checkComponentCardBijection(repoRoot, tempDir, 'dashboard');
      assert.ok(
        result.violations.includes('COMPONENT_CARD_MISSING(dashboard): components/button.md'),
      );
      assert.ok(result.violations.includes('COMPONENT_CARD_EXTRA(dashboard): components/chart.md'));
    });
  });

  it('Gate B rejects uncovered component types in L1 golden examples', () => {
    withTempGovernance((tempDir) => {
      unlinkSync(join(tempDir, 'dashboard/examples/golden-dashboard-map-and-ranking.json'));
      const result = checkComponentL1Coverage(repoRoot, tempDir, 'dashboard');
      assert.ok(result.violations.includes('COMPONENT_L1_UNCOVERED(dashboard): button'));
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
      assert.ok(
        result.violations.some((v) => v.startsWith('CAPABILITY_MISSING_PLAYGROUND_TARGET(')),
      );
    });
  });

  it('enforces the 6.146+ new-capability ratchet: explicit registration, L1 golden coverage (or explicit reason), and governed Skill doc keywords', () => {
    withTempGovernance((tempDir) => {
      const layoutPath = join(tempDir, 'capabilities', 'layout-and-cards.json');
      const cardPath = join(tempDir, 'dashboard/components/metricCard.md');
      const goldenPath = join(tempDir, 'dashboard/examples/golden-multi-object-paged-union.json');

      // 1. Unregistered 6.146+ capability must fail (no implicit SCHEMA_ONLY).
      const layoutDomain = JSON.parse(readFileSync(layoutPath, 'utf8'));
      const originalEntry = structuredClone(
        layoutDomain.entries.find((item) => item.capability === 'metric-card-change-action'),
      );
      layoutDomain.entries = layoutDomain.entries.filter(
        (item) => item.capability !== 'metric-card-change-action',
      );
      writeFileSync(layoutPath, JSON.stringify(layoutDomain));
      const unregistered = checkCapabilityMatrix(repoRoot, tempDir);
      assert.ok(
        unregistered.violations.some((v) => v.startsWith('CAPABILITY_UNREGISTERED_NEW(metric-card-change-action@6.146)')),
      );

      // 2. SCHEMA_ONLY without reason AND missing governedDoc/docKeywords must both fail.
      layoutDomain.entries.unshift({
        capability: 'metric-card-change-action',
        disposition: 'SCHEMA_ONLY',
        verificationTarget: 'L2_COMPONENT',
      });
      writeFileSync(layoutPath, JSON.stringify(layoutDomain));
      const missingL1AndDoc = checkCapabilityMatrix(repoRoot, tempDir);
      assert.ok(
        missingL1AndDoc.violations.some((v) =>
          v.startsWith('CAPABILITY_NEW_MISSING_L1_OR_REASON(metric-card-change-action@6.146)'),
        ),
      );
      assert.ok(
        missingL1AndDoc.violations.some((v) =>
          v.startsWith('CAPABILITY_NEW_MISSING_GOVERNED_DOC(metric-card-change-action@6.146)'),
        ),
      );

      // 3. Restoring L1-dashboard + governedDoc but stripping changes[].action from golden JSON and card keyword must fail.
      layoutDomain.entries[0] = originalEntry;
      writeFileSync(layoutPath, JSON.stringify(layoutDomain));
      const golden = JSON.parse(readFileSync(goldenPath, 'utf8'));
      for (const row of golden.sections[1].components[0].props.rows) {
        delete row.changes;
      }
      writeFileSync(goldenPath, JSON.stringify(golden));
      writeFileSync(cardPath, readFileSync(cardPath, 'utf8').replace('changes[].action', 'removed-token'));
      const missingGoldenAndKeyword = checkCapabilityMatrix(repoRoot, tempDir);
      assert.ok(
        missingGoldenAndKeyword.violations.includes(
          'CAPABILITY_MISSING_L1_COVERAGE(metric-card-change-action): dashboard',
        ),
      );
      assert.ok(
        missingGoldenAndKeyword.violations.some((v) =>
          v.startsWith('CAPABILITY_GOVERNED_DOC_KEYWORD_MISSING(metric-card-change-action):'),
        ),
      );
    });
  });
});

it('requires a unique invariant per diagnostic code within each profile', () => {
  withTempGovernance((dir) => {
    const path = join(dir, 'invariants.json');
    const entry = {
      id: 'first',
      profiles: ['dashboard'],
      errorCodes: ['METRIC_CARD_TIP_CONFLICT'],
    };
    const check = (profiles) => {
      writeFileSync(
        path,
        JSON.stringify({ invariants: [entry, { ...entry, id: 'second', profiles }] }),
      );
      return checkInvariantsCatalog(repoRoot, dir).violations;
    };
    assert.deepEqual(check(['report']), []);
    assert.deepEqual(check(['report', 'dashboard']), [
      'INVARIANTS_DUPLICATE_CODE(dashboard/METRIC_CARD_TIP_CONFLICT): first, second',
    ]);
  });
});
