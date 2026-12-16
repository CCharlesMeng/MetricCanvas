import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSync } from 'esbuild';
import { requiredFixture } from './fixtures/required-fixture';
import { resolveMetricCanvasPython } from '../tools/scripts/resolve-python.mjs';
import sourceFormatConformance from '../metriccanvas-authoring/contracts/authored/source-format.conformance.json';
import {
  applyFieldPresentation,
  DATA_OPERATIONS,
  DATA_SELF_TESTS,
  deriveExecutableUnits,
  ERROR_CODES,
  effectiveQuery,
  type FieldContract,
  mapSourceDescription,
  normalizeTime,
  parseDataContext,
  prepareQueryData,
  querySha256,
  runDataOperation,
  timeIssue,
  validateMappedRows,
  validatePageBuildSpec,
} from '../metriccanvas-authoring/core/data/operations';
import presentationConformance from '../metriccanvas-authoring/core/presentation/conformance.json';

const worktreeRoot = resolve(import.meta.dirname, '..');
const pythonExecutable = resolveMetricCanvasPython(worktreeRoot);
const REQUIRED_PYTHON_PACKAGES = ['jsonschema'] as const;

/** 跨语言对等验证必需的 Python 包；缺失时在执行前报出包名与修复入口。 */
function assertPythonDependencies(): void {
  for (const pkg of REQUIRED_PYTHON_PACKAGES) {
    try {
      execFileSync(pythonExecutable, ['-c', `import ${pkg}`], { stdio: 'ignore' });
    } catch {
      throw new Error(
        [
          `Python 解释器 ${pythonExecutable} 缺少依赖包 "${pkg}"。修复入口：`,
          '在 metriccanvas-authoring/tool 下创建 .venv 并执行 ',
          '`.venv/bin/python -m pip install -r requirements.lock`，',
          '或设置 METRICCANVAS_PYTHON 指向已安装依赖的解释器。',
        ].join(''),
      );
    }
  }
}

interface QueryFixture extends Record<string, unknown> {
  spec: {
    question: string;
    units: Array<{
      intent: string;
      pinnedComponent?: string;
      metrics: Array<
        | { kind: 'metric'; name: string }
        | { kind: 'formula'; label: string; expression: string; unit?: string }
      >;
      groupBy: string[];
      filters: Array<{ dimension: string; values: string[] }>;
      time: { granularity: string; start: string; end: string; providedBy: string };
    }>;
  };
  dataContext: {
    executionEnvironments: Array<{
      schemas: Array<{
        id: string;
        metrics: Array<{
          name: string;
          aliases: string[];
          additivity?: string;
          unit?: string;
          isRatio?: boolean;
        }>;
        objects: Array<{ fields: Array<Record<string, unknown>> }>;
      }>;
    }>;
  };
}
interface NormalizeFixture extends QueryFixture {
  executions: Array<{ rows: Array<Record<string, unknown>>; totalCount: number | null }>;
}
interface PreparedUnit {
  fields: Record<string, FieldContract>;
  query: {
    body: {
      dsl_list: Array<{
        output_dims: string[];
        output_metrics: unknown[];
        filter: { dims: unknown[]; time: unknown };
      }>;
    };
  };
}

function baseQueryInput(): QueryFixture {
  return structuredClone(DATA_SELF_TESTS[0].input) as QueryFixture;
}

function baseNormalizeInput(): NormalizeFixture {
  return structuredClone(DATA_SELF_TESTS[2].input) as NormalizeFixture;
}

function makeSourceDescriptor(
  effective: ReturnType<typeof effectiveQuery>,
  dataContextVersion: string,
  options: {
    logicalIds?: Record<string, string>;
    aliases?: Record<string, string>;
    overrides?: Record<string, Record<string, unknown>>;
  } = {},
): Record<string, unknown> & { fields: Array<Record<string, unknown>> } {
  const logicalIds = options.logicalIds ?? {
    区域: 'test-dimension-001',
    Tokens请求量: 'test-metric-002',
  };
  const aliases = options.aliases ?? {};
  const overrides = options.overrides ?? {};
  const mappings = Object.values(effective.fieldMappings as Record<string, FieldContract>);
  const fields = mappings.map((original): { [x: string]: unknown } => {
    const semantic = String(original.queryField);
    const entry: Record<string, unknown> = {
      semanticName: semantic,
      logicalId: logicalIds[semantic] ?? `logical-${semantic}`,
      projectionId: 'test-projection-001',
      queryField: aliases[semantic] ?? semantic,
      type: original.type,
      role: original.role,
      nullable: Boolean(original.nullable),
      scale: 'none',
      label: semantic,
    };
    if ('unit' in original && original.unit !== undefined) {
      entry.unit = original.unit;
    }
    return { ...entry, ...(overrides[semantic] ?? {}) };
  });
  return {
    formatVersion: '1.0',
    providerNamespace: 'synthetic-test-only',
    descriptorRef: 'test-descriptor',
    descriptorVersion: '1',
    querySha256: querySha256(effective),
    dataContextVersion,
    fields,
    rules: [],
    unresolved: [],
  };
}

function runPythonBatch(
  cases: ReadonlyArray<{ name: string; operation: string; input: unknown }>,
): Array<{ name: string; result: unknown }> {
  const pyScript = [
    'import json, sys',
    'from metriccanvas_authoring.data import product_operations, presentation_operations',
    'cases = json.loads(sys.stdin.read())',
    'out = []',
    'for item in cases:',
    '    op = item["operation"]',
    '    mod = presentation_operations if op == "results.normalize.v2" else product_operations',
    '    out.append({"name": item["name"], "result": mod.invoke(op, item["input"])})',
    'print(json.dumps(out, ensure_ascii=False))',
  ].join('\n');

  assertPythonDependencies();
  const raw = execFileSync(pythonExecutable, ['-c', pyScript], {
    cwd: worktreeRoot,
    env: {
      ...process.env,
      PYTHONPATH: resolve(worktreeRoot, 'metriccanvas-authoring/tool'),
      PYTHONDONTWRITEBYTECODE: '1',
    },
    input: JSON.stringify(cases),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(raw) as Array<{ name: string; result: unknown }>;
}

describe('core data operations: descriptors & self-tests', (): void => {
  it('exposes compact descriptors and passes all DATA_SELF_TESTS without mutating inputs', (): void => {
    expect(Object.keys(DATA_OPERATIONS)).toEqual(['query.prepare', 'results.normalize.v2']);
    expect(DATA_OPERATIONS['query.prepare'].sideEffects).toBe('none');
    expect(DATA_OPERATIONS['results.normalize.v2'].sideEffects).toBe('none');
    expect(DATA_OPERATIONS['query.prepare'].errorCodes).toEqual([...ERROR_CODES]);
    expect(DATA_SELF_TESTS.length).toBe(5);

    for (const vector of DATA_SELF_TESTS) {
      const snapshotBefore = structuredClone(vector);
      const receipt = runDataOperation(vector.operation, vector.input);
      expect(receipt.status).toBe(vector.expectedStatus);
      if (vector.expectedDiagnostic) {
        const codes = receipt.diagnostics.map((item): unknown => item.code);
        expect(codes).toContain(vector.expectedDiagnostic);
      }
      expect(vector).toEqual(snapshotBefore);
    }
  });

  it('rejects unknown operations and malformed outer payloads cleanly', (): void => {
    const unknown = runDataOperation('query.unknown', {});
    expect(unknown).toEqual({
      status: 'error',
      data: {},
      diagnostics: [{ code: 'OPERATION_UNSUPPORTED', path: '' }],
    });

    const missingContext = runDataOperation('query.prepare', { spec: baseQueryInput().spec });
    expect(missingContext.status).toBe('error');
    expect(missingContext.data).toEqual({});
    expect(missingContext.diagnostics[0]?.code).toBe('INPUT_INVALID');
    expect(missingContext.diagnostics[0]?.constraint).toBe('required');
  });
});

describe('core data operations: semantic resolution, formulas, aliases & filters', (): void => {
  it('resolves metric/dimension aliases, formula expressions, and compact time spellings', (): void => {
    const input = baseQueryInput();
    input.spec.units[0].metrics = [
      { kind: 'metric', name: '调用次数' },
      { kind: 'formula', label: '千次请求量', expression: 'Tokens请求量 / 1000', unit: '千次' },
    ];
    input.spec.units[0].groupBy = ['大区', '统计时间'];
    input.spec.units[0].filters = [{ dimension: '大区', values: ['华东'] }];
    input.spec.units[0].time = {
      granularity: 'M',
      start: '202601',
      end: '202606',
      providedBy: 'user',
    };

    const res = runDataOperation('query.prepare', input);
    expect(res.status).toBe('ok');
    const unit = (res.data.units as PreparedUnit[])[0];
    const dsl = unit.query.body.dsl_list[0];
    expect(dsl.output_dims).toEqual(['区域', '统计周期']);
    expect(dsl.output_metrics).toEqual([
      'Tokens请求量',
      { formula: 'Tokens请求量 / 1000', alias: '千次请求量' },
    ]);
    expect(dsl.filter.dims).toEqual([{ dim_name: '区域', dim_value_list: ['华东'] }]);
    expect(dsl.filter.time).toEqual({ period: 'month', start: '2026-01', end: '2026-06' });
    expect(unit.fields['field-2']).toEqual({
      queryField: '统计周期(month)',
      type: 'string',
      role: 'dimension',
      label: '统计周期',
      nullable: false,
    });
    expect(unit.fields['field-4']).toEqual({
      queryField: '千次请求量',
      type: 'number',
      role: 'measure',
      label: '千次请求量',
      unit: '千次',
      nullable: true,
    });
  });

  it('rejects formula units with whitespace-only question and ambiguous aliases', (): void => {
    const formulaInput = baseQueryInput();
    formulaInput.spec.question = '   ';
    formulaInput.spec.units[0].metrics = [
      { kind: 'formula', label: '均值', expression: 'Tokens请求量 / 2' },
    ];
    const formulaRes = runDataOperation('query.prepare', formulaInput);
    expect(formulaRes.status).toBe('error');
    expect(formulaRes.diagnostics[0]?.code).toBe('FORMULA_QUESTION_MISSING');

    const ambigInput = baseQueryInput();
    const metrics = ambigInput.dataContext.executionEnvironments[0].schemas[0].metrics;
    metrics[0].aliases = ['共享别名'];
    metrics.push({ ...structuredClone(metrics[0]), name: 'Tokens输出量', aliases: ['共享别名'] });
    ambigInput.spec.units[0].metrics = [{ kind: 'metric', name: '共享别名' }];
    const ambigRes = runDataOperation('query.prepare', ambigInput);
    expect(ambigRes.status).toBe('error');
    expect(ambigRes.diagnostics[0]?.code).toBe('DATA_CONTEXT_NAME_AMBIGUOUS');
    expect(ambigRes.diagnostics[0]?.candidates).toEqual(['Tokens请求量', 'Tokens输出量']);
  });

  it('distinguishes relaxed delegation warnings from strict semantic errors on filters & measures', (): void => {
    const input = baseQueryInput();
    const schema = input.dataContext.executionEnvironments[0].schemas[0];
    delete schema.metrics[0].additivity;
    schema.metrics = [];
    schema.objects[0].fields.push({
      name: 'Tokens请求量',
      type: 'number',
      roleHints: ['measure'],
      description: 'Declared measure',
      nullable: false,
      sensitive: false,
    });
    input.spec.units[0].filters = [{ dimension: '区域', values: ['华北'] }];

    const relaxed = runDataOperation('query.prepare', { ...input, strict: false });
    expect(relaxed.status).toBe('ok');
    const warningCodes = relaxed.diagnostics.map((d): unknown => d.code);
    expect(warningCodes).toContain('METRIC_CATALOG_ENTRY_MISSING');
    expect(warningCodes).toContain('METRIC_DIMENSION_COMPATIBILITY_UNKNOWN');
    expect(warningCodes).toContain('DIMENSION_VALUE_NOT_IN_DATA_CONTEXT');

    const strict = runDataOperation('query.prepare', { ...input, strict: true });
    expect(strict.status).toBe('error');
    expect(strict.diagnostics[0]?.code).toBe('METRIC_NOT_IN_DATA_CONTEXT');
  });

  it('rejects time dimensions used in dimension filters and duplicate business domains', (): void => {
    const timeFilterInput = baseQueryInput();
    timeFilterInput.spec.units[0].filters = [{ dimension: '统计周期', values: ['2026-08'] }];
    const timeFilterRes = runDataOperation('query.prepare', timeFilterInput);
    expect(timeFilterRes.status).toBe('error');
    expect(timeFilterRes.diagnostics[0]?.code).toBe('DIMENSION_NOT_IN_DATA_CONTEXT');

    const dupDomain = baseQueryInput();
    const firstSchema = dupDomain.dataContext.executionEnvironments[0].schemas[0];
    dupDomain.dataContext.executionEnvironments[0].schemas.push({
      ...structuredClone(firstSchema),
      id: 'duplicate-ops',
    });
    const dupRes = runDataOperation('query.prepare', dupDomain);
    expect(dupRes.status).toBe('error');
    expect(dupRes.diagnostics[0]?.code).toBe('DATA_CONTEXT_DOMAIN_AMBIGUOUS');
  });
});

describe('core data operations: time range & spec closed-set validation', (): void => {
  it('validates leap years, calendar bounds, reversed ranges, and closed sets', (): void => {
    expect(normalizeTime({ granularity: 'day', start: '20240229', end: '2024-03-01' })).toEqual({
      granularity: 'day',
      start: '2024-02-29',
      end: '2024-03-01',
    });
    expect(
      timeIssue({ granularity: 'day', start: '2026-02-29', end: '2026-03-01' }, '/units/0/time'),
    ).toEqual({ code: 'TIME_VALUE_CALENDAR_INVALID', path: '/units/0/time/start' });
    expect(
      timeIssue({ granularity: 'quarter', start: '2026-Q1', end: '2026-Q2' }, '/units/0/time'),
    ).toEqual({ code: 'TIME_GRANULARITY_UNSUPPORTED', path: '/units/0/time/granularity' });
    expect(timeIssue({ granularity: 'year', start: '0000', end: '2026' }, '/units/0/time')).toEqual(
      { code: 'TIME_VALUE_CALENDAR_INVALID', path: '/units/0/time/start' },
    );

    const reversed = baseQueryInput();
    reversed.spec.units[0].time = {
      granularity: 'month',
      start: '2026-09',
      end: '2026-08',
      providedBy: 'user',
    };
    const revRes = runDataOperation('query.prepare', reversed);
    expect(revRes.status).toBe('error');
    expect(revRes.diagnostics[0]?.code).toBe('TIME_RANGE_REVERSED');
    expect(revRes.diagnostics[0]?.path).toBe('/units/0/time/end');

    const badClosedSet = structuredClone(baseQueryInput().spec);
    badClosedSet.units[0].intent = 'invented';
    badClosedSet.units[0].pinnedComponent = 'inventedChart';
    const specIssues = validatePageBuildSpec(badClosedSet);
    expect(specIssues.map((i): string[] => [i.code, i.path])).toEqual([
      ['PAGE_BUILD_SPEC_CLOSED_SET_ERROR', '/units/0/intent'],
      ['PAGE_BUILD_SPEC_CLOSED_SET_ERROR', '/units/0/pinnedComponent'],
    ]);
  });
});

describe('core data operations: stableFieldIds & sourceDescriptions', (): void => {
  it('allocates order-independent stableFieldIds and maps sourceDescriptions with conformance rules', (): void => {
    const inputA = baseQueryInput();
    inputA.spec.units[0].metrics.push({
      kind: 'formula',
      label: '千次请求量',
      expression: 'Tokens请求量 / 1000',
    });
    const inputB = structuredClone(inputA);
    inputB.spec.units[0].metrics.reverse();

    const resA = runDataOperation('query.prepare', { ...inputA, stableFieldIds: true });
    const resB = runDataOperation('query.prepare', { ...inputB, stableFieldIds: true });
    expect(resA.status).toBe('ok');
    expect(resB.status).toBe('ok');
    const keysA = Object.keys((resA.data.units as PreparedUnit[])[0].fields).sort();
    const keysB = Object.keys((resB.data.units as PreparedUnit[])[0].fields).sort();
    expect(keysA).toEqual(keysB);
    expect(keysA.every((k): boolean => k.startsWith('result-field-identity-'))).toBe(true);

    const missingDesc = runDataOperation('query.prepare', {
      ...baseQueryInput(),
      requireSourceDescription: true,
    });
    expect(missingDesc.status).toBe('error');
    expect(missingDesc.diagnostics[0]?.code).toBe('SOURCE_DESCRIPTION_UNAVAILABLE');

    const context = requiredFixture(parseDataContext(baseQueryInput().dataContext).context, 'data context');
    const unit = deriveExecutableUnits(baseQueryInput().spec, context)[0];
    const baseDesc = makeSourceDescriptor(effectiveQuery(unit), context.version);

    for (const item of sourceFormatConformance.cases) {
      const candidate = structuredClone(baseDesc);
      candidate.fields[1] = {
        ...candidate.fields[1],
        scale: item.scale,
        defaultFormat: item.format,
      };
      if (item.accepted) {
        const mapped = mapSourceDescription(unit, candidate, context.version);
        expect(Object.values(mapped.fields)[1]?.defaultFormat).toBe(item.format);
      } else {
        expect((): ReturnType<typeof mapSourceDescription> => mapSourceDescription(unit, candidate, context.version)).toThrow();
      }
    }
  });

  it('disambiguates colliding normalized ASCII names and promotes CNY money fields', (): void => {
    const base = baseQueryInput();
    const prepared = prepareQueryData(base.spec, base.dataContext);
    const unit = prepared.units[0];
    const descriptor = makeSourceDescriptor(effectiveQuery(unit), requiredFixture(prepared.dataContextVersion, 'dataContextVersion'), {
      aliases: { 区域: 'total_amount', Tokens请求量: 'total-amount' },
      overrides: {
        Tokens请求量: { type: 'money', currency: 'CNY', scale: 'currency-base' },
      },
    });

    const res = runDataOperation('query.prepare', {
      ...base,
      sourceDescriptions: [descriptor],
      requireSourceDescription: true,
    });
    expect(res.status).toBe('ok');
    const fields = (res.data.units as PreparedUnit[])[0].fields;
    expect(Object.keys(fields).sort()).toEqual([
      'result-field-total-amount-test-dimension-001',
      'result-field-total-amount-test-metric-002',
    ]);
    expect(fields['result-field-total-amount-test-metric-002'].type).toBe('money');
  });
});

describe('core data operations: results.normalize.v2 presentation & row contracts', (): void => {
  it('matches all shared authoring presentation conformance vectors and precision/conflict warnings', (): void => {
    const base = baseQueryInput();
    const prepared = prepareQueryData(base.spec, base.dataContext);
    const templateUnit = prepared.units[0];

    for (const vector of presentationConformance) {
      const field: FieldContract = {
        queryField: 'amount',
        type: 'number',
        role: 'measure',
        unit: vector.unit,
      };
      if ('explicitFormat' in vector && vector.explicitFormat) {
        field.defaultFormat = vector.explicitFormat;
      }
      const unit = { ...templateUnit, fields: { amount: field } };
      const execution = {
        rows: vector.rows.map((v): { amount: number } => ({ amount: v })),
        totalCount: vector.totalCount,
        capturedAt: null,
      };
      const presented = applyFieldPresentation(unit, execution, null, { profile: 'authoring' });
      expect(presented.fields.amount?.defaultFormat).toBe(vector.expectedFormat);
    }

    const tinyPctUnit = {
      ...templateUnit,
      fields: {
        rate: { queryField: 'rate', type: 'number', role: 'measure', unit: '%' },
      },
    };
    const pctWarnings: Array<Record<string, unknown>> = [];
    const pctPresented = applyFieldPresentation(
      tinyPctUnit,
      { rows: [{ rate: 0.0001 }], totalCount: 1, capturedAt: null },
      null,
      { warnings: pctWarnings, profile: 'authoring' },
    );
    expect(pctPresented.fields.rate?.defaultFormat).toBe('percent-2');
    expect(pctWarnings[0]?.code).toBe('PRESENTATION_PRECISION_LIMIT');

    const conflictWarnings: Array<Record<string, unknown>> = [];
    const conflictUnit = {
      ...templateUnit,
      fields: {
        amt: {
          queryField: 'amt',
          type: 'number',
          role: 'measure',
          unit: '元',
          defaultFormat: 'compact-million-1',
        },
      },
    };
    const conflictPresented = applyFieldPresentation(
      conflictUnit,
      { rows: [{ amt: 1e12 }], totalCount: 1, capturedAt: null },
      {
        fields: [{ queryField: 'amt', scale: 'currency-base', defaultFormat: 'compact-million-1' }],
      },
      { warnings: conflictWarnings, profile: 'authoring' },
    );
    expect(conflictPresented.fields.amt?.defaultFormat).toBe('compact-yi-1');
    expect(conflictWarnings[0]?.code).toBe('PRESENTATION_FORMAT_ADJUSTED');
  });

  it('enforces strict row mapping, nullability, finite numbers, and date vs datetime contracts', (): void => {
    const missingExec = runDataOperation('results.normalize.v2', {
      ...baseQueryInput(),
      executions: [],
    });
    expect(missingExec.status).toBe('error');
    expect(missingExec.diagnostics[0]?.code).toBe('RESULT_EVIDENCE_MISSING');

    const badCol = baseNormalizeInput();
    badCol.executions[0].rows = [{ wrong: 1 }];
    const badColRes = runDataOperation('results.normalize.v2', badCol);
    expect(badColRes.status).toBe('error');
    expect(badColRes.diagnostics[0]?.code).toBe('SOURCE_ROW_MAPPING_MISSING');
    expect(badColRes.diagnostics[0]?.stage).toBe('presentation');

    const badNull = baseNormalizeInput();
    badNull.executions[0].rows = [{ 区域: '华东', Tokens请求量: null }];
    expect(runDataOperation('results.normalize.v2', badNull).diagnostics[0]?.code).toBe(
      'SOURCE_ROW_TYPE_MISMATCH',
    );

    expect((): void =>
      validateMappedRows(
        { d: { queryField: 'd', type: 'date', role: 'dimension', nullable: false } },
        [{ d: '2026-09-03T08:00:00Z' }],
      ),
    ).toThrow('SOURCE_ROW_TYPE_MISMATCH');

    expect((): void =>
      validateMappedRows(
        { dt: { queryField: 'dt', type: 'datetime', role: 'dimension', nullable: false } },
        [{ dt: '2026-09-03' }],
      ),
    ).toThrow('SOURCE_ROW_TYPE_MISMATCH');

    expect(
      validateMappedRows(
        { dt: { queryField: 'dt', type: 'datetime', role: 'dimension', nullable: false } },
        [{ dt: '2026-09-03T08:00:00Z' }],
      ),
    ).toBeUndefined();
  });
});

function buildParityCases(): Array<{ name: string; operation: string; input: unknown }> {
  const cases: Array<{ name: string; operation: string; input: unknown }> = DATA_SELF_TESTS.slice(
    0,
    3,
  ).map((vec, idx): { name: string; operation: typeof vec.operation; input: typeof vec.input } => ({
    name: `self-test-${idx}-${vec.operation}`,
    operation: vec.operation,
    input: structuredClone(vec.input),
  }));

  const tokensNormalize = baseNormalizeInput();
  tokensNormalize.dataContext.executionEnvironments[0].schemas[0].metrics[0].unit = 'Tokens';
  tokensNormalize.executions[0].rows = [
    { 区域: '华东', Tokens请求量: 2_500_000 },
    { 区域: '华南', Tokens请求量: 8_100_000 },
  ];
  cases.push({
    name: 'normalize-v2-tokens-million',
    operation: 'results.normalize.v2',
    input: tokensNormalize,
  });

  const truncatedNormalize = structuredClone(tokensNormalize);
  truncatedNormalize.executions[0].totalCount = 10;
  cases.push({
    name: 'normalize-v2-truncated-coverage',
    operation: 'results.normalize.v2',
    input: truncatedNormalize,
  });

  const formulaAliases = baseQueryInput();
  formulaAliases.spec.units[0].metrics = [
    { kind: 'metric', name: '调用次数' },
    { kind: 'formula', label: '万次请求', expression: 'Tokens请求量 / 10000', unit: '万次' },
  ];
  formulaAliases.spec.units[0].filters = [{ dimension: '大区', values: ['华北'] }];
  formulaAliases.spec.units[0].time = {
    granularity: 'M',
    start: '202601',
    end: '202608',
    providedBy: 'user',
  };
  delete formulaAliases.dataContext.executionEnvironments[0].schemas[0].metrics[0].isRatio;
  cases.push({
    name: 'prepare-formula-alias-governance-warning',
    operation: 'query.prepare',
    input: formulaAliases,
  });

  cases.push({
    name: 'prepare-stable-field-ids',
    operation: 'query.prepare',
    input: { ...structuredClone(formulaAliases), stableFieldIds: true },
  });

  const base = baseQueryInput();
  const prepared = prepareQueryData(base.spec, base.dataContext);
  const desc = makeSourceDescriptor(
    effectiveQuery(prepared.units[0]),
    requiredFixture(prepared.dataContextVersion, 'dataContextVersion'),
    {
      aliases: { 区域: 'region_code', Tokens请求量: 'token_calls' },
      overrides: { Tokens请求量: { unit: '%', scale: 'percent', defaultFormat: 'number-2' } },
    },
  );
  cases.push({
    name: 'normalize-v2-descriptor-percent-conflict-and-precision',
    operation: 'results.normalize.v2',
    input: {
      ...base,
      sourceDescriptions: [desc],
      requireSourceDescription: true,
      executions: [
        {
          rows: [{ region_code: '华东', token_calls: 0.0001 }],
          totalCount: 1,
          capturedAt: '2026-09-02T00:00:01.000Z',
        },
      ],
    },
  });

  const badCalendar = baseQueryInput();
  badCalendar.spec.units[0].time.start = '2026-13';
  cases.push({ name: 'error-calendar-invalid', operation: 'query.prepare', input: badCalendar });

  const badRow = baseNormalizeInput();
  badRow.executions[0].rows = [{ 区域: '华东', Tokens请求量: true }];
  cases.push({ name: 'error-row-type-mismatch', operation: 'results.normalize.v2', input: badRow });

  return cases;
}

describe('core data operations: exact JSON parity with Python & esbuild standalone closure', (): void => {
  it('produces byte-identical JSON receipts to the Python reference implementation', (): void => {
    const cases = buildParityCases();
    const pythonResults = runPythonBatch(cases);
    expect(pythonResults.length).toBe(cases.length);

    for (let i = 0; i < cases.length; i++) {
      const testCase = cases[i];
      const pyReceipt = pythonResults[i].result;
      const tsReceipt = runDataOperation(testCase.operation, structuredClone(testCase.input));
      expect(tsReceipt, `parity mismatch on ${testCase.name}`).toEqual(pyReceipt);
    }

    // Relay 1.0.2 pure-JS upgrades: inner time-pattern diagnostic enrichment beyond legacy Python
    const badPrecision = baseQueryInput();
    badPrecision.spec.units[0].time.start = '2026-08-01';
    const tsBadTime = runDataOperation('query.prepare', badPrecision);
    expect(tsBadTime.status).toBe('error');
    expect(tsBadTime.diagnostics[0]?.code).toBe('INPUT_INVALID');
    expect(tsBadTime.diagnostics[0]?.path).toBe('/spec/units/0/time/start');
    expect(String(tsBadTime.diagnostics[0]?.hint ?? '')).toContain('schemas');
  });

  it('bundles cleanly with esbuild for Node 22+ with zero runtime fs reads', (): void => {
    const built = buildSync({
      entryPoints: [resolve(worktreeRoot, 'metriccanvas-authoring/core/data/operations.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      write: false,
    });
    expect(built.outputFiles.length).toBe(1);
    const bundledCode = built.outputFiles[0].text;
    expect(bundledCode.includes('readFileSync')).toBe(false);
    expect(bundledCode.includes('node:fs')).toBe(false);
  });
});
