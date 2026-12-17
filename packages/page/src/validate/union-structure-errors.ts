import { Ajv, type AnySchemaObject, type ErrorObject, type ValidateFunction } from 'ajv';
import { unescapePointer } from '../json-pointer';
import { ownEntry } from '../own-entry';
import { pageSchema } from '../schema';
import { jsonRecord } from './helpers';
import { hasDiscreteUnionBranch } from './schema-diagnostic-context';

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
const IOC_HEADER_CHILD_PATH_RE =
  /^(?:\/(?:sections|detailViews)\/\d+\/components\/\d+\/props|\/iocHeader)\/components\/\d+(?=\/|$)/;
const SECTION_CONTAINER_PATH_RE = /^\/sections\/\d+\/container$/;
const FILTER_PATH_RE = /^\/filters\/\d+(?=\/|$)/;
const PARAMS_ROOT_RE = /^\/params(?=\/|$)/;
const LEGACY_PARAM_ITEM_RE = /^\/params\/\d+(?=\/|$)/;
const BY_FILTER_CASE_RE = /^(?<casePath>\/byFilter\/cases\/[^/]+)(?=\/|$)/;
const COLUMN_CHILD_RE = /^(?<childPath>\/children\/\d+)(?=\/|$)/;

const COMPONENT_PROPS_PATTERNS = [
  /^(?<componentPath>\/sections\/\d+\/components\/\d+\/props\/tabs\/\d+\/(?:components\/\d+|component)\/props\/components\/\d+)(?<relativePath>\/props\/.+)$/,
  /^(?<componentPath>\/detailViews\/\d+\/components\/\d+\/props\/tabs\/\d+\/components\/\d+\/props\/components\/\d+)(?<relativePath>\/props\/.+)$/,
  /^(?<componentPath>\/detailViews\/\d+\/components\/\d+\/props\/tabs\/\d+\/component\/props\/components\/\d+)(?<relativePath>\/props\/.+)$/,
  /^(?<componentPath>\/(?:sections|detailViews)\/\d+\/components\/\d+\/props\/components\/\d+)(?<relativePath>\/props\/.+)$/,
  /^(?<componentPath>\/(?:sections|detailViews)\/\d+\/components\/\d+\/props\/tabs\/\d+\/(?:components\/\d+|component))(?<relativePath>\/props\/.+)$/,
  /^(?<componentPath>\/(?:sections|detailViews)\/\d+\/components\/\d+)(?<relativePath>\/props\/.+)$/,
];

let ajv: Ajv | undefined;
const validators = new WeakMap<AnySchemaObject, ValidateFunction>();

function resolve(schema: AnySchemaObject): AnySchemaObject {
  return typeof schema.$ref === 'string'
    ? definitions[schema.$ref.slice('#/definitions/'.length)]
    : schema;
}

function discriminatorMap(
  branches: readonly AnySchemaObject[],
  key = 'type',
): Map<string, AnySchemaObject> {
  const result = new Map<string, AnySchemaObject>();
  for (const branch of branches) {
    const schema = resolve(branch);
    const prop = jsonRecord(schema.properties)?.[key] as
      | { const?: unknown; enum?: unknown[] }
      | undefined;
    if (typeof prop?.const === 'string') {
      result.set(prop.const, schema);
      continue;
    }
    if (Array.isArray(prop?.enum)) {
      for (const value of prop.enum) {
        if (typeof value === 'string') {
          result.set(value, schema);
        }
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
const iocHeaderControlSchemas = discriminatorMap(
  definitions.iocHeaderComponent.properties.props.properties.components.items
    .oneOf as AnySchemaObject[],
);
const filterSchemas = discriminatorMap(
  rootSchema.properties.filters.items.oneOf as AnySchemaObject[],
);
const pageParamSchemas = discriminatorMap(definitions.pageParam.anyOf as AnySchemaObject[]);
const colorRuleSchemas = discriminatorMap(definitions.colorRule.oneOf as AnySchemaObject[], 'mode');
const arrowRuleSchemas = discriminatorMap(definitions.arrowRule.oneOf as AnySchemaObject[], 'mode');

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

const tableColumnSchema = definitions.tableColumn;
const tableColumnGroupSchema = definitions.tableColumnGroup;
const tableColumnFilterableSelectSchema = (
  tableColumnSchema.properties.filterable.anyOf as AnySchemaObject[]
)[0];
const tableColumnFilterableRangeSchema = (
  tableColumnSchema.properties.filterable.anyOf as AnySchemaObject[]
)[1];
const tableColumnPinnedTopFieldSchema = (
  tableColumnSchema.properties.pinnedTop.anyOf as AnySchemaObject[]
)[0];
const tableColumnPinnedTopTextSchema = (
  tableColumnSchema.properties.pinnedTop.anyOf as AnySchemaObject[]
)[1];

const componentActionBranches = definitions.componentAction.anyOf as AnySchemaObject[];
const writeFilterFieldActionSchema = (componentActionBranches[0].anyOf as AnySchemaObject[])[0];
const writeFilterValueActionSchema = (componentActionBranches[0].anyOf as AnySchemaObject[])[1];
const navigateActionSchema = componentActionBranches[1];
const openDetailActionSchema = componentActionBranches[2];
const openDetailFieldsSchema = (
  openDetailActionSchema.properties.openDetail.anyOf as AnySchemaObject[]
)[0];
const openDetailViewSchema = (
  openDetailActionSchema.properties.openDetail.anyOf as AnySchemaObject[]
)[1];

const FIELD_BINDING_REFS = new Set([
  '#/definitions/fieldBinding',
  '#/definitions/staticFieldBinding',
]);
const TABLE_COLUMN_REFS = new Set(['#/definitions/tableColumnNode']);
const COMPONENT_ACTION_REFS = new Set(['#/definitions/componentAction']);
const MODE_RULE_REFS = new Set(['#/definitions/colorRule', '#/definitions/arrowRule']);
const CONDITION_PATH_RE = /^(?<conditionPath>.+\/(?:visibleWhen|enabledWhen|rowVisibleWhen))(?=\/|$)/;
const conditionBranches = definitions.condition.anyOf as AnySchemaObject[];
const CONDITION_ALL_OPS = [
  'eq',
  'ne',
  'in',
  'notIn',
  'containsAny',
  'containsAll',
  'gt',
  'gte',
  'lt',
  'lte',
  'isNull',
  'isNotNull',
  'isEmpty',
  'isNotEmpty',
] as const;
const CONDITION_OP_OFFSET: Readonly<Record<string, number>> = {
  eq: 0,
  ne: 0,
  in: 1,
  notIn: 1,
  containsAny: 1,
  containsAll: 1,
  gt: 2,
  gte: 2,
  lt: 2,
  lte: 2,
  isNull: 3,
  isNotNull: 3,
  isEmpty: 3,
  isNotEmpty: 3,
};

function compileSchema(schema: AnySchemaObject): ValidateFunction {
  let validate = validators.get(schema);
  if (!validate) {
    ajv ??= new Ajv({ allErrors: true, strict: false, verbose: true });
    validate = ajv.compile({ ...schema, definitions });
    validators.set(schema, validate);
  }
  return validate;
}

function pointerValue(root: unknown, path: string): unknown {
  if (!path || path === '/') {
    return root;
  }
  let current: unknown = root;
  for (const rawPart of path.split('/').slice(1)) {
    const part = unescapePointer(rawPart);
    if (Array.isArray(current)) {
      const index = Number(part);
      current = Number.isInteger(index) ? current[index] : undefined;
    } else {
      current = jsonRecord(current)?.[part];
    }
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

function scopeErrors(
  value: unknown,
  basePath: string,
  errors?: ErrorObject[] | null,
): ErrorObject[] {
  return (errors ?? []).map((error): ErrorObject => {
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
  if (validate(value)) {
    return undefined;
  }
  const scoped = scopeErrors(value, path, validate.errors);
  return scoped.length > 0 ? scoped : undefined;
}

function discriminatorError(
  path: string,
  schemaPath: string,
  allowedValues: readonly string[],
  key = 'type',
): ErrorObject[] {
  return [
    {
      keyword: 'enum',
      instancePath: `${path}/${key}`,
      schemaPath,
      params: { allowedValues: [...allowedValues], discriminator: true },
    },
  ];
}

function objectTypeError(path: string, schemaPath: string): ErrorObject[] {
  return [
    {
      keyword: 'type',
      instancePath: path,
      schemaPath,
      params: { type: 'object' },
      message: 'must be object',
    },
  ];
}

function missingDiscriminatorError(
  path: string,
  schemaPath: string,
  key: string,
  allowedValues: readonly string[],
): ErrorObject[] {
  return [
    {
      keyword: 'required',
      instancePath: path,
      schemaPath: `${schemaPath}/required`,
      params: { missingProperty: key },
      parentSchema: {
        properties: { [key]: { type: 'string', enum: [...allowedValues] } },
      },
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
  if (replacements.size === 0) {
    return errors;
  }
  const result: ErrorObject[] = [];
  const emitted = new Set<string>();
  for (const error of errors) {
    const path = extractPath(error);
    const selected = replacements.get(path);
    if (!selected) {
      result.push(error);
      continue;
    }
    if (emitted.has(path)) {
      continue;
    }
    result.push(...selected);
    emitted.add(path);
  }
  return result;
}

interface DiscriminatedBranch {
  pattern: RegExp;
  schemas: Map<string, AnySchemaObject>;
  schemaPath: string;
}

function narrowDiscriminated(
  document: unknown,
  errors: ErrorObject[],
  { pattern, schemas, schemaPath }: DiscriminatedBranch,
  allowPath?: (document: unknown, path: string) => boolean,
): ErrorObject[] {
  const affected = new Set(
    errors.map((error): string => matchPath(error, pattern)).filter(Boolean),
  );
  if (affected.size === 0) {
    return errors;
  }
  const replacements = new Map<string, ErrorObject[]>();
  for (const path of affected) {
    if (allowPath && !allowPath(document, path)) {
      continue;
    }
    const value = pointerValue(document, path);
    const type = jsonRecord(value)?.type;
    if (typeof type !== 'string') {
      continue;
    }
    const branch = schemas.get(type);
    const selected = branch
      ? validateBranch(branch, value, path)
      : discriminatorError(path, schemaPath, [...schemas.keys()]);
    if (selected) {
      replacements.set(path, selected);
    }
  }
  return replaceByPathPrefix(errors, replacements, (error): string => matchPath(error, pattern));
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

function isIocHeaderChild(document: unknown, path: string): boolean {
  if (path.startsWith('/iocHeader/')) {
    return true;
  }
  return parentComponentType(document, path, /\/props\/components\/\d+$/) === 'iocHeader';
}

function narrowSectionContainer(errors: ErrorObject[]): ErrorObject[] {
  const enumPaths = new Set(
    errors
      .filter(
        (error): boolean =>
          error.keyword === 'enum' && SECTION_CONTAINER_PATH_RE.test(error.instancePath),
      )
      .map((error): string => error.instancePath),
  );
  if (enumPaths.size === 0) {
    return errors;
  }
  return errors.filter(
    (error): boolean => !(enumPaths.has(error.instancePath) && error.keyword !== 'enum'),
  );
}

function narrowTabItems(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const affected = new Set(
    errors.map((error): string => matchPath(error, TAB_ITEM_PATH_RE)).filter(Boolean),
  );
  if (affected.size === 0) {
    return errors;
  }
  const replacements = new Map<string, ErrorObject[]>();
  for (const path of affected) {
    if (!isTabContainerChild(document, path)) {
      continue;
    }
    const tab = jsonRecord(pointerValue(document, path));
    if (!tab) {
      continue;
    }
    const hasSingle = 'component' in tab;
    const hasMulti = 'components' in tab;
    if (hasSingle === hasMulti) {
      continue;
    }
    const schema = hasMulti ? tabItemMultiSchema : tabItemSingleSchema;
    const selected = validateBranch(schema, tab, path);
    if (selected) {
      replacements.set(path, selected);
    }
  }
  return replaceByPathPrefix(errors, replacements, (error): string =>
    matchPath(error, TAB_ITEM_PATH_RE),
  );
}

function narrowParams(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const hasParamError = errors.some((error): boolean => PARAMS_ROOT_RE.test(error.instancePath));
  if (!hasParamError) {
    return errors;
  }
  const params = jsonRecord(document)?.params;
  if (Array.isArray(params)) {
    const selected = validateBranch(legacyParamsSchema, params, '/params');
    const narrowed = selected
      ? replaceByPathPrefix(errors, new Map([['/params', selected]]), (error): string =>
          matchPath(error, PARAMS_ROOT_RE),
        )
      : errors;
    return narrowDiscriminated(document, narrowed, {
      pattern: LEGACY_PARAM_ITEM_RE,
      schemas: pageParamSchemas,
      schemaPath: '#/definitions/pageParam',
    });
  }
  if (jsonRecord(params)) {
    const selected = validateBranch(groupedParamsSchema, params, '/params');
    if (selected) {
      return replaceByPathPrefix(errors, new Map([['/params', selected]]), (error): string =>
        matchPath(error, PARAMS_ROOT_RE),
      );
    }
  }
  return errors;
}

function directRef(schema: AnySchemaObject, targets: ReadonlySet<string>): string | undefined {
  if (typeof schema.$ref === 'string' && targets.has(schema.$ref)) {
    return schema.$ref;
  }
  if (Array.isArray(schema.allOf)) {
    for (const member of schema.allOf as AnySchemaObject[]) {
      const found = directRef(member, targets);
      if (found) {
        return found;
      }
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
    if (!current || visited.has(current)) {
      continue;
    }
    visited.add(current);
    const resolved = resolve(current);
    const group: unknown = resolved.anyOf ?? resolved.oneOf ?? resolved.allOf;
    if (Array.isArray(group)) {
      stack.push(...(group as AnySchemaObject[]));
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
    if (!match) {
      continue;
    }
    const componentPath = match.groups?.componentPath ?? '';
    const type = jsonRecord(pointerValue(document, componentPath))?.type;
    if (typeof type !== 'string') {
      continue;
    }
    const componentSchema = topComponentSchemas.get(type);
    if (componentSchema) {
      return { componentPath, componentSchema, relativePath: match.groups?.relativePath ?? '' };
    }
  }
  return undefined;
}

function findSchemaRefTarget(
  document: unknown,
  instancePath: string,
  refs: ReadonlySet<string>,
): { path: string; ref: string } | undefined {
  const slice = findComponentPropsSlice(document, instancePath);
  if (!slice) {
    return undefined;
  }
  let candidates: AnySchemaObject[] = [slice.componentSchema];
  let currentPath = slice.componentPath;
  for (const rawSegment of slice.relativePath.split('/').slice(1)) {
    candidates = stepSchemas(candidates, unescapePointer(rawSegment));
    if (candidates.length === 0) {
      return undefined;
    }
    currentPath = `${currentPath}/${rawSegment}`;
    for (const candidate of candidates) {
      const ref = directRef(candidate, refs);
      if (ref) {
        return { path: currentPath, ref };
      }
    }
  }
  return undefined;
}

function narrowBySchemaRef(
  document: unknown,
  errors: ErrorObject[],
  refs: ReadonlySet<string>,
  narrowTarget: (value: unknown, path: string, ref: string) => ErrorObject[] | undefined,
): ErrorObject[] {
  const targets = new Map<string, string>();
  const pathCache = new Map<string, string>();
  for (const error of errors) {
    if (!pathCache.has(error.instancePath)) {
      const target = findSchemaRefTarget(document, error.instancePath, refs);
      pathCache.set(error.instancePath, target?.path ?? '');
      if (target) {
        targets.set(target.path, target.ref);
      }
    }
  }
  if (targets.size === 0) {
    return errors;
  }
  const replacements = new Map<string, ErrorObject[]>();
  for (const [path, ref] of targets) {
    const value = pointerValue(document, path);
    if (value === undefined) {
      continue;
    }
    const selected = narrowTarget(value, path, ref);
    if (selected) {
      replacements.set(path, selected);
    }
  }
  return replaceByPathPrefix(
    errors,
    replacements,
    (error): string => pathCache.get(error.instancePath) ?? '',
  );
}

function hasPathOrChildError(errors: readonly ErrorObject[], prefix: string): boolean {
  return errors.some(
    (error): boolean =>
      error.instancePath === prefix || error.instancePath.startsWith(`${prefix}/`),
  );
}

function replaceSubPath(
  errors: ErrorObject[],
  subPath: string,
  selected?: ErrorObject[],
): ErrorObject[] {
  if (!selected) {
    return errors;
  }
  return replaceByPathPrefix(errors, new Map([[subPath, selected]]), (error): string =>
    error.instancePath === subPath || error.instancePath.startsWith(`${subPath}/`) ? subPath : '',
  );
}

function narrowTableColumnFilterable(
  column: Record<string, unknown>,
  columnPath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const filterPath = `${columnPath}/filterable`;
  if (!hasPathOrChildError(errors, filterPath)) {
    return errors;
  }
  const record = jsonRecord(column.filterable);
  const schemaPath = '#/definitions/tableColumn/properties/filterable';
  if (!record) {
    return replaceSubPath(errors, filterPath, objectTypeError(filterPath, schemaPath));
  }
  const mode = record.mode;
  const allowed = ['select', 'dateRange', 'numberRange'];
  let selected: ErrorObject[] | undefined;
  if (mode === 'select') {
    selected = validateBranch(tableColumnFilterableSelectSchema, record, filterPath);
  } else if (mode === 'dateRange' || mode === 'numberRange') {
    selected = validateBranch(tableColumnFilterableRangeSchema, record, filterPath);
  } else if (mode === undefined) {
    selected = missingDiscriminatorError(filterPath, schemaPath, 'mode', allowed);
  } else {
    selected = discriminatorError(filterPath, schemaPath, allowed, 'mode');
  }
  return replaceSubPath(errors, filterPath, selected);
}

function narrowTableColumnPinnedTop(
  column: Record<string, unknown>,
  columnPath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const pinnedPath = `${columnPath}/pinnedTop`;
  if (!hasPathOrChildError(errors, pinnedPath)) {
    return errors;
  }
  const record = jsonRecord(column.pinnedTop);
  const schemaPath = '#/definitions/tableColumn/properties/pinnedTop';
  if (!record) {
    return replaceSubPath(errors, pinnedPath, objectTypeError(pinnedPath, schemaPath));
  }
  if ('text' in record && !('field' in record)) {
    return replaceSubPath(
      errors,
      pinnedPath,
      validateBranch(tableColumnPinnedTopTextSchema, record, pinnedPath),
    );
  }
  if ('field' in record) {
    return replaceSubPath(
      errors,
      pinnedPath,
      validateBranch(tableColumnPinnedTopFieldSchema, record, pinnedPath),
    );
  }
  return errors;
}

function narrowOpenDetailSubPath(
  owner: Record<string, unknown>,
  ownerPath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const detailPath = `${ownerPath}/openDetail`;
  if (!hasPathOrChildError(errors, detailPath)) {
    return errors;
  }
  const record = jsonRecord(owner.openDetail);
  if (!record) {
    return replaceSubPath(
      errors,
      detailPath,
      objectTypeError(detailPath, '#/definitions/componentAction/openDetail'),
    );
  }
  const branch = openDetailSchemaBranch(record);
  return branch
    ? replaceSubPath(errors, detailPath, validateBranch(branch, record, detailPath))
    : errors;
}

function openDetailSchemaBranch(
  record: Record<string, unknown>,
): typeof openDetailViewSchema | typeof openDetailFieldsSchema | undefined {
  if ('view' in record && !('fields' in record)) {
    return openDetailViewSchema;
  }
  return 'fields' in record ? openDetailFieldsSchema : undefined;
}

function narrowTableColumnChildren(
  group: Record<string, unknown>,
  groupPath: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const replacements = new Map<string, ErrorObject[]>();
  const relChildPath = (error: ErrorObject): string => {
    const rel = error.instancePath.startsWith(groupPath)
      ? error.instancePath.slice(groupPath.length)
      : '';
    return rel.match(COLUMN_CHILD_RE)?.groups?.childPath ?? '';
  };
  const affected = new Set(errors.map(relChildPath).filter(Boolean));
  for (const relPath of affected) {
    const childValue = pointerValue(group, relPath);
    if (childValue === undefined) {
      continue;
    }
    const selected = narrowTableColumnNode(childValue, `${groupPath}${relPath}`);
    if (selected) {
      replacements.set(relPath, selected);
    }
  }
  return replaceByPathPrefix(errors, replacements, relChildPath);
}

function narrowTableColumnNode(value: unknown, path: string): ErrorObject[] | undefined {
  const record = jsonRecord(value);
  if (!record) {
    return objectTypeError(path, '#/definitions/tableColumnNode');
  }
  if (record.kind === 'group') {
    const groupErrors = validateBranch(tableColumnGroupSchema, record, path);
    return groupErrors ? narrowTableColumnChildren(record, path, groupErrors) : undefined;
  }
  const selected = validateBranch(tableColumnSchema, record, path);
  if (!selected) {
    return undefined;
  }
  let current = narrowTableColumnFilterable(record, path, selected);
  current = narrowTableColumnPinnedTop(record, path, current);
  return narrowOpenDetailSubPath(record, path, current);
}

function narrowComponentActionValue(value: unknown, path: string): ErrorObject[] | undefined {
  const record = jsonRecord(value);
  if (!record) {
    return objectTypeError(path, '#/definitions/componentAction');
  }
  if ('writeFilter' in record) {
    const schema =
      'value' in record && !('field' in record)
        ? writeFilterValueActionSchema
        : writeFilterFieldActionSchema;
    return validateBranch(schema, record, path);
  }
  if ('navigate' in record) {
    return validateBranch(navigateActionSchema, record, path);
  }
  if ('openDetail' in record) {
    const selected = validateBranch(openDetailActionSchema, record, path);
    return selected ? narrowOpenDetailSubPath(record, path, selected) : undefined;
  }
  return undefined;
}

function narrowModeRuleValue(value: unknown, path: string, ref: string): ErrorObject[] | undefined {
  const schemas = ref === '#/definitions/arrowRule' ? arrowRuleSchemas : colorRuleSchemas;
  const record = jsonRecord(value);
  if (!record) {
    return objectTypeError(path, ref);
  }
  const mode = record.mode;
  const allowed = [...schemas.keys()];
  if (mode === undefined) {
    return missingDiscriminatorError(path, ref, 'mode', allowed);
  }
  if (typeof mode !== 'string') {
    return discriminatorError(path, ref, allowed, 'mode');
  }
  const branch = schemas.get(mode);
  return branch
    ? validateBranch(branch, record, path)
    : discriminatorError(path, ref, allowed, 'mode');
}

const COLLAPSIBLE_SCALAR_KEYWORDS = new Set([
  'type',
  'enum',
  'const',
  'pattern',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);

function isNonCollapsibleMemberFailure(
  candidate: ErrorObject,
  unionError: ErrorObject,
  branchSchemaPrefix: string,
): boolean {
  if (candidate === unionError || candidate.instancePath !== unionError.instancePath) {
    return false;
  }
  return (
    candidate.schemaPath.startsWith(branchSchemaPrefix) &&
    !COLLAPSIBLE_SCALAR_KEYWORDS.has(candidate.keyword)
  );
}

function isPureScalarUnionFailure(
  unionError: ErrorObject,
  errors: readonly ErrorObject[],
): boolean {
  const childPathPrefix = `${unionError.instancePath}/`;
  const branchSchemaPrefix = `${unionError.schemaPath}/`;
  for (const candidate of errors) {
    if (candidate.instancePath.startsWith(childPathPrefix)) {
      return false;
    }
    if (isNonCollapsibleMemberFailure(candidate, unionError, branchSchemaPrefix)) {
      return false;
    }
  }
  return true;
}

function isCollapsibleUnionError(error: ErrorObject, errors: readonly ErrorObject[]): boolean {
  if (
    (error.keyword !== 'anyOf' && error.keyword !== 'oneOf') ||
    error.instancePath.length === 0
  ) {
    return false;
  }
  return hasDiscreteUnionBranch(error.schema) && isPureScalarUnionFailure(error, errors);
}

function collapseSamePathUnionErrors(errors: ErrorObject[]): ErrorObject[] {
  const collapsedPrefixes = new Map<string, string[]>();
  for (const error of errors) {
    if (!isCollapsibleUnionError(error, errors)) {
      continue;
    }
    const list = collapsedPrefixes.get(error.instancePath) ?? [];
    list.push(`${error.schemaPath}/`);
    collapsedPrefixes.set(error.instancePath, list);
  }
  if (collapsedPrefixes.size === 0) {
    return errors;
  }
  return errors.filter((error): boolean => {
    const prefixes = collapsedPrefixes.get(error.instancePath);
    if (!prefixes) {
      return true;
    }
    return !prefixes.some((prefix): boolean => error.schemaPath.startsWith(prefix));
  });
}

function selectFieldFormatSchema(
  format: unknown,
):
  | typeof fieldFormatStringSchema
  | typeof fieldFormatTimeSchema
  | typeof fieldFormatDictionarySchema
  | undefined {
  if (typeof format === 'string') {
    return fieldFormatStringSchema;
  }
  const formatObj = jsonRecord(format);
  if (formatObj?.type === 'time') {
    return fieldFormatTimeSchema;
  }
  if (formatObj?.type === 'dictionary') {
    return fieldFormatDictionarySchema;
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
    (error): boolean =>
      error.instancePath === formatPath || error.instancePath.startsWith(`${formatPath}/`),
  );
  if (!hasFormatError) {
    return errors;
  }
  const format = record.format;
  const schema = selectFieldFormatSchema(format);
  if (!schema) {
    return errors;
  }
  const selected = validateBranch(schema, format, formatPath);
  if (!selected) {
    return errors;
  }
  return replaceByPathPrefix(errors, new Map([[formatPath, selected]]), (error): string =>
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
    return rel.match(BY_FILTER_CASE_RE)?.groups?.casePath ?? '';
  };
  const affected = new Set(errors.map(relCasePath).filter(Boolean));
  for (const relPath of affected) {
    const caseValue = pointerValue(byFilterValue, relPath);
    if (caseValue === undefined) {
      continue;
    }
    const selected = narrowStaticFieldBindingValue(caseValue, `${basePath}${relPath}`);
    if (selected) {
      replacements.set(relPath, selected);
    }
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

function conditionRefOffset(record: Record<string, unknown>): number | undefined {
  if ('filter' in record) {
    return 4;
  }
  if ('fact' in record) {
    return 8;
  }
  if ('row' in record) {
    return 12;
  }
  return undefined;
}

function narrowConditionChildren(
  record: Record<string, unknown>,
  path: string,
  errors: ErrorObject[],
): ErrorObject[] {
  if (Array.isArray(record.all) || Array.isArray(record.any)) {
    const key = Array.isArray(record.all) ? 'all' : 'any';
    const items = record[key] as unknown[];
    let current = errors;
    for (let i = 0; i < items.length; i++) {
      const childPath = `${path}/${key}/${i}`;
      if (!hasPathOrChildError(current, childPath)) {
        continue;
      }
      const narrowed = narrowConditionValue(items[i], childPath);
      if (narrowed) {
        current = replaceSubPath(current, childPath, narrowed);
      }
    }
    return current;
  }
  if ('not' in record) {
    const childPath = `${path}/not`;
    if (!hasPathOrChildError(errors, childPath)) {
      return errors;
    }
    const narrowed = narrowConditionValue(record.not, childPath);
    return narrowed ? replaceSubPath(errors, childPath, narrowed) : errors;
  }
  return errors;
}

function narrowConditionValue(value: unknown, path: string): ErrorObject[] | undefined {
  const record = jsonRecord(value);
  if (!record) {
    return undefined;
  }
  const combinatorIndex = ['all', 'any', 'not', 'permission'].findIndex(
    (key): boolean => key in record,
  );
  if (combinatorIndex >= 0) {
    const selected = validateBranch(conditionBranches[combinatorIndex], record, path);
    return selected ? narrowConditionChildren(record, path, selected) : undefined;
  }
  const refOffset = conditionRefOffset(record);
  if (refOffset === undefined) {
    return undefined;
  }
  const op = typeof record.op === 'string' ? record.op : undefined;
  const offset = op === undefined ? undefined : ownEntry(CONDITION_OP_OFFSET, op);
  if (offset !== undefined) {
    return validateBranch(conditionBranches[refOffset + offset], record, path);
  }
  if (op !== undefined) {
    return [
      {
        keyword: 'enum',
        instancePath: `${path}/op`,
        schemaPath: '#/definitions/condition/op',
        params: { allowedValues: [...CONDITION_ALL_OPS], discriminator: true },
        message: 'must be equal to one of the allowed values',
      },
    ];
  }
  return validateBranch(conditionBranches[refOffset], record, path);
}

function narrowConditions(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const targets = new Set<string>();
  for (const error of errors) {
    const match = error.instancePath.match(CONDITION_PATH_RE);
    if (match?.groups) {
      targets.add(match.groups.conditionPath);
    }
  }
  if (targets.size === 0) {
    return errors;
  }
  const replacements = new Map<string, ErrorObject[]>();
  for (const path of targets) {
    const value = pointerValue(document, path);
    if (value === undefined) {
      continue;
    }
    const selected = narrowConditionValue(value, path);
    if (selected) {
      replacements.set(path, selected);
    }
  }
  return replaceByPathPrefix(
    errors,
    replacements,
    (error): string => error.instancePath.match(CONDITION_PATH_RE)?.groups?.conditionPath ?? '',
  );
}

function narrowFieldBindings(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  return narrowBySchemaRef(document, errors, FIELD_BINDING_REFS, (value, path, ref): ErrorObject[] | undefined =>
    narrowFieldBindingValue(
      value,
      path,
      ref === '#/definitions/fieldBinding' ? 'fieldBinding' : 'staticFieldBinding',
    ),
  );
}

/**
 * Narrow discriminated and shape-based union errors using the single-source `pageSchema.definitions`.
 * Eliminates sibling `oneOf`/`anyOf` noise for components, sub-unions, filters, pageParams,
 * and fieldBindings while preserving independent structural errors and never mutating the input document.
 */
export function unionStructureErrors(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  if (errors.length === 0) {
    return errors;
  }
  let current = narrowSectionContainer(errors);
  current = narrowDiscriminated(document, current, {
    pattern: TOP_COMPONENT_PATH_RE,
    schemas: topComponentSchemas,
    schemaPath: '#/definitions/section/properties/components/items',
  });
  current = narrowTabItems(document, current);
  current = narrowDiscriminated(
    document,
    current,
    {
      pattern: TAB_CHILD_PATH_RE,
      schemas: tabContentSchemas,
      schemaPath: '#/definitions/tabContent',
    },
    isTabContainerChild,
  );
  current = narrowDiscriminated(
    document,
    current,
    {
      pattern: COMPOSITE_CHILD_PATH_RE,
      schemas: compositeCardChildSchemas,
      schemaPath: '#/definitions/compositeCardChild',
    },
    isCompositeCardChild,
  );
  current = narrowDiscriminated(
    document,
    current,
    {
      pattern: IOC_HEADER_CHILD_PATH_RE,
      schemas: iocHeaderControlSchemas,
      schemaPath: '#/definitions/iocHeaderComponent/properties/props/properties/components/items',
    },
    isIocHeaderChild,
  );
  current = narrowDiscriminated(document, current, {
    pattern: FILTER_PATH_RE,
    schemas: filterSchemas,
    schemaPath: '#/properties/filters/items',
  });
  current = narrowParams(document, current);
  current = narrowBySchemaRef(document, current, TABLE_COLUMN_REFS, narrowTableColumnNode);
  current = narrowBySchemaRef(document, current, COMPONENT_ACTION_REFS, narrowComponentActionValue);
  current = narrowBySchemaRef(document, current, MODE_RULE_REFS, narrowModeRuleValue);
  current = narrowConditions(document, current);
  current = narrowFieldBindings(document, current);
  return collapseSamePathUnionErrors(current);
}
