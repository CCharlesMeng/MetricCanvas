import { Ajv, type AnySchemaObject, type ErrorObject, type ValidateFunction } from 'ajv';
import { pageSchema } from '../schema';
import { jsonRecord } from './helpers';

type FieldBindingKind = 'fieldBinding' | 'staticFieldBinding';

const rootSchema = pageSchema as unknown as AnySchemaObject;
const definitions = rootSchema.definitions as Record<string, AnySchemaObject>;

const TOP_COMPONENT_PATH_RE = /^\/(?:sections|detailViews)\/\d+\/components\/\d+(?=\/|$)/;
const TAB_ITEM_PATH_RE =
  /^\/(?:sections|detailViews)\/\d+\/components\/\d+\/props\/tabs\/\d+(?=\/|$)/;
const TAB_CHILD_PATH_RE =
  /^\/(?:sections|detailViews)\/\d+\/components\/\d+\/props\/tabs\/\d+\/(?:components\/\d+|component)(?=\/|$)/;
const COMPOSITE_CHILD_PATH_RE =
  /^\/(?:sections|detailViews)\/\d+\/components\/\d+(?:\/props\/tabs\/\d+\/(?:components\/\d+|component))?\/props\/components\/\d+(?=\/|$)/;
const FILTER_PATH_RE = /^\/filters\/\d+(?=\/|$)/;
const PARAMS_ROOT_RE = /^\/params(?=\/|$)/;
const LEGACY_PARAM_ITEM_RE = /^\/params\/\d+(?=\/|$)/;
const BY_FILTER_CASE_RE = /^(\/byFilter\/cases\/[^/]+)(?=\/|$)/;

const COMPONENT_PROPS_PATTERNS = [
  /^(\/(?:sections|detailViews)\/\d+\/components\/\d+(?:\/props\/tabs\/\d+\/(?:components\/\d+|component))?\/props\/components\/\d+)(\/props\/.+)$/,
  /^(\/(?:sections|detailViews)\/\d+\/components\/\d+\/props\/tabs\/\d+\/(?:components\/\d+|component))(\/props\/.+)$/,
  /^(\/(?:sections|detailViews)\/\d+\/components\/\d+)(\/props\/.+)$/,
];

let ajv: Ajv | undefined;
const validators = new WeakMap<AnySchemaObject, ValidateFunction>();

function resolve(schema: AnySchemaObject): AnySchemaObject {
  return typeof schema.$ref === 'string'
    ? definitions[schema.$ref.slice('#/definitions/'.length)]
    : schema;
}

function discriminatorMap(branches: readonly AnySchemaObject[]): Map<string, AnySchemaObject> {
  const result = new Map<string, AnySchemaObject>();
  for (const branch of branches) {
    const schema = resolve(branch);
    const typeProp = jsonRecord(schema.properties)?.type as
      | { const?: unknown; enum?: unknown[] }
      | undefined;
    if (typeof typeProp?.const === 'string') {
      result.set(typeProp.const, schema);
      continue;
    }
    if (Array.isArray(typeProp?.enum)) {
      for (const value of typeProp.enum) {
        if (typeof value === 'string') result.set(value, schema);
      }
    }
  }
  return result;
}

const topComponentSchemas = discriminatorMap(
  definitions.section.properties.components.items.oneOf as AnySchemaObject[],
);
const tabContentSchemas = discriminatorMap(definitions.tabContent.oneOf as AnySchemaObject[]);
const compositeCardChildSchemas = discriminatorMap(
  definitions.compositeCardChild.oneOf as AnySchemaObject[],
);
const filterSchemas = discriminatorMap(
  rootSchema.properties.filters.items.oneOf as AnySchemaObject[],
);
const pageParamSchemas = discriminatorMap(definitions.pageParam.anyOf as AnySchemaObject[]);

const legacyParamsSchema = (rootSchema.properties.params.anyOf as AnySchemaObject[])[0];
const groupedParamsSchema = definitions.groupedPageParams;
const tabItemSingleSchema = (definitions.tabItem.anyOf as AnySchemaObject[])[0];
const tabItemMultiSchema = (definitions.tabItem.anyOf as AnySchemaObject[])[1];
const staticFieldBindingStringSchema = (
  definitions.staticFieldBinding.anyOf as AnySchemaObject[]
)[0];
const staticFieldBindingObjectSchema = (
  definitions.staticFieldBinding.anyOf as AnySchemaObject[]
)[1];
const fieldFormatStringSchema = (
  staticFieldBindingObjectSchema.properties.format.anyOf as AnySchemaObject[]
)[0];
const fieldFormatTimeSchema = (
  staticFieldBindingObjectSchema.properties.format.anyOf as AnySchemaObject[]
)[1];
const fieldFormatDictionarySchema = (
  staticFieldBindingObjectSchema.properties.format.anyOf as AnySchemaObject[]
)[2];
const fieldBindingByFilterSchema = (definitions.fieldBinding.anyOf as AnySchemaObject[])[1];

function compileSchema(schema: AnySchemaObject): ValidateFunction {
  let validate = validators.get(schema);
  if (!validate) {
    ajv ??= new Ajv({ allErrors: true, strict: false });
    validate = ajv.compile({ ...schema, definitions });
    validators.set(schema, validate);
  }
  return validate;
}

function unescapeSegment(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

function pointerValue(root: unknown, path: string): unknown {
  if (!path || path === '/') return root;
  let current: unknown = root;
  for (const rawPart of path.split('/').slice(1)) {
    const part = unescapeSegment(rawPart);
    if (Array.isArray(current)) {
      const index = Number(part);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else {
      current = jsonRecord(current)?.[part];
    }
    if (current === undefined) return undefined;
  }
  return current;
}

function scopeErrors(
  errors: ErrorObject[] | null | undefined,
  value: unknown,
  basePath: string,
): ErrorObject[] {
  return (errors ?? []).map((error) => {
    const actual = pointerValue(value, error.instancePath);
    return {
      ...error,
      instancePath: `${basePath}${error.instancePath}`,
      params: Array.isArray(actual)
        ? { ...error.params, actualCount: actual.length }
        : error.params,
    };
  });
}

function validateBranch(
  schema: AnySchemaObject,
  value: unknown,
  path: string,
): ErrorObject[] | undefined {
  const validate = compileSchema(schema);
  if (validate(value)) return undefined;
  const scoped = scopeErrors(validate.errors, value, path);
  return scoped.length > 0 ? scoped : undefined;
}

function discriminatorError(
  path: string,
  schemaPath: string,
  allowedValues: readonly string[],
): ErrorObject[] {
  return [
    {
      keyword: 'enum',
      instancePath: `${path}/type`,
      schemaPath,
      params: { allowedValues: [...allowedValues], discriminator: true },
    },
  ];
}

function matchPath(error: ErrorObject, pattern: RegExp): string {
  return error.instancePath.match(pattern)?.[0] ?? '';
}

function replaceByPathPrefix(
  errors: ErrorObject[],
  replacements: Map<string, ErrorObject[]>,
  extractPath: (error: ErrorObject) => string,
): ErrorObject[] {
  if (replacements.size === 0) return errors;
  const result: ErrorObject[] = [];
  const emitted = new Set<string>();
  for (const error of errors) {
    const path = extractPath(error);
    const selected = replacements.get(path);
    if (!selected) {
      result.push(error);
      continue;
    }
    if (emitted.has(path)) continue;
    result.push(...selected);
    emitted.add(path);
  }
  return result;
}

function narrowDiscriminated(
  document: unknown,
  errors: ErrorObject[],
  pattern: RegExp,
  schemas: Map<string, AnySchemaObject>,
  schemaPath: string,
  allowPath?: (document: unknown, path: string) => boolean,
): ErrorObject[] {
  const affected = new Set(errors.map((error) => matchPath(error, pattern)).filter(Boolean));
  if (affected.size === 0) return errors;
  const replacements = new Map<string, ErrorObject[]>();
  for (const path of affected) {
    if (allowPath && !allowPath(document, path)) continue;
    const value = pointerValue(document, path);
    const type = jsonRecord(value)?.type;
    if (typeof type !== 'string') continue;
    const branch = schemas.get(type);
    const selected = branch
      ? validateBranch(branch, value, path)
      : discriminatorError(path, schemaPath, [...schemas.keys()]);
    if (selected) replacements.set(path, selected);
  }
  return replaceByPathPrefix(errors, replacements, (error) => matchPath(error, pattern));
}

function parentComponentType(document: unknown, path: string, suffixPattern: RegExp): unknown {
  const parentPath = path.replace(suffixPattern, '');
  return jsonRecord(pointerValue(document, parentPath))?.type;
}

function isTabContainerChild(document: unknown, path: string): boolean {
  return (
    parentComponentType(
      document,
      path,
      /\/props\/tabs\/\d+(?:\/(?:components\/\d+|component))?$/,
    ) === 'tabContainer'
  );
}

function isCompositeCardChild(document: unknown, path: string): boolean {
  return parentComponentType(document, path, /\/props\/components\/\d+$/) === 'compositeCard';
}

function narrowTabItems(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const affected = new Set(
    errors.map((error) => matchPath(error, TAB_ITEM_PATH_RE)).filter(Boolean),
  );
  if (affected.size === 0) return errors;
  const replacements = new Map<string, ErrorObject[]>();
  for (const path of affected) {
    if (!isTabContainerChild(document, path)) continue;
    const tab = jsonRecord(pointerValue(document, path));
    if (!tab) continue;
    const hasSingle = 'component' in tab;
    const hasMulti = 'components' in tab;
    if (hasSingle === hasMulti) continue;
    const schema = hasMulti ? tabItemMultiSchema : tabItemSingleSchema;
    const selected = validateBranch(schema, tab, path);
    if (selected) replacements.set(path, selected);
  }
  return replaceByPathPrefix(errors, replacements, (error) => matchPath(error, TAB_ITEM_PATH_RE));
}

function narrowParams(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const hasParamError = errors.some((error) => PARAMS_ROOT_RE.test(error.instancePath));
  if (!hasParamError) return errors;
  const params = jsonRecord(document)?.params;
  if (Array.isArray(params)) {
    const selected = validateBranch(legacyParamsSchema, params, '/params');
    const narrowed = selected
      ? replaceByPathPrefix(errors, new Map([['/params', selected]]), (error) =>
          matchPath(error, PARAMS_ROOT_RE),
        )
      : errors;
    return narrowDiscriminated(
      document,
      narrowed,
      LEGACY_PARAM_ITEM_RE,
      pageParamSchemas,
      '#/definitions/pageParam',
    );
  }
  if (jsonRecord(params)) {
    const selected = validateBranch(groupedParamsSchema, params, '/params');
    if (selected) {
      return replaceByPathPrefix(errors, new Map([['/params', selected]]), (error) =>
        matchPath(error, PARAMS_ROOT_RE),
      );
    }
  }
  return errors;
}

function directBindingKind(schema: AnySchemaObject): FieldBindingKind | undefined {
  if (schema.$ref === '#/definitions/fieldBinding') return 'fieldBinding';
  if (schema.$ref === '#/definitions/staticFieldBinding') return 'staticFieldBinding';
  if (Array.isArray(schema.allOf)) {
    for (const member of schema.allOf as AnySchemaObject[]) {
      const kind = directBindingKind(member);
      if (kind) return kind;
    }
  }
  return undefined;
}

function expandBranches(schemas: AnySchemaObject[]): AnySchemaObject[] {
  const result: AnySchemaObject[] = [];
  const visited = new Set<AnySchemaObject>();
  const stack = [...schemas];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    const resolved = resolve(current);
    const group = resolved.anyOf ?? resolved.oneOf ?? resolved.allOf;
    if (Array.isArray(group)) {
      for (const item of group as AnySchemaObject[]) stack.push(item);
      continue;
    }
    result.push(resolved);
  }
  return result;
}

function stepSchemas(schemas: AnySchemaObject[], segment: string): AnySchemaObject[] {
  const next: AnySchemaObject[] = [];
  const isIndex = /^\d+$/.test(segment);
  for (const schema of expandBranches(schemas)) {
    const props = jsonRecord(schema.properties);
    if (props && segment in props) {
      next.push(props[segment] as AnySchemaObject);
      continue;
    }
    if (isIndex && jsonRecord(schema.items)) {
      next.push(schema.items as AnySchemaObject);
      continue;
    }
    if (jsonRecord(schema.additionalProperties)) {
      next.push(schema.additionalProperties as AnySchemaObject);
    }
  }
  return next;
}

function findComponentPropsSlice(
  document: unknown,
  instancePath: string,
): { componentPath: string; componentSchema: AnySchemaObject; relativePath: string } | undefined {
  for (const pattern of COMPONENT_PROPS_PATTERNS) {
    const match = instancePath.match(pattern);
    if (!match) continue;
    const componentPath = match[1];
    const type = jsonRecord(pointerValue(document, componentPath))?.type;
    if (typeof type !== 'string') continue;
    const componentSchema = topComponentSchemas.get(type);
    if (componentSchema) {
      return { componentPath, componentSchema, relativePath: match[2] };
    }
  }
  return undefined;
}

function findFieldBindingTarget(
  document: unknown,
  instancePath: string,
): { path: string; kind: FieldBindingKind } | undefined {
  const slice = findComponentPropsSlice(document, instancePath);
  if (!slice) return undefined;
  let candidates: AnySchemaObject[] = [slice.componentSchema];
  let currentPath = slice.componentPath;
  for (const rawSegment of slice.relativePath.split('/').slice(1)) {
    candidates = stepSchemas(candidates, unescapeSegment(rawSegment));
    if (candidates.length === 0) return undefined;
    currentPath = `${currentPath}/${rawSegment}`;
    for (const candidate of candidates) {
      const kind = directBindingKind(candidate);
      if (kind) return { path: currentPath, kind };
    }
  }
  return undefined;
}

function narrowStaticFieldFormat(
  record: Record<string, unknown>,
  basePath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const formatPath = `${basePath}/format`;
  const hasFormatError = errors.some(
    (error) => error.instancePath === formatPath || error.instancePath.startsWith(`${formatPath}/`),
  );
  if (!hasFormatError) return errors;
  const format = record.format;
  const formatObj = jsonRecord(format);
  const schema =
    typeof format === 'string'
      ? fieldFormatStringSchema
      : formatObj?.type === 'time'
        ? fieldFormatTimeSchema
        : formatObj?.type === 'dictionary'
          ? fieldFormatDictionarySchema
          : undefined;
  if (!schema) return errors;
  const selected = validateBranch(schema, format, formatPath);
  if (!selected) return errors;
  return replaceByPathPrefix(errors, new Map([[formatPath, selected]]), (error) =>
    error.instancePath === formatPath || error.instancePath.startsWith(`${formatPath}/`)
      ? formatPath
      : '',
  );
}

function narrowStaticFieldBindingValue(value: unknown, path: string): ErrorObject[] | undefined {
  if (typeof value === 'string') {
    return validateBranch(staticFieldBindingStringSchema, value, path);
  }
  const record = jsonRecord(value);
  if (record) {
    const selected = validateBranch(staticFieldBindingObjectSchema, record, path);
    return selected ? narrowStaticFieldFormat(record, path, selected) : undefined;
  }
  return [
    {
      keyword: 'type',
      instancePath: path,
      schemaPath: '#/definitions/staticFieldBinding',
      params: { type: 'string | object' },
      message: 'must be string or object',
    },
  ];
}

function narrowByFilterCases(
  byFilterValue: Record<string, unknown>,
  basePath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const replacements = new Map<string, ErrorObject[]>();
  const relCasePath = (error: ErrorObject): string => {
    const rel = error.instancePath.startsWith(basePath)
      ? error.instancePath.slice(basePath.length)
      : '';
    return rel.match(BY_FILTER_CASE_RE)?.[1] ?? '';
  };
  const affected = new Set(errors.map(relCasePath).filter(Boolean));
  for (const relPath of affected) {
    const caseValue = pointerValue(byFilterValue, relPath);
    if (caseValue === undefined) continue;
    const selected = narrowStaticFieldBindingValue(caseValue, `${basePath}${relPath}`);
    if (selected) replacements.set(relPath, selected);
  }
  return replaceByPathPrefix(errors, replacements, relCasePath);
}

function narrowFieldBindingValue(
  value: unknown,
  path: string,
  kind: FieldBindingKind,
): ErrorObject[] | undefined {
  if (typeof value === 'string') {
    return validateBranch(staticFieldBindingStringSchema, value, path);
  }
  const record = jsonRecord(value);
  if (record && kind === 'fieldBinding' && 'byFilter' in record) {
    const selected = validateBranch(fieldBindingByFilterSchema, record, path);
    return selected ? narrowByFilterCases(record, path, selected) : undefined;
  }
  if (record) {
    const selected = validateBranch(staticFieldBindingObjectSchema, record, path);
    return selected ? narrowStaticFieldFormat(record, path, selected) : undefined;
  }
  return [
    {
      keyword: 'type',
      instancePath: path,
      schemaPath: `#/definitions/${kind}`,
      params: { type: 'string | object' },
      message: 'must be string or object',
    },
  ];
}

function narrowFieldBindings(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const targets = new Map<string, FieldBindingKind>();
  const pathCache = new Map<string, string>();
  for (const error of errors) {
    if (!pathCache.has(error.instancePath)) {
      const target = findFieldBindingTarget(document, error.instancePath);
      pathCache.set(error.instancePath, target?.path ?? '');
      if (target) targets.set(target.path, target.kind);
    }
  }
  if (targets.size === 0) return errors;
  const replacements = new Map<string, ErrorObject[]>();
  for (const [path, kind] of targets) {
    const value = pointerValue(document, path);
    if (value === undefined) continue;
    const selected = narrowFieldBindingValue(value, path, kind);
    if (selected) replacements.set(path, selected);
  }
  return replaceByPathPrefix(
    errors,
    replacements,
    (error) => pathCache.get(error.instancePath) ?? '',
  );
}

/**
 * Narrow discriminated and shape-based union errors using the single-source `pageSchema.definitions`.
 * Eliminates sibling `oneOf`/`anyOf` noise for components, filters, pageParams, and fieldBindings
 * while preserving independent structural errors and never mutating the input document.
 */
export function unionStructureErrors(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  if (errors.length === 0) return errors;
  let current = narrowDiscriminated(
    document,
    errors,
    TOP_COMPONENT_PATH_RE,
    topComponentSchemas,
    '#/definitions/section/properties/components/items',
  );
  current = narrowTabItems(document, current);
  current = narrowDiscriminated(
    document,
    current,
    TAB_CHILD_PATH_RE,
    tabContentSchemas,
    '#/definitions/tabContent',
    isTabContainerChild,
  );
  current = narrowDiscriminated(
    document,
    current,
    COMPOSITE_CHILD_PATH_RE,
    compositeCardChildSchemas,
    '#/definitions/compositeCardChild',
    isCompositeCardChild,
  );
  current = narrowDiscriminated(
    document,
    current,
    FILTER_PATH_RE,
    filterSchemas,
    '#/properties/filters/items',
  );
  current = narrowParams(document, current);
  return narrowFieldBindings(document, current);
}
