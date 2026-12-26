import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pageSchema } from '../../packages/page/src/index.ts';
import { componentFieldManifest } from '../../packages/page/src/internal-design.ts';
import { COMPONENT_EDITOR_REGISTRY } from '../../apps/platform/src/lib/workbench/editing/component-editor-registry.ts';
import {
  COMPONENT_FIELD_LEDGER,
  summarizeLedgerCoverage,
} from '../../apps/platform/src/lib/workbench/editing/field-ledger.ts';
import { componentSchemaProps } from '../../apps/platform/src/lib/workbench/editing/schema-editor.ts';

export const INSPECTOR_COVERAGE_RATCHET_PATH = 'tools/scripts/inspector-coverage-ratchet.json';
export const RATCHET_FORMAT = 'metriccanvas-inspector-coverage-ratchet/1';

export const EDIT_LEVEL_RANK = Object.freeze({
  summary: 1,
  partial: 2,
  full: 3,
});

const VALID_HIDDEN_REASONS = new Set(['compat-legacy', 'protocol-internal', 'parent-managed']);

export function editLevelRank(level) {
  return Object.hasOwn(EDIT_LEVEL_RANK, level) ? EDIT_LEVEL_RANK[level] : 0;
}

function sortedKeys(record) {
  return Object.keys(record ?? {}).sort((a, b) => a.localeCompare(b));
}

function diffKeySets(expectedKeys, actualKeys) {
  const expectedSet = new Set(expectedKeys);
  const actualSet = new Set(actualKeys);
  return {
    missing: expectedKeys.filter((key) => !actualSet.has(key)),
    extra: actualKeys.filter((key) => !expectedSet.has(key)),
  };
}

function pushTypeSetViolation(violations, sourceName, baselineTypes, sourceTypes) {
  const { missing, extra } = diffKeySets(baselineTypes, sourceTypes);
  if (missing.length > 0) {
    violations.push(`${sourceName} 缺少组件类型：${missing.join('、')}`);
  }
  if (extra.length > 0) {
    violations.push(`${sourceName} 存在未对齐组件类型：${extra.join('、')}`);
  }
}

function pushFieldSetViolation(violations, type, sourceName, expectedFields, actualFields) {
  const { missing, extra } = diffKeySets(expectedFields, actualFields);
  if (missing.length > 0) {
    violations.push(`组件 ${type} 在 ${sourceName} 缺少字段：${missing.join('、')}`);
  }
  if (extra.length > 0) {
    violations.push(`组件 ${type} 在 ${sourceName} 存在多余字段：${extra.join('、')}`);
  }
}

function checkBindingIntegrity(type, key, binding, manifestEntry, violations) {
  if (binding.kind === 'compiled' && !manifestEntry?.semanticKind) {
    violations.push(`组件 ${type}.${key} 声明为 compiled，但语义清单缺少 semanticKind`);
    return;
  }
  if (binding.kind === 'collection' && !binding.editorId) {
    violations.push(`组件 ${type}.${key} 声明为 collection，但缺少 editorId`);
    return;
  }
  if (binding.kind === 'custom' && (!binding.editorId || !binding.mutationId)) {
    violations.push(`组件 ${type}.${key} 声明为 custom，但缺少 editorId 或 mutationId`);
    return;
  }
  if (binding.kind === 'hidden' && !VALID_HIDDEN_REASONS.has(binding.reason)) {
    violations.push(`组件 ${type}.${key} 声明为 hidden，但原因非法：${String(binding.reason)}`);
  }
}

export function extractSchemaComponentProps(schema = pageSchema) {
  const defs = schema?.definitions ?? {};
  const types = Object.keys(defs)
    .filter((key) => key.endsWith('Component'))
    .map((key) => key.slice(0, -'Component'.length))
    .sort((a, b) => a.localeCompare(b));
  const propsByType = {};
  for (const type of types) {
    propsByType[type] = sortedKeys(componentSchemaProps(type, schema));
  }
  return propsByType;
}

export function verifyFourWayAlignment({ manifest, schemaPropsByType, ledger, registry }) {
  const violations = [];
  const schemaTypes = sortedKeys(schemaPropsByType);
  if (schemaTypes.length < 20) {
    violations.push(`pageSchema 组件数不足 20（当前 ${schemaTypes.length}）`);
  }
  pushTypeSetViolation(violations, 'componentFieldManifest', schemaTypes, sortedKeys(manifest));
  pushTypeSetViolation(violations, 'COMPONENT_FIELD_LEDGER', schemaTypes, sortedKeys(ledger));
  pushTypeSetViolation(violations, 'COMPONENT_EDITOR_REGISTRY', schemaTypes, sortedKeys(registry));

  for (const type of schemaTypes) {
    const schemaFields = [...(schemaPropsByType[type] ?? [])].sort((a, b) => a.localeCompare(b));
    const manifestFields = sortedKeys(manifest?.[type]);
    const ledgerFields = sortedKeys(ledger?.[type]);
    pushFieldSetViolation(violations, type, 'componentFieldManifest', schemaFields, manifestFields);
    pushFieldSetViolation(violations, type, 'COMPONENT_FIELD_LEDGER', schemaFields, ledgerFields);
    for (const key of ledgerFields) {
      checkBindingIntegrity(type, key, ledger[type][key], manifest?.[type]?.[key], violations);
    }
  }
  return { ok: violations.length === 0, violations };
}

export function buildCurrentCoverage({ ledgerSummary, registry, baselineComponents = {} }) {
  const components = {};
  for (const type of sortedKeys(ledgerSummary)) {
    const summary = ledgerSummary[type];
    const spec = registry[type];
    const baseline = baselineComponents[type];
    components[type] = {
      totalFields: summary.total,
      editableFields: summary.editable,
      compiled: summary.compiled,
      collection: summary.collection,
      custom: summary.custom,
      protected: summary.protected,
      hidden: summary.hidden,
      editLevel: spec?.editLevel ?? 'summary',
      browserVerified: baseline?.browserVerified === true,
    };
  }
  return components;
}

export function summarizeCoverageTotals(components) {
  const totals = {
    components: 0,
    totalFields: 0,
    editableFields: 0,
    compiled: 0,
    collection: 0,
    custom: 0,
    protected: 0,
    hidden: 0,
    browserVerified: 0,
  };
  for (const entry of Object.values(components)) {
    totals.components += 1;
    totals.totalFields += entry.totalFields;
    totals.editableFields += entry.editableFields;
    totals.compiled += entry.compiled;
    totals.collection += entry.collection;
    totals.custom += entry.custom;
    totals.protected += entry.protected;
    totals.hidden += entry.hidden;
    if (entry.browserVerified) {
      totals.browserVerified += 1;
    }
  }
  return totals;
}

function checkComponentMetrics(type, actual, violations) {
  const expectedEditable = actual.compiled + actual.collection + actual.custom;
  if (actual.editableFields !== expectedEditable) {
    violations.push(
      `组件 ${type} 的 editableFields(${actual.editableFields}) 与 compiled+collection+custom(${expectedEditable}) 不一致`,
    );
  }
  const expectedTotal = actual.editableFields + actual.protected + actual.hidden;
  if (actual.totalFields !== expectedTotal) {
    violations.push(
      `组件 ${type} 的 totalFields(${actual.totalFields}) 与五态总和(${expectedTotal}) 不一致`,
    );
  }
  if (editLevelRank(actual.editLevel) === 0) {
    violations.push(`组件 ${type} 的 editLevel 非法：${String(actual.editLevel)}`);
  }
}

function compareAgainstBaseline(type, actual, base, violations, tightenings) {
  if (!base) {
    tightenings.push(
      `新增组件 ${type}（editableFields=${actual.editableFields}，editLevel=${actual.editLevel}）`,
    );
    return;
  }
  if (actual.editableFields < base.editableFields) {
    violations.push(
      `组件 ${type} 可编辑字段数回退：基线 ${base.editableFields} -> 当前 ${actual.editableFields}`,
    );
  }
  if (actual.editableFields > base.editableFields) {
    tightenings.push(
      `组件 ${type} 可编辑字段数提升：${base.editableFields} -> ${actual.editableFields}`,
    );
  }

  const actualRank = editLevelRank(actual.editLevel);
  const baseRank = editLevelRank(base.editLevel);
  if (actualRank < baseRank) {
    violations.push(
      `组件 ${type} 编辑等级回退：基线 ${base.editLevel} -> 当前 ${actual.editLevel}`,
    );
  }
  if (actualRank > baseRank) {
    tightenings.push(`组件 ${type} 编辑等级提升：${base.editLevel} -> ${actual.editLevel}`);
  }

  if (base.browserVerified === true && actual.browserVerified !== true) {
    violations.push(`组件 ${type} 浏览器覆盖状态回退：基线 true -> 当前 false`);
  }
  if (base.browserVerified !== true && actual.browserVerified === true) {
    tightenings.push(`组件 ${type} 浏览器覆盖状态提升：false -> true`);
  }
}

export function evaluateInspectorCoverageRatchet(actualComponents, baselineRatchet) {
  const actual = actualComponents ?? {};
  const baseline = baselineRatchet?.components ?? {};
  const violations = [];
  const tightenings = [];
  const actualTypes = sortedKeys(actual);
  const baselineTypes = sortedKeys(baseline);

  if (actualTypes.length === 0) {
    violations.push('当前侧边检查器覆盖统计为空');
  }
  if (baselineTypes.length === 0) {
    violations.push('覆盖率棘轮台账为空或缺少 components 字段');
  }
  for (const type of baselineTypes) {
    if (!Object.hasOwn(actual, type)) {
      violations.push(`台账组件 ${type} 在当前实现中缺失`);
    }
  }
  for (const type of actualTypes) {
    checkComponentMetrics(type, actual[type], violations);
    compareAgainstBaseline(type, actual[type], baseline[type], violations, tightenings);
  }
  return { ok: violations.length === 0, violations, tightenings };
}

export function planRatchetUpdate(actualComponents, baselineRatchet, alignment) {
  if (!alignment.ok) {
    return { ok: false, violations: alignment.violations };
  }
  const evaluation = evaluateInspectorCoverageRatchet(actualComponents, baselineRatchet);
  if (!evaluation.ok) {
    return { ok: false, violations: evaluation.violations };
  }
  const orderedComponents = {};
  for (const type of sortedKeys(actualComponents)) {
    orderedComponents[type] = actualComponents[type];
  }
  return {
    ok: true,
    tightenings: evaluation.tightenings,
    payload: {
      format: RATCHET_FORMAT,
      adr: 'ADR-0134',
      totals: summarizeCoverageTotals(orderedComponents),
      components: orderedComponents,
    },
  };
}

function readRatchetFile(ratchetPath) {
  if (!existsSync(ratchetPath)) {
    return null;
  }
  return JSON.parse(readFileSync(ratchetPath, 'utf8'));
}

function reportViolations(violations) {
  for (const item of violations) {
    process.stderr.write(`  - ${item}\n`);
  }
  process.exitCode = 1;
}

function parseCliArgs(argv) {
  let update = false;
  for (const arg of argv) {
    if (arg === '--update') {
      update = true;
    } else {
      throw new Error(`未知参数：${arg}（仅支持 --update）`);
    }
  }
  return { update };
}

function runCheck({ update, cwd }) {
  const ratchetPath = resolve(cwd, INSPECTOR_COVERAGE_RATCHET_PATH);
  const baseline = readRatchetFile(ratchetPath);
  if (!baseline) {
    process.stderr.write(`缺少覆盖率台账文件：${INSPECTOR_COVERAGE_RATCHET_PATH}\n`);
    process.exitCode = 1;
    return;
  }

  const schemaPropsByType = extractSchemaComponentProps(pageSchema);
  const alignment = verifyFourWayAlignment({
    manifest: componentFieldManifest,
    schemaPropsByType,
    ledger: COMPONENT_FIELD_LEDGER,
    registry: COMPONENT_EDITOR_REGISTRY,
  });
  const actualComponents = buildCurrentCoverage({
    ledgerSummary: summarizeLedgerCoverage(),
    registry: COMPONENT_EDITOR_REGISTRY,
    baselineComponents: baseline.components ?? {},
  });

  if (update) {
    const plan = planRatchetUpdate(actualComponents, baseline, alignment);
    if (!plan.ok) {
      process.stderr.write('拒绝刷新台账：存在四方对齐异常或组件覆盖回退。\n');
      reportViolations(plan.violations);
      return;
    }
    writeFileSync(ratchetPath, `${JSON.stringify(plan.payload, null, 2)}\n`);
    process.stdout.write(
      `已刷新 ${INSPECTOR_COVERAGE_RATCHET_PATH}（${plan.payload.totals.components} 类组件，可编辑 ${plan.payload.totals.editableFields}/${plan.payload.totals.totalFields} 字段）。\n`,
    );
    return;
  }

  const evaluation = evaluateInspectorCoverageRatchet(actualComponents, baseline);
  const allViolations = [...alignment.violations, ...evaluation.violations];
  const totals = summarizeCoverageTotals(actualComponents);
  process.stdout.write(
    `侧边检查器覆盖率棘轮：已核验 ${totals.components} 类组件 / ${totals.totalFields} 个字段（可编辑 ${totals.editableFields}，只读保留 ${totals.protected}，隐藏 ${totals.hidden}，浏览器已验 ${totals.browserVerified}/${totals.components}），违规 ${allViolations.length} 项。\n`,
  );
  if (allViolations.length > 0) {
    reportViolations(allViolations);
    return;
  }
  for (const item of evaluation.tightenings) {
    process.stdout.write(
      `  [可收紧] ${item}（可运行 tsx ${INSPECTOR_COVERAGE_RATCHET_PATH.replace('inspector-coverage-ratchet.json', 'check-inspector-coverage.mjs')} --update 锁定）\n`,
    );
  }
}

export function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  try {
    const options = parseCliArgs(argv);
    runCheck({ ...options, cwd });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
