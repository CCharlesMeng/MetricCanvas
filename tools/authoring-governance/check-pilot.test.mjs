import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  checkCoverageAndCatalog,
  checkMarkdownBoundaries,
  runPilotChecks,
} from './check-pilot.mjs';

const governanceRoot = resolve(fileURLToPath(import.meta.url), '..');
const repoRoot = resolve(governanceRoot, '../..');

function withTempPilot(fn) {
  const tempDir = mkdtempSync(join(tmpdir(), 'mc-governance-pilot-'));
  try {
    cpSync(governanceRoot, tempDir, { recursive: true });
    return fn(tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

describe('authoring-governance Phase 0 pilot checks', () => {
  it('passes all gates, dual validation, and 100% feature coverage on the landed pilot', () => {
    const result = runPilotChecks(repoRoot, governanceRoot);
    assert.equal(result.ok, true, result.violations.join('\n'));
    assert.equal(result.coverage.uncovered.length, 0);
    assert.ok(result.coverage.totalDenominator >= 25);
  });

  it('blocks unauthorized scenario spec files via closed-set allowlist', () => {
    withTempPilot((tempDir) => {
      writeFileSync(join(tempDir, 'dashboard/specs/contract-custom-scenario.md'), '# bad\n');
      const violations = checkMarkdownBoundaries(join(tempDir, 'dashboard'));
      assert.ok(violations.some((item) => item.startsWith('SPEC_NOT_IN_ALLOWLIST:')));
    });
  });

  it('blocks JSON DSL blocks and concrete DSL fields inside workflows', () => {
    withTempPilot((tempDir) => {
      writeFileSync(
        join(tempDir, 'dashboard/workflows/edit-data.md'),
        '# 流程\n```json\n{"canSelectPage": true}\n```\n',
      );
      const violations = checkMarkdownBoundaries(join(tempDir, 'dashboard'));
      assert.ok(violations.some((item) => item.startsWith('WORKFLOW_HAS_JSON_BLOCK:')));
      assert.ok(
        violations.some((item) => item.includes('WORKFLOW_LEAKS_DSL_FIELD(canSelectPage)')),
      );
    });
  });

  it('blocks workflow steps and version history prose inside knowledge cards while keeping size advisory-only', () => {
    withTempPilot((tempDir) => {
      writeFileSync(
        join(tempDir, 'dashboard/specs/data-sources.md'),
        `# 机制\n6.72 起支持新特性；第一步先执行 snapshot-attempt。\n${'a'.repeat(8500)}\n`,
      );
      const advisories = [];
      const violations = checkMarkdownBoundaries(join(tempDir, 'dashboard'), advisories);
      assert.ok(advisories.some((item) => item.startsWith('CARD_SIZE_ADVISORY')));
      assert.ok(!violations.some((item) => item.startsWith('CARD_OVER_BUDGET')));
      assert.ok(violations.some((item) => item.startsWith('KNOWLEDGE_HAS_WORKFLOW_STEP:')));
      assert.ok(violations.some((item) => item.startsWith('KNOWLEDGE_HAS_VERSION_HISTORY:')));
    });
  });

  it('detects uncovered features and false cover claims in catalog.json', () => {
    withTempPilot((tempDir) => {
      const catalogPath = join(tempDir, 'dashboard/catalog.json');
      const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
      catalog.examples = catalog.examples.filter(
        (item) => item.id !== 'golden-multi-slot-pinned-table',
      );
      catalog.examples[0].covers.push('table.pinnedRow');
      const result = checkCoverageAndCatalog(repoRoot, join(tempDir, 'dashboard'), catalog);
      assert.ok(result.violations.some((item) => item.includes('FALSE_COVER_CLAIM')));
      assert.ok(result.violations.some((item) => item === 'UNCOVERED_FEATURE: table.pinnedRow'));
    });
  });
});
