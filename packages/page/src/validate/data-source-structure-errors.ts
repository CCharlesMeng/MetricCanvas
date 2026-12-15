import { Ajv, type AnySchemaObject, type ErrorObject, type ValidateFunction } from 'ajv';
import { pageSchema } from '../schema';

const definitions = (pageSchema as unknown as { definitions: Record<string, AnySchemaObject> })
  .definitions;
const schemas = sourceSchemas();
const validators = new Map<string, ValidateFunction>();
let ajv: Ajv | undefined;
let flatQueryFieldsValidator: ValidateFunction | undefined;

function getFlatQueryFieldsValidator(): ValidateFunction {
  if (!flatQueryFieldsValidator) {
    ajv ??= new Ajv({ allErrors: true, strict: false, verbose: true });
    flatQueryFieldsValidator = ajv.compile({ ...definitions.queryFields, definitions });
  }
  return flatQueryFieldsValidator;
}

function looksLikeGroupedFields(fields: Record<string, unknown>): boolean {
  const hasGroupKey = 'dimensions' in fields || 'measures' in fields;
  if (!hasGroupKey) {
    return false;
  }
  const dims = object(fields.dimensions);
  const meas = object(fields.measures);
  const dimsIsScalarDef = typeof dims?.type === 'string';
  const measIsScalarDef = typeof meas?.type === 'string';
  return !dimsIsScalarDef && !measIsScalarDef;
}

function narrowFlatQueryFieldsErrors(
  value: unknown,
  path: string,
  errors: ErrorObject[],
): ErrorObject[] {
  const fields = object(object(value)?.fields);
  if (!fields || looksLikeGroupedFields(fields)) {
    return errors;
  }
  const fieldsPrefix = `${path}/fields`;
  const hasFieldsErr = errors.some(
    (e): boolean =>
      e.instancePath === fieldsPrefix || e.instancePath.startsWith(`${fieldsPrefix}/`),
  );
  if (!hasFieldsErr) {
    return errors;
  }
  const validateFields = getFlatQueryFieldsValidator();
  if (validateFields(fields)) {
    return errors;
  }
  const narrowed = (validateFields.errors ?? [])
    .filter((error): boolean => !singleAlternative(error))
    .map((error): ErrorObject => scopedError(error, fields, fieldsPrefix));
  if (narrowed.length === 0) {
    return errors;
  }
  const kept = errors.filter(
    (e): boolean =>
      e.instancePath !== fieldsPrefix && !e.instancePath.startsWith(`${fieldsPrefix}/`),
  );
  return [...narrowed, ...kept];
}

function resolve(schema: AnySchemaObject): AnySchemaObject {
  return typeof schema.$ref === 'string'
    ? definitions[schema.$ref.slice('#/definitions/'.length)]
    : schema;
}

/** Diagnostic branches come from the same Schema as acceptance; no second protocol table. */
function sourceSchemas(): Map<string, AnySchemaObject> {
  const result = new Map<string, AnySchemaObject>();
  for (const branch of definitions.dataSource.anyOf as AnySchemaObject[]) {
    const schema = resolve(branch);
    const source = resolve(schema.properties.source);
    result.set(source.properties.type.const, schema);
  }
  return result;
}

/** Compile only an affected branch; valid pages never need diagnostic validators. */
function sourceValidator(type: string): ValidateFunction | undefined {
  const schema = schemas.get(type);
  if (!schema) {
    return undefined;
  }
  let validate = validators.get(type);
  if (!validate) {
    ajv ??= new Ajv({ allErrors: true, strict: false, verbose: true });
    validate = ajv.compile({ ...schema, definitions });
    validators.set(type, validate);
  }
  return validate;
}

function sourcePath(error: ErrorObject): string {
  return error.instancePath.match(/^\/dataSources\/[^/]+/)?.[0] ?? '';
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function escapePointer(value: string): string {
  return value.replaceAll('~', '~0').replaceAll('/', '~1');
}

function pointerValue(input: unknown, path: string): unknown {
  let value = input;
  for (const part of path.split('/').slice(1)) {
    value = object(value)?.[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  return value;
}

function singleAlternative(error: ErrorObject): boolean {
  if (error.keyword !== 'oneOf' && error.keyword !== 'anyOf') {
    return false;
  }
  // AJV reports a referenced schema's local path (#/oneOf), without its definition name.
  const schema: unknown =
    error.instancePath === '/source/query' && error.schemaPath === '#/oneOf'
      ? definitions.pageQuery.oneOf
      : pointerValue(pageSchema, error.schemaPath.slice(1));
  return Array.isArray(schema) && schema.length === 1;
}

function scopedError(error: ErrorObject, value: unknown, path: string): ErrorObject {
  const actual = pointerValue(value, error.instancePath);
  return {
    ...error,
    instancePath: `${path}${error.instancePath}`,
    params: { ...error.params, actualCount: Array.isArray(actual) ? actual.length : undefined },
  };
}

function sourceErrors(value: unknown, path: string): ErrorObject[] | undefined {
  const type = object(object(value)?.source)?.type;
  if (typeof type !== 'string') {
    return undefined;
  }
  const validate = sourceValidator(type);
  if (!validate) {
    return [
      {
        keyword: 'enum',
        instancePath: `${path}/source/type`,
        schemaPath: '#/definitions/dataSource',
        params: { allowedValues: [...schemas.keys()], discriminator: true },
      },
    ];
  }
  validate(value);
  const rawErrors = (validate.errors ?? [])
    .filter((error): boolean => !singleAlternative(error))
    .map((error): ErrorObject => scopedError(error, value, path));
  return type === 'query' ? narrowFlatQueryFieldsErrors(value, path, rawErrors) : rawErrors;
}

/** Replace only a known source's union noise, retaining all independent structural failures. */
export function dataSourceStructureErrors(document: unknown, errors: ErrorObject[]): ErrorObject[] {
  const sources = object(object(document)?.dataSources);
  if (!sources) {
    return errors;
  }
  const affected = new Set(errors.map(sourcePath));
  const replacements = new Map<string, ErrorObject[]>();
  for (const [id, source] of Object.entries(sources)) {
    const path = `/dataSources/${escapePointer(id)}`;
    if (!affected.has(path)) {
      continue;
    }
    const selected = sourceErrors(source, path);
    if (selected) {
      replacements.set(path, selected);
    }
  }
  const result: ErrorObject[] = [];
  const emitted = new Set<string>();
  for (const error of errors) {
    const path = sourcePath(error);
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
