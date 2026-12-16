import { componentCatalog } from '../../../packages/page/src/index';
import pageBuildSpecSchema from '../../contracts/authored/page-build-spec.schema.json';
import analysisIntentsJson from '../../contracts/exported/analysis-intents.json';
import { comparePointers, compileSchema, topLevelErrors } from './ajv-helpers';
import { timeIssue } from './time-range';
import { isRecord } from './types';

export interface PageBuildSpecIssue {
  code: string;
  path: string;
  message: string;
  candidates: string[];
}

const specValidator = compileSchema(pageBuildSpecSchema as unknown as Record<string, unknown>);
const SORTED_INTENTS = [...analysisIntentsJson.intents].sort();
const INTENT_SET = new Set<string>(SORTED_INTENTS);
const SORTED_COMPONENT_TYPES = [...new Set(componentCatalog.map((entry): typeof entry.type => entry.type))].sort();
const COMPONENT_TYPE_SET = new Set<string>(SORTED_COMPONENT_TYPES);

function hasFullTimeObject(time: unknown): time is Record<string, unknown> {
  return isRecord(time) && 'granularity' in time && 'start' in time && 'end' in time;
}

function collectTimeErrors(value: unknown): PageBuildSpecIssue[] {
  if (!isRecord(value) || !Array.isArray(value.units)) {
    return [];
  }
  const issues: PageBuildSpecIssue[] = [];
  for (let index = 0; index < value.units.length; index++) {
    const unit: unknown = value.units[index];
    const time = isRecord(unit) ? unit.time : null;
    if (!hasFullTimeObject(time)) {
      continue;
    }
    const found = timeIssue(time, `/units/${index}/time`);
    if (found) {
      issues.push({
        code: found.code,
        path: found.path,
        message: found.code,
        candidates: [],
      });
    }
  }
  return issues;
}

function collectSchemaErrors(value: unknown): PageBuildSpecIssue[] {
  if (specValidator(value)) {
    return [];
  }
  const errors = [...topLevelErrors(specValidator.errors)].sort((a, b): number =>
    comparePointers(a.instancePath, b.instancePath),
  );
  return errors.map((error): { code: string; path: string; message: string; candidates: never[] } => ({
    code: 'PAGE_BUILD_SPEC_SCHEMA_ERROR',
    path: error.instancePath,
    message: error.message ?? 'invalid page build spec',
    candidates: [],
  }));
}

function validateUnitClosedSets(
  unit: Record<string, unknown>,
  index: number,
  seenIds: Set<string>,
  issues: PageBuildSpecIssue[],
): void {
  const dataSourceId = unit.dataSourceId;
  if (typeof dataSourceId === 'string') {
    if (seenIds.has(dataSourceId)) {
      issues.push({
        code: 'PAGE_BUILD_SPEC_DUPLICATE_UNIT_ID',
        path: `/units/${index}/dataSourceId`,
        message: `duplicate data request unit id: ${dataSourceId}`,
        candidates: [],
      });
    }
    seenIds.add(dataSourceId);
  }
  const intent = String(unit.intent);
  if (!INTENT_SET.has(intent)) {
    issues.push({
      code: 'PAGE_BUILD_SPEC_CLOSED_SET_ERROR',
      path: `/units/${index}/intent`,
      message: `unknown analysis intent: ${intent}`,
      candidates: [...SORTED_INTENTS],
    });
  }
  const pinned = unit.pinnedComponent;
  if (typeof pinned === 'string' && !COMPONENT_TYPE_SET.has(pinned)) {
    issues.push({
      code: 'PAGE_BUILD_SPEC_CLOSED_SET_ERROR',
      path: `/units/${index}/pinnedComponent`,
      message: `unknown component type: ${pinned}`,
      candidates: [...SORTED_COMPONENT_TYPES],
    });
  }
}

export function validatePageBuildSpec(value: unknown): PageBuildSpecIssue[] {
  const timeErrors = collectTimeErrors(value);
  if (timeErrors.length > 0) {
    return timeErrors;
  }
  const schemaIssues = collectSchemaErrors(value);
  if (schemaIssues.length > 0 || !isRecord(value) || !Array.isArray(value.units)) {
    return schemaIssues;
  }
  const issues: PageBuildSpecIssue[] = [];
  const seenIds = new Set<string>();
  for (let index = 0; index < value.units.length; index++) {
    const unit: unknown = value.units[index];
    if (isRecord(unit)) {
      validateUnitClosedSets(unit, index, seenIds, issues);
    }
  }
  return issues;
}
