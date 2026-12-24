import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { pageSchema } from '../../packages/page/src/index.ts';
import { componentFieldManifest } from '../../packages/page/src/internal-design.ts';
import { COMPONENT_EDITOR_REGISTRY } from '../../apps/platform/src/lib/workbench/editing/component-editor-registry.ts';
import {
  COMPONENT_FIELD_LEDGER,
  summarizeLedgerCoverage,
} from '../../apps/platform/src/lib/workbench/editing/field-ledger.ts';
import {
  buildCurrentCoverage,
  evaluateInspectorCoverageRatchet,
  extractSchemaComponentProps,
  INSPECTOR_COVERAGE_RATCHET_PATH,
  planRatchetUpdate,
  verifyFourWayAlignment,
} from './check-inspector-coverage.mjs';

test('四方 20 类组件与全量字段 1:1 对齐且当前台账无违规', () => {
  const baseline = JSON.parse(
    readFileSync(resolve(process.cwd(), INSPECTOR_COVERAGE_RATCHET_PATH), 'utf8'),
  );
  const alignment = verifyFourWayAlignment({
    manifest: componentFieldManifest,
    schemaPropsByType: extractSchemaComponentProps(pageSchema),
    ledger: COMPONENT_FIELD_LEDGER,
    registry: COMPONENT_EDITOR_REGISTRY,
  });
  assert.equal(alignment.ok, true, alignment.violations.join('\n'));

  const actual = buildCurrentCoverage({
    ledgerSummary: summarizeLedgerCoverage(),
    registry: COMPONENT_EDITOR_REGISTRY,
    baselineComponents: baseline.components,
  });
  const evaluation = evaluateInspectorCoverageRatchet(actual, baseline);
  assert.equal(evaluation.ok, true, evaluation.violations.join('\n'));
  assert.equal(evaluation.tightenings.length, 0);
});

test('任意组件可编辑字段数、编辑等级或浏览器覆盖回退时拒绝通过并拒绝刷新台账', () => {
  const baseline = {
    components: {
      rankingCard: {
        totalFields: 5,
        editableFields: 4,
        compiled: 3,
        collection: 0,
        custom: 1,
        protected: 1,
        hidden: 0,
        editLevel: 'partial',
        browserVerified: true,
      },
    },
  };
  const regressed = {
    rankingCard: {
      totalFields: 5,
      editableFields: 3,
      compiled: 2,
      collection: 0,
      custom: 1,
      protected: 2,
      hidden: 0,
      editLevel: 'summary',
      browserVerified: false,
    },
  };

  const result = evaluateInspectorCoverageRatchet(regressed, baseline);
  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 3);
  assert.match(result.violations[0], /可编辑字段数回退/);
  assert.match(result.violations[1], /编辑等级回退/);
  assert.match(result.violations[2], /浏览器覆盖状态回退/);

  const updatePlan = planRatchetUpdate(regressed, baseline, { ok: true, violations: [] });
  assert.equal(updatePlan.ok, false);
});

test('严格提升覆盖率时允许收紧台账并输出提升明细', () => {
  const baseline = {
    components: {
      rankingCard: {
        totalFields: 5,
        editableFields: 4,
        compiled: 3,
        collection: 0,
        custom: 1,
        protected: 1,
        hidden: 0,
        editLevel: 'partial',
        browserVerified: false,
      },
    },
  };
  const improved = {
    rankingCard: {
      totalFields: 5,
      editableFields: 5,
      compiled: 4,
      collection: 0,
      custom: 1,
      protected: 0,
      hidden: 0,
      editLevel: 'full',
      browserVerified: true,
    },
  };

  const plan = planRatchetUpdate(improved, baseline, { ok: true, violations: [] });
  assert.equal(plan.ok, true);
  assert.equal(plan.tightenings.length, 3);
  assert.equal(plan.payload.totals.editableFields, 5);
  assert.equal(plan.payload.totals.browserVerified, 1);
});

test('四方字段集合存在漏接或多余键时立即报错', () => {
  const brokenLedger = {
    ...COMPONENT_FIELD_LEDGER,
    button: {
      label: COMPONENT_FIELD_LEDGER.button.label,
    },
  };
  const alignment = verifyFourWayAlignment({
    manifest: componentFieldManifest,
    schemaPropsByType: extractSchemaComponentProps(pageSchema),
    ledger: brokenLedger,
    registry: COMPONENT_EDITOR_REGISTRY,
  });
  assert.equal(alignment.ok, false);
  assert.ok(alignment.violations.some((msg) => msg.includes('button') && msg.includes('action')));
});
