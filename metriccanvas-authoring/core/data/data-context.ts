import type { ErrorObject } from 'ajv';
import dataContextSchemaJson from '../../../contracts/metriccanvas/data-context/schema.json';
import { compileSchema, topLevelErrors } from './ajv-helpers';
import { DataContextError, isRecord, joinPointer, optionalString } from './types';
import {
  createValidationPolicy,
  type QueryValidationPolicy,
  querySnapshotSchema,
} from './validation-policy';

const VALUE_DOMAIN_PATTERN = /取值域[:：](?<domain>[^。]+)/;

export interface DataContextIssue {
  code: string;
  path: string;
  message: string;
}

export interface SemanticMetric {
  name: string;
  fieldType: string;
  unit: string | null;
  nullable: boolean;
  sensitive: boolean;
  dimensions: string[];
}

export interface SemanticDimension {
  name: string;
  fieldType: string;
  nullable: boolean;
  sensitive: boolean;
  values: string[] | null;
  granularities: string[];
  isTime: boolean;
}

export interface MetricEntry {
  businessDomain: string;
  name: string;
  definition: string;
  aliases: string[];
  unit: string | null;
}

export interface DimensionEntry {
  businessDomain: string;
  name: string;
  definition: string;
  aliases: string[];
  values: string[] | null;
  granularities: string[];
  isTime: boolean;
}

export interface SemanticSurface {
  businessDomain: string;
  metricsByName: ReadonlyMap<string, SemanticMetric>;
  dimensionsByName: ReadonlyMap<string, SemanticDimension>;
  declaredMeasures: ReadonlyMap<string, SemanticMetric>;
  ambiguousMetrics: ReadonlyMap<string, string[]>;
  ambiguousDimensions: ReadonlyMap<string, string[]>;
  ambiguousMeasures: ReadonlyMap<string, string[]>;
  metric: (name: string) => SemanticMetric | undefined;
  dimension: (name: string) => SemanticDimension | undefined;
}

export interface DataContext {
  version: string;
  surfacesByDomain: ReadonlyMap<string, SemanticSurface>;
  metricEntries: MetricEntry[];
  dimensionEntries: DimensionEntry[];
  surface: (businessDomain: string) => SemanticSurface | undefined;
}

const rawSchema = dataContextSchemaJson as unknown as Record<string, unknown>;
const neutralValidator = compileSchema(rawSchema);
const relaxedValidator = compileSchema(
  querySnapshotSchema(rawSchema, createValidationPolicy(false)),
);
const strictValidator = compileSchema(querySnapshotSchema(rawSchema, createValidationPolicy(true)));

export function createSemanticSurface(init: {
  businessDomain: string;
  metricsByName: Map<string, SemanticMetric>;
  dimensionsByName: Map<string, SemanticDimension>;
  declaredMeasures: Map<string, SemanticMetric>;
  ambiguousMetrics: Map<string, string[]>;
  ambiguousDimensions: Map<string, string[]>;
  ambiguousMeasures: Map<string, string[]>;
}): SemanticSurface {
  return {
    ...init,
    metric: (name: string): SemanticMetric | undefined => init.metricsByName.get(name),
    dimension: (name: string): SemanticDimension | undefined => init.dimensionsByName.get(name),
  };
}

function errorPathOf(error: ErrorObject): string {
  if (error.keyword === 'required' && isRecord(error.params)) {
    const missing = error.params.missingProperty;
    if (typeof missing === 'string') {
      return joinPointer(error.instancePath, missing);
    }
  }
  return error.instancePath;
}

function compareDataContextIssues(left: DataContextIssue, right: DataContextIssue): number {
  if (left.path !== right.path) {
    return left.path < right.path ? -1 : 1;
  }
  if (left.message !== right.message) {
    return left.message < right.message ? -1 : 1;
  }
  return 0;
}

function validateSnapshotSchema(
  value: unknown,
  policy?: QueryValidationPolicy,
): DataContextIssue[] {
  let validator: typeof neutralValidator;
  if (!policy) {
    validator = neutralValidator;
  } else if (policy.strict) {
    validator = strictValidator;
  } else {
    validator = relaxedValidator;
  }
  if (validator(value)) {
    return [];
  }
  const issues = topLevelErrors(validator.errors).map((error): { code: string; path: string; message: string } => ({
    code: 'DATA_CONTEXT_SCHEMA_ERROR',
    path: errorPathOf(error),
    message: error.message ?? 'invalid data context',
  }));
  return issues.sort(compareDataContextIssues);
}

function parseValueDomain(description: string): string[] | null {
  const domain = VALUE_DOMAIN_PATTERN.exec(description)?.groups?.domain;
  if (!domain) {
    return null;
  }
  const values = domain
    .split('、')
    .map((part): string => part.trim())
    .filter((part): boolean => part.length > 0);
  return values.length > 0 ? values : null;
}

function parseGranularities(raw: unknown, isTime: boolean): string[] {
  if (!isTime) {
    return [];
  }
  return String(raw ?? '')
    .split(',')
    .map((part): string => part.trim())
    .filter((part): boolean => part.length > 0);
}

function stringList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((item: unknown): string => String(item)) : [];
}

function sameStringArray(left: string[] | null, right: string[] | null): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  return left.every((item, idx): boolean => item === right[idx]);
}

function sameMetric(left: SemanticMetric, right: SemanticMetric): boolean {
  return (
    left.name === right.name &&
    left.fieldType === right.fieldType &&
    left.unit === right.unit &&
    left.nullable === right.nullable &&
    left.sensitive === right.sensitive &&
    sameStringArray(left.dimensions, right.dimensions)
  );
}

function sameDimension(left: SemanticDimension, right: SemanticDimension): boolean {
  return (
    left.name === right.name &&
    left.fieldType === right.fieldType &&
    left.nullable === right.nullable &&
    left.sensitive === right.sensitive &&
    left.isTime === right.isTime &&
    sameStringArray(left.values, right.values) &&
    sameStringArray(left.granularities, right.granularities)
  );
}

function indexNameAndAliases<T extends { name: string }>(
  index: Map<string, T>,
  item: T,
  declaration: Record<string, unknown>,
  aliases: Map<string, Set<string>>,
  equals: (left: T, right: T) => boolean,
): void {
  const previous = index.get(item.name);
  if (previous !== undefined && !equals(previous, item)) {
    throw new DataContextError(
      'DATA_CONTEXT_NAME_AMBIGUOUS',
      'Conflicting canonical semantic names',
    );
  }
  index.set(item.name, item);
  for (const alias of stringList(declaration.aliases)) {
    let bucket = aliases.get(alias);
    if (!bucket) {
      bucket = new Set<string>();
      aliases.set(alias, bucket);
    }
    bucket.add(item.name);
  }
}

function resolveAliases<T>(
  index: Map<string, T>,
  aliases: Map<string, Set<string>>,
): Map<string, string[]> {
  const canonical = new Map(index);
  const ambiguous = new Map<string, string[]>();
  for (const [alias, names] of aliases) {
    if (canonical.has(alias)) {
      continue;
    }
    if (names.size === 1) {
      const [onlyName] = names;
      const item = canonical.get(onlyName);
      if (item === undefined) {
        throw new Error('Alias refers to an unknown canonical name');
      }
      index.set(alias, item);
    } else {
      ambiguous.set(alias, [...names].sort());
    }
  }
  return ambiguous;
}

function projectSchemaMetrics(
  rawMetrics: unknown[],
  metrics: Map<string, SemanticMetric>,
  metricAliases: Map<string, Set<string>>,
): void {
  for (const rawMetric of rawMetrics) {
    if (!isRecord(rawMetric)) {
      continue;
    }
    const metric: SemanticMetric = {
      name: String(rawMetric.name),
      fieldType: String(rawMetric.type),
      unit: optionalString(rawMetric.unit),
      nullable: Boolean(rawMetric.nullable),
      sensitive: Boolean(rawMetric.sensitive),
      dimensions: stringList(rawMetric.dimensions),
    };
    indexNameAndAliases(metrics, metric, rawMetric, metricAliases, sameMetric);
  }
}

function projectObjectField(
  declaration: Record<string, unknown>,
  dimensions: Map<string, SemanticDimension>,
  dimensionAliases: Map<string, Set<string>>,
  measures: Map<string, SemanticMetric>,
  measureAliases: Map<string, Set<string>>,
): void {
  const roleHints = new Set(stringList(declaration.roleHints));
  const isTime = roleHints.has('time');
  if (roleHints.has('measure')) {
    const measure: SemanticMetric = {
      name: String(declaration.name),
      fieldType: String(declaration.type),
      unit: optionalString(declaration.unit),
      nullable: Boolean(declaration.nullable),
      sensitive: Boolean(declaration.sensitive),
      dimensions: [],
    };
    indexNameAndAliases(measures, measure, declaration, measureAliases, sameMetric);
  }
  if (!isTime && !roleHints.has('dimension')) {
    return;
  }
  const sensitive = Boolean(declaration.sensitive);
  const dimension: SemanticDimension = {
    name: String(declaration.name),
    fieldType: String(declaration.type),
    nullable: Boolean(declaration.nullable),
    sensitive,
    values: sensitive ? null : parseValueDomain(String(declaration.description)),
    granularities: parseGranularities(declaration.granularity, isTime),
    isTime,
  };
  indexNameAndAliases(dimensions, dimension, declaration, dimensionAliases, sameDimension);
}

function projectSurface(schema: Record<string, unknown>): SemanticSurface {
  const metrics = new Map<string, SemanticMetric>();
  const dimensions = new Map<string, SemanticDimension>();
  const measures = new Map<string, SemanticMetric>();
  const metricAliases = new Map<string, Set<string>>();
  const dimensionAliases = new Map<string, Set<string>>();
  const measureAliases = new Map<string, Set<string>>();

  projectSchemaMetrics(Array.isArray(schema.metrics) ? schema.metrics : [], metrics, metricAliases);

  const objects: unknown[] = Array.isArray(schema.objects) ? schema.objects : [];
  for (const rawObject of objects) {
    const fields: unknown[] = isRecord(rawObject) && Array.isArray(rawObject.fields) ? rawObject.fields : [];
    for (const rawField of fields) {
      if (isRecord(rawField)) {
        projectObjectField(rawField, dimensions, dimensionAliases, measures, measureAliases);
      }
    }
  }

  return createSemanticSurface({
    businessDomain: String(schema.name),
    metricsByName: metrics,
    dimensionsByName: dimensions,
    declaredMeasures: measures,
    ambiguousMetrics: resolveAliases(metrics, metricAliases),
    ambiguousDimensions: resolveAliases(dimensions, dimensionAliases),
    ambiguousMeasures: resolveAliases(measures, measureAliases),
  });
}

function metricEntriesForSchema(schema: Record<string, unknown>): MetricEntry[] {
  const businessDomain = String(schema.name);
  const rawMetrics: unknown[] = Array.isArray(schema.metrics) ? schema.metrics : [];
  const entries: MetricEntry[] = [];
  for (const rawMetric of rawMetrics) {
    if (!isRecord(rawMetric)) {
      continue;
    }
    entries.push({
      businessDomain,
      name: String(rawMetric.name),
      definition: String(rawMetric.description),
      aliases: stringList(rawMetric.aliases),
      unit: optionalString(rawMetric.unit),
    });
  }
  return entries;
}

function dimensionEntryFromField(
  businessDomain: string,
  field: Record<string, unknown>,
): DimensionEntry | null {
  const roleHints = new Set(stringList(field.roleHints));
  const isTime = roleHints.has('time');
  if (!isTime && !roleHints.has('dimension')) {
    return null;
  }
  const sensitive = Boolean(field.sensitive);
  return {
    businessDomain,
    name: String(field.name),
    definition: String(field.description),
    aliases: stringList(field.aliases),
    values: sensitive || isTime ? null : parseValueDomain(String(field.description)),
    granularities: parseGranularities(field.granularity, isTime),
    isTime,
  };
}

function dimensionEntriesForSchema(schema: Record<string, unknown>): DimensionEntry[] {
  const businessDomain = String(schema.name);
  const entries: DimensionEntry[] = [];
  const objects: unknown[] = Array.isArray(schema.objects) ? schema.objects : [];
  for (const rawObject of objects) {
    const fields: unknown[] = isRecord(rawObject) && Array.isArray(rawObject.fields) ? rawObject.fields : [];
    for (const rawField of fields) {
      if (!isRecord(rawField)) {
        continue;
      }
      const entry = dimensionEntryFromField(businessDomain, rawField);
      if (entry) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

export function parseDataContext(
  value: unknown,
  policy?: QueryValidationPolicy,
): { context: DataContext | null; issues: DataContextIssue[] } {
  const issues = validateSnapshotSchema(value, policy);
  if (issues.length > 0 || !isRecord(value)) {
    return { context: null, issues };
  }
  const surfaces = new Map<string, SemanticSurface>();
  const metricEntries: MetricEntry[] = [];
  const dimensionEntries: DimensionEntry[] = [];
  const environments: unknown[] = Array.isArray(value.executionEnvironments)
    ? value.executionEnvironments
    : [];

  for (const rawEnv of environments) {
    const schemas: unknown[] = isRecord(rawEnv) && Array.isArray(rawEnv.schemas) ? rawEnv.schemas : [];
    for (const schemaEntry of schemas) {
      if (!isRecord(schemaEntry)) {
        continue;
      }
      const surface = projectSurface(schemaEntry);
      if (surfaces.has(surface.businessDomain)) {
        return {
          context: null,
          issues: [
            {
              code: 'DATA_CONTEXT_DOMAIN_AMBIGUOUS',
              path: '/executionEnvironments',
              message: 'Duplicate business domain',
            },
          ],
        };
      }
      surfaces.set(surface.businessDomain, surface);
      metricEntries.push(...metricEntriesForSchema(schemaEntry));
      dimensionEntries.push(...dimensionEntriesForSchema(schemaEntry));
    }
  }

  return {
    context: {
      version: String(value.version),
      surfacesByDomain: surfaces,
      metricEntries,
      dimensionEntries,
      surface: (businessDomain: string): SemanticSurface | undefined => surfaces.get(businessDomain),
    },
    issues: [],
  };
}
