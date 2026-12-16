import { canonicalizeJson, pageSchema } from '../../../packages/page/src/index';
import sourceDescriptionSchema from '../../contracts/authored/source-description.schema.json';
import { compileSchema, isValidIsoDate, isValidIsoDateTime } from './ajv-helpers';
import { effectiveQuery } from './executable-units';
import {
  type ExecutableUnit,
  type FieldContract,
  isRecord,
  SourceMappingError,
  sha256Hex,
} from './types';

const descriptorValidator = compileSchema(
  sourceDescriptionSchema as unknown as Record<string, unknown>,
);
const queryScalarFieldSchema = (
  pageSchema as unknown as { definitions: { queryScalarField: Record<string, unknown> } }
).definitions.queryScalarField;
const fieldValidator = compileSchema(queryScalarFieldSchema);

const COPYABLE_FIELD_KEYS = [
  'queryField',
  'type',
  'role',
  'nullable',
  'label',
  'unit',
  'currency',
  'defaultFormat',
] as const;

const ASCII_ONLY_RE = /^[\x00-\x7F]*$/;
const IDENTIFIER_START_RE = /^[A-Za-z_]/;

function requireMapping(condition: boolean, code: string): asserts condition {
  if (!condition) {
    throw new SourceMappingError(code);
  }
}

export function querySha256(query: Record<string, unknown>): string {
  return sha256Hex(canonicalizeJson({ language: query.language, body: query.body }));
}

function idPart(value: string): string {
  if (!ASCII_ONLY_RE.test(value)) {
    return '';
  }
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function sourcePrefix(sourceId: string): string {
  return IDENTIFIER_START_RE.test(sourceId) ? sourceId : `source-${sourceId}`;
}

function countOccurrences(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of values) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

function maxCount(counts: ReadonlyMap<string, number>): number {
  let max = 0;
  for (const count of counts.values()) {
    if (count > max) {
      max = count;
    }
  }
  return max;
}

function disambiguateByKeys(
  initialNames: string[],
  entries: Array<Record<string, unknown>>,
): string[] {
  let names = [...initialNames];
  for (const key of ['logicalId', 'projectionId'] as const) {
    const counts = countOccurrences(names);
    names = names.map((name, i): string => {
      if ((counts.get(name) ?? 0) <= 1) {
        return name;
      }
      const part = idPart(String(entries[i][key]));
      return part ? `${name}-${part}` : name;
    });
  }
  return names;
}

function disambiguateByDigests(initialNames: string[], digests: readonly string[]): string[] {
  let names = [...initialNames];
  for (const length of [10, 20, 64] as const) {
    const counts = countOccurrences(names);
    if (maxCount(counts) <= 1) {
      break;
    }
    names = names.map((name, i): string =>
      (counts.get(name) ?? 0) > 1 ? `${name}-${digests[i].slice(0, length)}` : name,
    );
  }
  return names;
}

function allocateFieldIds(
  sourceId: string,
  description: Record<string, unknown>,
): Map<string, string> {
  const prefix = sourcePrefix(sourceId);
  const entries = description.fields as Array<Record<string, unknown>>;
  const identities = entries.map((f): string =>
    canonicalizeJson([description.providerNamespace, f.logicalId, f.projectionId]),
  );
  requireMapping(new Set(identities).size === identities.length, 'SOURCE_FIELD_IDENTITY_DUPLICATE');
  const digests = identities.map(sha256Hex);
  const bases = entries.map((f, i): string => {
    const suffix =
      idPart(String(f.queryField)) ||
      idPart(String(f.logicalId)) ||
      `identity-${digests[i].slice(0, 10)}`;
    return `${prefix}-field-${suffix}`;
  });
  const afterKeys = disambiguateByKeys(bases, entries);
  const names = disambiguateByDigests(afterKeys, digests);
  requireMapping(new Set(names).size === names.length, 'SOURCE_FIELD_IDENTITY_DUPLICATE');
  const bySemantic = new Map<string, string>();
  for (let i = 0; i < entries.length; i++) {
    bySemantic.set(String(entries[i].semanticName), names[i]);
  }
  return bySemantic;
}

function sameUniqueSet(left: readonly string[], right: readonly string[]): boolean {
  const setLeft = new Set(left);
  const setRight = new Set(right);
  if (setLeft.size !== left.length || setRight.size !== right.length) {
    return false;
  }
  if (setLeft.size !== setRight.size) {
    return false;
  }
  for (const item of setLeft) {
    if (!setRight.has(item)) {
      return false;
    }
  }
  return true;
}

function checkDescriptorHeader(
  unit: ExecutableUnit,
  description: unknown,
  dataContextVersion: string | null,
): asserts description is Record<string, unknown> & { fields: Array<Record<string, unknown>> } {
  requireMapping(Boolean(descriptorValidator(description)), 'SOURCE_DESCRIPTION_INVALID');
  const desc = description as Record<string, unknown>;
  requireMapping(desc.querySha256 === querySha256(effectiveQuery(unit)), 'SOURCE_QUERY_MISMATCH');
  requireMapping(desc.dataContextVersion === dataContextVersion, 'SOURCE_CONTEXT_MISMATCH');
  const rules = desc.rules as unknown[];
  const unresolved = desc.unresolved as unknown[];
  requireMapping(rules.length === 0 && unresolved.length === 0, 'SOURCE_RULES_UNSUPPORTED');
}

function validateDefaultFormat(fmt: string, kind: string, scale: string, numeric: boolean): void {
  if (fmt.startsWith('percent-')) {
    requireMapping(numeric && scale === 'percent', 'SOURCE_SCALE_UNSUPPORTED');
    return;
  }
  if (fmt.startsWith('compact-') || fmt === 'cny-adaptive') {
    requireMapping(
      numeric && (scale === 'none' || scale === 'currency-base'),
      'SOURCE_SCALE_UNSUPPORTED',
    );
    return;
  }
  if (fmt.startsWith('number')) {
    requireMapping(numeric, 'SOURCE_FORMAT_UNSUPPORTED');
    return;
  }
  if (fmt === 'date' || fmt === 'date-month-day') {
    requireMapping(kind === 'date' || kind === 'datetime', 'SOURCE_FORMAT_UNSUPPORTED');
  }
}

function validateScaleAndFormat(field: Record<string, unknown>): void {
  const scale = String(field.scale);
  const kind = String(field.type);
  const fmt = typeof field.defaultFormat === 'string' ? field.defaultFormat : undefined;
  const numeric = kind === 'number' || kind === 'money';
  requireMapping(
    kind !== 'money' || (field.currency === 'CNY' && scale === 'currency-base'),
    'SOURCE_SCALE_UNSUPPORTED',
  );
  requireMapping(numeric || scale === 'none' || scale === 'unknown', 'SOURCE_SCALE_UNSUPPORTED');
  if (fmt !== undefined) {
    validateDefaultFormat(fmt, kind, scale, numeric);
  }
}

function validateContractCompatibility(
  original: FieldContract,
  field: Record<string, unknown>,
): void {
  const allowedMoney =
    original.type === 'number' &&
    field.type === 'money' &&
    field.currency === 'CNY' &&
    field.scale === 'currency-base';
  const matches =
    (field.type === original.type || allowedMoney) &&
    field.role === original.role &&
    field.nullable === (original.nullable ?? false);
  requireMapping(matches, 'SOURCE_FIELD_CONTRACT_MISMATCH');
}

function buildMappedPageField(
  original: FieldContract,
  field: Record<string, unknown>,
): FieldContract {
  const pageField: Record<string, unknown> = {};
  for (const key of COPYABLE_FIELD_KEYS) {
    if (key in field && field[key] !== undefined) {
      pageField[key] = structuredClone(field[key]);
    }
  }
  if (!('label' in pageField)) {
    pageField.label = original.label ?? original.queryField;
  }
  requireMapping(Boolean(fieldValidator(pageField)), 'SOURCE_FORMAT_UNSUPPORTED');
  return pageField as FieldContract;
}

export function mapSourceDescription(
  unit: ExecutableUnit,
  description: unknown,
  dataContextVersion: string | null,
): ExecutableUnit {
  checkDescriptorHeader(unit, description, dataContextVersion);
  const originals = Object.values(unit.fields);
  const selected = originals.map((v): string => v.queryField);
  const provided = description.fields.map((v): string => String(v.semanticName));
  requireMapping(sameUniqueSet(selected, provided), 'SOURCE_SEMANTIC_MAPPING_MISMATCH');

  const descriptors = new Map<string, Record<string, unknown>>();
  for (const field of description.fields) {
    descriptors.set(String(field.semanticName), field);
  }
  const fieldIds = allocateFieldIds(unit.dataSourceId, description);
  const fields: Record<string, FieldContract> = {};
  const queryNames = new Set<string>();

  for (const original of originals) {
    const field = descriptors.get(original.queryField);
    requireMapping(field !== undefined, 'SOURCE_SEMANTIC_MAPPING_MISMATCH');
    validateContractCompatibility(original, field);
    validateScaleAndFormat(field);
    const fieldId = fieldIds.get(String(field.semanticName));
    requireMapping(fieldId !== undefined, 'SOURCE_SEMANTIC_MAPPING_MISMATCH');
    const queryField = String(field.queryField);
    requireMapping(
      !(fieldId in fields) && !queryNames.has(queryField),
      'SOURCE_FIELD_IDENTITY_DUPLICATE',
    );
    fields[fieldId] = buildMappedPageField(original, field);
    queryNames.add(queryField);
  }
  return { ...unit, fields };
}

function collectQuerySelections(
  queryBody: Record<string, unknown>,
): Array<['dimension' | 'measure', unknown]> {
  const dslList = queryBody.dsl_list as Array<Record<string, unknown>>;
  const item = dslList[0];
  const dims = (item.output_dims as unknown[]).map((v): ['dimension', unknown] => ['dimension', v]);
  const metrics = (item.output_metrics as unknown[]).map((v): ['measure', unknown] => [
    'measure',
    v,
  ]);
  return [...dims, ...metrics];
}

export function deriveSourceFields(unit: ExecutableUnit): ExecutableUnit {
  const originals = Object.values(unit.fields);
  const selections = collectQuerySelections(unit.queryBody);
  requireMapping(selections.length === originals.length, 'SOURCE_SEMANTIC_MAPPING_MISMATCH');
  const prefix = sourcePrefix(unit.dataSourceId);
  const fields: Record<string, FieldContract> = {};
  const queryNames = new Set<string>();
  const identities = new Set<string>();

  for (let i = 0; i < originals.length; i++) {
    const original = originals[i];
    const [role, selected] = selections[i];
    const identityValue = isRecord(selected) ? selected.formula : selected;
    const timeLevel =
      role === 'dimension' &&
      original.queryField === `${String(selected)}(${unit.scope.granularity})`
        ? unit.scope.granularity
        : null;
    const identity = canonicalizeJson([unit.scope.businessDomain, role, identityValue, timeLevel]);
    requireMapping(!identities.has(identity), 'SOURCE_FIELD_IDENTITY_DUPLICATE');
    identities.add(identity);
    requireMapping(!queryNames.has(original.queryField), 'SOURCE_SEMANTIC_MAPPING_MISMATCH');
    queryNames.add(original.queryField);
    const digest = sha256Hex(identity);
    const readable = idPart(original.queryField) || 'identity';
    const fieldId = `${prefix}-field-${readable}-${digest.slice(0, 16)}`;
    requireMapping(Boolean(fieldValidator(original)), 'SOURCE_FIELD_CONTRACT_MISMATCH');
    fields[fieldId] = structuredClone(original);
  }
  return { ...unit, fields };
}

function isValidRowScalar(kind: string, value: unknown): boolean {
  if (kind === 'number' || kind === 'money') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (kind === 'string') {
    return typeof value === 'string';
  }
  if (kind === 'boolean') {
    return typeof value === 'boolean';
  }
  if (kind === 'date') {
    return typeof value === 'string' && isValidIsoDate(value);
  }
  if (kind === 'datetime') {
    return typeof value === 'string' && isValidIsoDateTime(value);
  }
  return false;
}

function validateSingleRow(row: unknown, fieldList: readonly FieldContract[]): void {
  requireMapping(isRecord(row), 'SOURCE_ROWS_INVALID');
  const record = row as Record<string, unknown>;
  for (const field of fieldList) {
    const name = field.queryField;
    requireMapping(Object.hasOwn(record, name), 'SOURCE_ROW_MAPPING_MISSING');
    const value = record[name];
    if (value === null) {
      requireMapping(Boolean(field.nullable), 'SOURCE_ROW_TYPE_MISMATCH');
      continue;
    }
    requireMapping(isValidRowScalar(field.type, value), 'SOURCE_ROW_TYPE_MISMATCH');
  }
}

export function validateMappedRows(fields: Record<string, FieldContract>, rows: unknown): void {
  requireMapping(Array.isArray(rows), 'SOURCE_ROWS_INVALID');
  const fieldList = Object.values(fields);
  for (const row of rows as unknown[]) {
    validateSingleRow(row, fieldList);
  }
}
