/** Internal publication/1. No provider HTTP, hash algorithm, clock or authorization implementation. */
export const publicationSchemaId = 'https://metriccanvas.dev/contracts/authoring/publication/1';
export type JsonSchema = Record<string, unknown>;
export interface ContractIssue {
  code: string;
  path: string;
}
export interface StructureContext {
  validatePageStructure?: (value: unknown) => boolean;
}
interface Node<T> {
  schema: JsonSchema;
  readonly valueType?: T;
  check: (value: unknown, path: string, context: StructureContext) => ContractIssue[];
}
type Value<N> = N extends Node<infer T> ? T : never;
const issue = (path: string, code = 'STRUCTURE_ERROR'): ContractIssue[] => [{ code, path }];
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const pointer = (key: string): string => key.replaceAll('~', '~0').replaceAll('/', '~1');
const text: Node<string> = {
  schema: { type: 'string', minLength: 1 },
  check: (value, path): ContractIssue[] =>
    typeof value === 'string' && value.length > 0 ? [] : issue(path),
};
const bool: Node<boolean> = {
  schema: { type: 'boolean' },
  check: (value, path): ContractIssue[] => (typeof value === 'boolean' ? [] : issue(path)),
};
const anyValue: Node<unknown> = { schema: {}, check: (): ContractIssue[] => [] };
function choices<const T extends ReadonlyArray<string | boolean | null>>(
  ...values: T
): Node<T[number]> {
  return {
    schema: { enum: values },
    check: (value, path): ContractIssue[] =>
      values.includes(value as T[number]) ? [] : issue(path),
  };
}
function array<N extends Node<unknown>>(item: N, minimum = 0): Node<Value<N>[]> {
  return {
    schema: { type: 'array', items: item.schema, minItems: minimum },
    check: (value, path, context): ContractIssue[] =>
      Array.isArray(value) && value.length >= minimum
        ? value.flatMap((entry: unknown, index): ContractIssue[] =>
            item.check(entry, `${path}/${index}`, context),
          )
        : issue(path),
  };
}
function object<
  const F extends Record<string, Node<unknown>>,
  const O extends readonly (keyof F)[],
>(
  fields: F,
  optional: O,
): Node<{ [K in Exclude<keyof F, O[number]>]: Value<F[K]> } & { [K in O[number]]?: Value<F[K]> }> {
  const required = Object.keys(fields).filter((key): boolean => !optional.includes(key));
  return {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(fields).map(([key, node]): [string, JsonSchema] => [key, node.schema]),
      ),
      required,
    },
    check: (value, path, context): ContractIssue[] => {
      if (!record(value)) {
        return issue(path);
      }
      return [
        ...required
          .filter((key): boolean => !Object.hasOwn(value, key))
          .flatMap((key): ContractIssue[] => issue(`${path}/${pointer(key)}`)),
        ...Object.keys(value).flatMap((key): ContractIssue[] =>
          Object.hasOwn(fields, key)
            ? fields[key].check(value[key], `${path}/${pointer(key)}`, context)
            : issue(`${path}/${pointer(key)}`),
        ),
      ];
    },
  };
}
function union<const N extends readonly Node<unknown>[]>(...nodes: N): Node<Value<N[number]>> {
  return {
    schema: { anyOf: nodes.map((node): JsonSchema => node.schema) },
    check: (value, path, context): ContractIssue[] =>
      nodes.some((node): boolean => node.check(value, path, context).length === 0)
        ? []
        : issue(path),
  };
}
const definitions: Record<string, Node<unknown>> = {};
function named<N extends Node<unknown>>(name: string, node: N): N {
  definitions[name] = node;
  return { ...node, schema: { $ref: `#/$defs/${name}` } };
}
const draftRef = named(
  'DraftRef',
  object({ pageId: text, revisionId: text, resourceId: text }, []),
);
const candidateRef = named(
  'CandidateRef',
  object({ candidateId: text, candidateVersion: text, source: draftRef }, []),
);
const templateRef = named(
  'TemplateRef',
  object({ templateId: text, templateRevisionId: text, source: draftRef }, []),
);
const origin = union(
  object({ kind: choices('manual') }, []),
  object({ kind: choices('relay'), skillVersion: text, sessionId: text, runId: text }, [
    'sessionId',
    'runId',
  ]),
);
const operationContext = named(
  'OperationContext',
  object({ operationId: text, actorId: text, workspaceId: text, origin }, []),
);
const target = named('ParameterTarget', object({ dataSourceId: text, queryField: text }, []));
const parameter = named(
  'ParameterSummary',
  object(
    {
      parameterId: text,
      label: text,
      valueType: choices('string', 'string[]', 'time', 'timeRange'),
      selected: bool,
      required: bool,
      valueState: choices('retained', 'missing', 'not-selected'),
      defaultValue: union(text, array(text)),
      targets: array(target),
      extractionKind: choices('dimension-eq', 'dimension-in', 'time-range', null),
      sharing: choices('none', 'identical-values'),
      originalValue: anyValue,
      uncoveredQueries: array(text),
    },
    ['defaultValue', 'originalValue', 'uncoveredQueries'],
  ),
);
const diff = named(
  'ReviewDiff',
  object(
    {
      summary: text,
      sourcePath: text,
      candidatePath: text,
      parameterId: text,
      before: anyValue,
      after: anyValue,
    },
    ['sourcePath', 'candidatePath', 'parameterId', 'before', 'after'],
  ),
);
const validationIssue = named(
  'ValidationIssue',
  object(
    {
      severity: choices('blocking', 'warning'),
      code: text,
      message: text,
      parameterId: text,
      path: text,
    },
    ['parameterId', 'path'],
  ),
);
const validation = named(
  'CandidateValidation',
  object({ valid: bool, issues: array(validationIssue) }, []),
);
const page: Node<Record<string, unknown>> = {
  schema: { $ref: '#/$defs/Page' },
  check: (value, path, context): ContractIssue[] => {
    if (context.validatePageStructure?.(value)) {
      return [];
    }
    return issue(
      path,
      context.validatePageStructure ? 'PAGE_STRUCTURE_ERROR' : 'PAGE_VALIDATOR_REQUIRED',
    );
  },
};
const candidate = named(
  'Candidate',
  object(
    {
      ref: candidateRef,
      document: page,
      contentHash: text,
      canonicalization: text,
      expiresAt: text,
      leaseId: text,
      leaseExpiresAt: text,
      diff: array(diff),
      affectedDataSources: array(text),
      parameterSummary: array(parameter),
      retainDimensionValues: bool,
      validation,
      reviewHash: text,
      reviewCanonicalization: text,
    },
    [],
  ),
);
const confirmation = named(
  'Confirmation',
  object(
    {
      actorId: text,
      workspaceId: text,
      candidate: candidateRef,
      source: draftRef,
      retainDimensionValues: bool,
      contentHash: text,
      canonicalization: text,
      reviewHash: text,
      reviewCanonicalization: text,
      leaseId: text,
      expiresAt: text,
      proof: text,
    },
    [],
  ),
);
const corrections = named(
  'Corrections',
  object(
    {
      retainDimensionValues: bool,
      parameterSelections: array(object({ parameterId: text, selected: bool }, []), 1),
    },
    ['retainDimensionValues', 'parameterSelections'],
  ),
);
definitions.Corrections.schema.minProperties = 1;
const correctionCheck = definitions.Corrections.check;
definitions.Corrections.check = (value, path, context): ContractIssue[] =>
  record(value) && Object.keys(value).length === 0
    ? issue(path)
    : correctionCheck(value, path, context);
// Named references delegate through the definition so its constraints stay single-source.
corrections.check = (value, path, context): ContractIssue[] =>
  definitions.Corrections.check(value, path, context);
const prepare = named(
  'PrepareRequest',
  object(
    {
      kind: choices('prepare'),
      context: operationContext,
      source: draftRef,
      retainDimensionValues: bool,
    },
    [],
  ),
);
const revise = named(
  'ReviseRequest',
  object(
    { kind: choices('revise'), context: operationContext, ref: candidateRef, corrections },
    [],
  ),
);
const publish = named(
  'PublishRequest',
  object(
    {
      kind: choices('publish'),
      context: operationContext,
      ref: candidateRef,
      confirmationToken: text,
    },
    [],
  ),
);
const read = named('ReadRequest', object({ kind: choices('read'), ref: candidateRef }, []));
named('Request', union(prepare, revise, publish, read));
const operationKind = choices('prepare', 'revise', 'publish');
const pending = object(
  { status: choices('pending', 'unknown'), operationKind, operationId: text },
  [],
);
const rejected = object(
  {
    status: choices('rejected'),
    operationKind,
    operationId: text,
    code: text,
    retryable: choices(false),
  },
  [],
);
const prepared = object(
  {
    status: choices('completed'),
    operationKind: choices('prepare', 'revise'),
    operationId: text,
    candidate,
  },
  [],
);
const published = object(
  {
    status: choices('completed'),
    operationKind: choices('publish'),
    operationId: text,
    template: templateRef,
  },
  [],
);
const mutation = named('MutationOutcome', union(prepared, published, pending, rejected));
const lookup = named(
  'LookupOutcome',
  union(
    mutation,
    object(
      { status: choices('not-applied'), operationKind, operationId: text, retrySafe: bool },
      [],
    ),
  ),
);

export type DraftRef = Value<typeof draftRef>;
export type CandidateRef = Value<typeof candidateRef>;
export type TemplateRef = Value<typeof templateRef>;
export type OperationContext = Value<typeof operationContext>;
export type Candidate = Value<typeof candidate>;
export type Confirmation = Value<typeof confirmation>;
export type Corrections = Value<typeof corrections>;
export type MutationRequest = Value<typeof prepare> | Value<typeof revise> | Value<typeof publish>;
export type Request = MutationRequest | Value<typeof read>;
export type MutationOutcome = Value<typeof mutation>;
export type LookupOutcome = Value<typeof lookup>;
export type DefinitionName =
  | 'DraftRef'
  | 'CandidateRef'
  | 'TemplateRef'
  | 'OperationContext'
  | 'Candidate'
  | 'Confirmation'
  | 'Corrections'
  | 'Request'
  | 'MutationOutcome'
  | 'LookupOutcome';

/** Page structure is supplied by the existing product author, never restated here. */
export function buildPublicationSchema(pageSchema: JsonSchema): JsonSchema {
  function relocate(value: JsonSchema): JsonSchema;
  function relocate(value: unknown): unknown;
  function relocate(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map(relocate);
    }
    if (record(value) && Array.isArray(value.items)) {
      const { items, additionalItems = true, ...rest } = value;
      return { ...relocate(rest), prefixItems: relocate(items), items: relocate(additionalItems) };
    }
    if (record(value)) {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]): boolean => key !== '$schema' && key !== '$id')
          .map(([key, child]): [string, unknown] => [
            key,
            key === '$ref' && typeof child === 'string' && child.startsWith('#/')
              ? `#/$defs/Page/${child.slice(2)}`
              : relocate(child),
          ]),
      );
    }
    return value;
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: publicationSchemaId,
    $ref: '#/$defs/Request',
    $defs: {
      ...Object.fromEntries(
        Object.entries(definitions).map(([name, node]): [string, JsonSchema] => [
          name,
          structuredClone(node.schema),
        ]),
      ),
      Page: relocate(pageSchema),
    },
  };
}
export function validatePublicationStructure(
  definition: DefinitionName,
  value: unknown,
  context: StructureContext = {},
): ContractIssue[] {
  return definitions[definition]?.check(value, '', context) ?? issue('', 'UNKNOWN_DEFINITION');
}

export const reviewFields = [
  'ref',
  'contentHash',
  'canonicalization',
  'diff',
  'affectedDataSources',
  'parameterSummary',
  'retainDimensionValues',
  'validation',
  'expiresAt',
  'leaseId',
  'leaseExpiresAt',
] as const;
/** This selects the exact verification input; it does not compute or authenticate a hash. */
export function candidateReviewPayload(
  value: Candidate,
): Pick<Candidate, (typeof reviewFields)[number]> {
  return structuredClone(
    Object.fromEntries(reviewFields.map((key): [string, unknown] => [key, value[key]])),
  ) as Pick<Candidate, (typeof reviewFields)[number]>;
}

/** Source has already passed the adapter's exact-ref, identity and original-hash checks. */
export interface VerifiedSource {
  ref: DraftRef;
  document: Record<string, unknown>;
}
export interface CandidateContext {
  validatePage: (value: unknown) => boolean;
  source?: VerifiedSource;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (record(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key): string => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? '<undefined>';
}
const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);
const own = (value: object, key: string): boolean => Object.hasOwn(value, key);
// Only the members consulted after page validation. This module is distributed standalone.
interface ParameterDeclaration {
  id: string;
  type: string;
  multiple?: boolean;
  granularity?: string;
  value?: unknown;
  required?: boolean;
  default?: unknown;
}

interface QueryParameter {
  id: string;
  required?: boolean;
}

interface ParameterGroups {
  query?: {
    dimensions?: Array<QueryParameter & { dim_value_list?: unknown }>;
    times?: Array<QueryParameter & { granularity?: string; start?: string; end?: string }>;
  };
  display?: ParameterDeclaration[];
}

interface PublicationFilter {
  dims?: Array<{ dim_name: string; dim_value_list?: { param?: string } }>;
  time?: { param?: string };
}

interface PublicationDocument extends Record<string, unknown> {
  id: string;
  params?: ParameterDeclaration[] | ParameterGroups;
  dataSources: Record<
    string,
    {
      source: {
        type: string;
        query?: {
          paramBindings?: Record<string, { queryField: string }>;
          body?: { dsl_list?: Array<{ filter?: PublicationFilter }> };
        };
      };
    }
  >;
}

function parameterTargets(
  document: PublicationDocument,
  id: string,
): Array<{ dataSourceId: string; queryField: string }> {
  const targets: Array<{ dataSourceId: string; queryField: string }> = [];
  for (const [dataSourceId, dataSource] of Object.entries(document.dataSources ?? {})) {
    const source = dataSource.source;
    const binding = source?.type === 'query' ? source.query?.paramBindings?.[id] : undefined;
    if (binding) {
      targets.push({ dataSourceId, queryField: binding.queryField });
    }
    const filter = source?.type === 'query' ? source.query?.body?.dsl_list?.[0]?.filter : undefined;
    for (const dim of filter?.dims ?? []) {
      if (dim.dim_value_list?.param === id) {
        targets.push({ dataSourceId, queryField: dim.dim_name });
      }
    }
    if (filter?.time?.param === id) {
      targets.push({ dataSourceId, queryField: 'time' });
    }
  }
  return targets;
}
const sortedTargets = (targets: Array<{ dataSourceId: string; queryField: string }>): string[] =>
  targets.map(canonical).sort();

function declarations(document: Pick<PublicationDocument, 'params'>): ParameterDeclaration[] {
  const params = document.params ?? [];
  if (Array.isArray(params)) {
    return params;
  }
  return [
    ...(params.query?.dimensions ?? []).map(
      (p): ParameterDeclaration => ({
        id: p.id,
        type: 'dimension',
        multiple: true,
        required: p.required ?? true,
        ...(p.dim_value_list === undefined ? {} : { value: p.dim_value_list }),
      }),
    ),
    ...(params.query?.times ?? []).map(
      (p): ParameterDeclaration => ({
        id: p.id,
        type: 'timeRange',
        granularity: p.granularity,
        required: p.required ?? true,
        ...(p.start === undefined ? {} : { value: { start: p.start, end: p.end } }),
      }),
    ),
    ...(params.display ?? []).map(
      (p): ParameterDeclaration => ({ ...p, required: p.required ?? true }),
    ),
  ];
}

type ParameterSummary = Value<typeof parameter>;

interface SummaryCheck {
  document: PublicationDocument;
  params: ReadonlyMap<string, ParameterDeclaration>;
  dimensions: ReadonlyMap<string, ParameterDeclaration>;
  inline: boolean;
  source?: VerifiedSource;
  sourceParams: ReadonlyMap<string, ParameterDeclaration>;
  retainDimensionValues: boolean;
  summaries: Map<string, ParameterSummary>;
  fail: (path: string, code?: string) => void;
}

interface SelectedParameter {
  entry: ParameterSummary;
  declaration: ParameterDeclaration;
  targets: string[];
  path: string;
}

function validateSummary(check: SummaryCheck, entry: ParameterSummary, path: string): void {
  const { summaries, params, document, dimensions, fail } = check;
  if (summaries.has(entry.parameterId)) {
    fail(`${path}/parameterId`);
  }
  summaries.set(entry.parameterId, entry);
  const targets = sortedTargets(entry.targets);
  if (new Set(targets).size !== targets.length) {
    fail(`${path}/targets`);
  }
  for (const [index, parameterTarget] of entry.targets.entries()) {
    if (document.dataSources[parameterTarget.dataSourceId]?.source?.type !== 'query') {
      fail(`${path}/targets/${index}/dataSourceId`);
    }
  }
  if (!entry.selected) {
    if (
      entry.valueState !== 'not-selected' ||
      own(entry, 'defaultValue') ||
      params.has(entry.parameterId)
    ) {
      fail(path);
    }
    if (entry.extractionKind === null) {
      fail(`${path}/extractionKind`);
    }
    return;
  }
  const declaration = dimensions.get(entry.parameterId);
  if (!declaration) {
    fail(`${path}/parameterId`);
    return;
  }
  const selected = { entry, declaration, targets, path };
  validateSummaryValue(check, selected);
  validateSummaryExtraction(check, selected);
  if (entry.targets.length > 1 && entry.sharing !== 'identical-values') {
    fail(`${path}/sharing`);
  }
}

function validateSummaryValue(
  { inline, document, fail }: SummaryCheck,
  { entry, declaration, targets, path }: SelectedParameter,
): void {
  let type: string;
  if (['time', 'timeRange'].includes(declaration.type)) {
    type = declaration.type;
  } else if (declaration.multiple === true) {
    type = 'string[]';
  } else {
    type = 'string';
  }
  if (entry.valueType !== type) {
    fail(`${path}/valueType`);
  }
  if (entry.required !== (declaration.required ?? true)) {
    fail(`${path}/required`);
  }
  if (inline && (own(declaration, 'value') || own(declaration, 'default'))) {
    fail(`${path}/valueState`);
  }
  if (!same(targets, sortedTargets(parameterTargets(document, entry.parameterId)))) {
    fail(`${path}/targets`);
  }
  validateDefaultValue(entry, declaration, path, fail);
}

function validateDefaultValue(
  entry: Value<typeof parameter>,
  declaration: ParameterDeclaration,
  path: string,
  fail: SummaryCheck['fail'],
): void {
  if (entry.valueState === 'retained') {
    if (
      !own(entry, 'defaultValue') ||
      !own(declaration, 'default') ||
      !same(entry.defaultValue, declaration.default)
    ) {
      fail(`${path}/defaultValue`);
    }
    return;
  }
  if (entry.valueState !== 'missing' || own(entry, 'defaultValue') || own(declaration, 'default')) {
    fail(`${path}/valueState`);
  }
}

function validateExistingParameterExtraction(
  { source, dimensions, sourceParams, fail }: SummaryCheck,
  { entry, declaration, targets, path }: SelectedParameter,
): void {
  if (!source) {
    fail(path, 'SOURCE_REQUIRED');
    return;
  }
  if (
    !dimensions.has(entry.parameterId) ||
    !same(sourceParams.get(entry.parameterId), declaration) ||
    !same(
      sortedTargets(parameterTargets(source.document as PublicationDocument, entry.parameterId)),
      targets,
    )
  ) {
    fail(path, 'EXISTING_PARAMETER_CHANGED');
  }
}

function validateSummaryExtraction(checkCtx: SummaryCheck, selected: SelectedParameter): void {
  const { retainDimensionValues, fail } = checkCtx;
  const { entry, declaration, path } = selected;
  if (entry.extractionKind === null) {
    validateExistingParameterExtraction(checkCtx, selected);
    return;
  }
  const dimensionKind = declaration.multiple === true ? 'dimension-in' : 'dimension-eq';
  if (entry.extractionKind !== (declaration.type === 'timeRange' ? 'time-range' : dimensionKind)) {
    fail(`${path}/extractionKind`);
  }
  if (!entry.targets.length) {
    fail(`${path}/targets`);
  }
  if (!retainDimensionValues && entry.valueState === 'retained') {
    fail(`${path}/valueState`);
  }
}

function isCandidateSourceMismatch(
  source: VerifiedSource | null,
  expectedRef: DraftRef,
  validatePage: (value: unknown) => boolean,
): boolean {
  if (!source) {
    return false;
  }
  if (!same(source.ref, expectedRef) || source.document.id !== source.ref.pageId) {
    return true;
  }
  return !validatePage(source.document);
}

function hasInlineParameters(
  document: PublicationDocument,
  params: Map<string, ParameterDeclaration>,
): boolean {
  return (
    [...params.values()].some((p): boolean => p.type === 'timeRange' || own(p, 'value')) ||
    Object.values(document.dataSources ?? {}).some((ds): boolean | undefined => {
      const filter = ds.source?.query?.body?.dsl_list?.[0]?.filter;
      return (
        filter?.time?.param !== undefined ||
        filter?.dims?.some((d): boolean => d.dim_value_list?.param !== undefined)
      );
    })
  );
}

function validateCandidateResultReferences(
  document: PublicationDocument,
  value: Candidate,
  summaries: Map<string, ParameterSummary>,
  fail: (path: string, code?: string) => number,
): void {
  if (new Set(value.affectedDataSources).size !== value.affectedDataSources.length) {
    fail('/affectedDataSources');
  }
  for (const [index, id] of value.affectedDataSources.entries()) {
    if (document.dataSources[id]?.source?.type !== 'query') {
      fail(`/affectedDataSources/${index}`);
    }
  }
  if (
    value.validation.valid !==
    !value.validation.issues.some((entry): boolean => entry.severity === 'blocking')
  ) {
    fail('/validation/valid');
  }
  for (const [index, entry] of value.validation.issues.entries()) {
    if (entry.parameterId && !summaries.has(entry.parameterId)) {
      fail(`/validation/issues/${index}/parameterId`);
    }
  }
  for (const [index, entry] of value.diff.entries()) {
    if (entry.parameterId && !summaries.has(entry.parameterId)) {
      fail(`/diff/${index}/parameterId`);
    }
  }
}

function validatePreservedCandidateParameters(
  params: Map<string, ParameterDeclaration>,
  sourceParams: Map<string, ParameterDeclaration>,
  inline: boolean,
  fail: (path: string, code?: string) => number,
): void {
  const preserved = (param: ParameterDeclaration): boolean =>
    inline ? !['dimension', 'time', 'timeRange'].includes(param.type) : param.type !== 'dimension';
  const existing = [...sourceParams].filter(([, param]): boolean => preserved(param));
  const retained = [...params].filter(([, param]): boolean => preserved(param));
  const byId = ([left]: [string, unknown], [right]: [string, unknown]): number => {
    if (left < right) {
      return -1;
    }
    return left > right ? 1 : 0;
  };
  if (!same(existing.sort(byId), retained.sort(byId))) {
    fail('/document/params', 'NON_DIMENSION_PARAMETER_CHANGED');
  }
}

/** Structural/relational checks only. This cannot authenticate a source, review or extraction. */
export function validateCandidateRelations(
  value: Candidate,
  context: CandidateContext,
): ContractIssue[] {
  const errors: ContractIssue[] = [];
  const fail = (path: string, code = 'CANDIDATE_MISMATCH'): number => errors.push({ code, path });
  if (!context.validatePage(value.document)) {
    return issue('/document', 'PAGE_INVALID');
  }
  const document = value.document as PublicationDocument;
  if (document.id !== value.ref.source.pageId) {
    fail('/ref/source/pageId');
  }
  const params = new Map<string, ParameterDeclaration>(
    declarations(document).map((param): [string, ParameterDeclaration] => [param.id, param]),
  );
  const inline = hasInlineParameters(document, params);
  const dimensions = new Map(
    [...params].filter(
      ([, param]): boolean =>
        param.type === 'dimension' || (inline && ['time', 'timeRange'].includes(param.type)),
    ),
  );
  if (
    inline &&
    (value.retainDimensionValues ||
      Object.values(document.dataSources ?? {}).some(
        (ds): boolean => ds.source.type === 'query' && own(ds.source, 'initial'),
      ))
  ) {
    fail('/document');
  }
  const summaries = new Map<string, ParameterSummary>();
  const source = context.source;
  if (isCandidateSourceMismatch(source ?? null, value.ref.source, context.validatePage)) {
    fail('/ref/source', 'SOURCE_MISMATCH');
  }
  const sourceParams = new Map<string, ParameterDeclaration>(
    declarations(source?.document ?? {}).map((param): [string, ParameterDeclaration] => [
      param.id,
      param,
    ]),
  );
  const check: SummaryCheck = {
    document,
    params,
    dimensions,
    inline,
    source,
    sourceParams,
    retainDimensionValues: value.retainDimensionValues,
    summaries,
    fail,
  };
  for (const [index, entry] of value.parameterSummary.entries()) {
    validateSummary(check, entry, `/parameterSummary/${index}`);
  }
  for (const id of dimensions.keys()) {
    if (!summaries.get(id)?.selected) {
      fail('/parameterSummary');
    }
  }
  validateCandidateResultReferences(document, value, summaries, fail);
  if (source) {
    validatePreservedCandidateParameters(params, sourceParams, inline, fail);
  }
  return errors;
}

/** No current time check: proof authenticity/expiry and publication authorization belong to trusted ports. */
export function validateConfirmationRelations(
  value: Confirmation,
  reviewCandidate: Candidate,
  identity: { actorId: string; workspaceId: string },
): ContractIssue[] {
  const errors: ContractIssue[] = [];
  const fail = (path: string): number => errors.push({ code: 'CONFIRMATION_MISMATCH', path });
  if (value.actorId !== identity.actorId || value.workspaceId !== identity.workspaceId) {
    fail('/actorId');
  }
  if (
    !same(value.candidate, reviewCandidate.ref) ||
    !same(value.source, reviewCandidate.ref.source)
  ) {
    fail('/candidate');
  }
  for (const key of [
    'retainDimensionValues',
    'contentHash',
    'canonicalization',
    'reviewHash',
    'reviewCanonicalization',
    'leaseId',
  ] as const) {
    if (!same(value[key], reviewCandidate[key])) {
      fail(`/${key}`);
    }
  }
  if (!reviewCandidate.validation.valid) {
    errors.push({ code: 'VALIDATION_BLOCKED', path: '/validation' });
  }
  return errors;
}
export function validateCorrectionsRelations(
  value: Corrections,
  reviewCandidate: Candidate,
): ContractIssue[] {
  const ids = new Set<string>();
  const known = new Set(reviewCandidate.parameterSummary.map((entry): string => entry.parameterId));
  return (value.parameterSelections ?? []).flatMap((entry, index): ContractIssue[] => {
    const invalid = ids.has(entry.parameterId) || !known.has(entry.parameterId);
    ids.add(entry.parameterId);
    return invalid ? issue(`/parameterSelections/${index}/parameterId`, 'CORRECTION_MISMATCH') : [];
  });
}
/** A matching replay is not a new authorization. verifyResult must still validate the complete original request. */
export function validateResultRelations(
  request: MutationRequest,
  result: LookupOutcome,
): ContractIssue[] {
  const errors: ContractIssue[] = [];
  const fail = (path: string): number => errors.push({ code: 'RESULT_MISMATCH', path });
  const kind = request.kind;
  if (result.operationKind !== kind || result.operationId !== request.context.operationId) {
    fail('/operationId');
  }
  if (result.status !== 'completed') {
    return errors;
  }
  if (request.kind === 'publish') {
    if (
      result.operationKind !== 'publish' ||
      !('template' in result) ||
      !same(result.template.source, request.ref.source)
    ) {
      fail('/template/source');
    }
  } else {
    if (!('candidate' in result)) {
      fail('/candidate');
      return errors;
    }
    validateCandidateResult(request, result.candidate);
  }
  function validateCandidateResult(
    operationRequest: Exclude<MutationRequest, { kind: 'publish' }>,
    reviewCandidate: Candidate,
  ): void {
    if (operationRequest.kind === 'prepare') {
      if (
        !same(reviewCandidate.ref.source, operationRequest.source) ||
        reviewCandidate.retainDimensionValues !== operationRequest.retainDimensionValues
      ) {
        fail('/candidate');
      }
    } else {
      if (
        reviewCandidate.ref.candidateId !== operationRequest.ref.candidateId ||
        reviewCandidate.ref.candidateVersion === operationRequest.ref.candidateVersion ||
        !same(reviewCandidate.ref.source, operationRequest.ref.source)
      ) {
        fail('/candidate/ref');
      }
      if (
        operationRequest.corrections.retainDimensionValues !== undefined &&
        reviewCandidate.retainDimensionValues !== operationRequest.corrections.retainDimensionValues
      ) {
        fail('/candidate/retainDimensionValues');
      }
      for (const selection of operationRequest.corrections.parameterSelections ?? []) {
        if (
          reviewCandidate.parameterSummary.find(
            (entry): boolean => entry.parameterId === selection.parameterId,
          )?.selected !== selection.selected
        ) {
          fail('/candidate/parameterSummary');
        }
      }
    }
  }
  return errors;
}
