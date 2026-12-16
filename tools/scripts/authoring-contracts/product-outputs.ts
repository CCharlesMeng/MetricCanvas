import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildPublicationSchema } from '../../../metriccanvas-authoring/contracts/authored/publication-contract.ts';
import {
  applyPageParamSelection,
  extractPageParams,
  resolvePageParams,
} from '../../../packages/page/src/index.ts';
import {
  componentCatalog,
  ERROR_TYPES,
  normalizePageDocument,
  pageAuthoringSchema,
  pageSchema,
  QUERY_ERROR_CODES,
  validate,
  versionPolicy,
} from '../../../packages/page/src/internal.ts';
import { arrayAt, type Doc, queryAt, recordAt, recordsAt } from '../conformance-vectors/shared.ts';
import { appendIocComponentFixtures, featureConformancePages } from '../conformance-vectors/page-sources';
import { type InvariantDefinition, invariants } from '../page-conformance-vectors.ts';
import { pageFilesById } from '../page-files.mjs';
import { buildPageReference } from '../page-reference.ts';
import { queryResultCases } from '../conformance-vectors/query-results.ts';
import {
  authoringContractRoot,
  interfaceCopyRelative,
  json,
  legacyContract,
  manifestFiles,
  type OutputMap,
  productContractVersion,
  repoRoot,
  sha256,
} from './shared';

interface ConformanceCaseItem {
  name: string;
  input: unknown;
  expected: unknown;
}

interface PageConformanceVector {
  case: string;
  invariant: string;
  input: unknown;
  expected: unknown;
}

interface PageConformanceCoverage {
  invariants: Array<{
    id: string;
    description: string;
    valid: string[];
    invalid: string[];
  }>;
}

interface NormalizedCase<Input> {
  name: string;
  input: Input;
  expected: ReturnType<typeof normalizePageDocument>;
}

function buildCaseSeries(
  template: unknown,
  specs: ReadonlyArray<readonly [string, (page: Doc) => void]>,
): ConformanceCaseItem[] {
  return specs.map(([name, change]): NormalizedCase<unknown> => {
    const input = structuredClone(template);
    change(recordAt(input));
    return { name, input, expected: normalizePageDocument(input) };
  });
}

async function addStaticProductOutputs(outputs: OutputMap): Promise<void> {
  outputs.set(
    'data-context/rest-services-dataset-detail.yaml',
    await readFile(path.join(repoRoot, 'service/dataset-detail-java.yaml'), 'utf8'),
  );
  outputs.set('page/schema.json', json(pageSchema));
  outputs.set('page/schema.authoring.json', json(pageAuthoringSchema));
  outputs.set('authoring/publication.schema.json', json(buildPublicationSchema(pageSchema)));
  outputs.set(
    'authoring/publication-conformance.json',
    await readFile(
      path.join(authoringContractRoot, 'authored/publication-conformance.json'),
      'utf8',
    ),
  );
  outputs.set('page/component-catalog.json', json(componentCatalog));
  await addMapRegions(outputs);
  outputs.set('query/error-codes.json', json({ codes: QUERY_ERROR_CODES }));
  outputs.set('page/error-types.json', json({ types: ERROR_TYPES }));
  outputs.set(
    'data-context/schema.json',
    await readFile(path.join(repoRoot, 'docs/schema-metadata.schema.json'), 'utf8'),
  );
}

async function addMapRegions(outputs: OutputMap): Promise<void> {
  const maps: Record<string, { regions: string[]; source: { file: string; sha256: string } }> = Object.create(null);
  for (const name of ['china', 'world']) {
    const file = `packages/engine/widgets/src/components/map-chart/maps/${name}.json`;
    const content = await readFile(path.join(repoRoot, file), 'utf8');
    const geo = JSON.parse(content) as { features: Array<{ properties: { name?: unknown } }> };
    const regions = [
      ...new Set(
        geo.features
          .map((feature): unknown => feature.properties.name)
          .filter((region): region is string => typeof region === 'string' && region.length > 0),
      ),
    ].sort();
    if (!regions.length) {
      throw new Error(`底图 ${name} 缺少区域名称`);
    }
    maps[name] = { regions, source: { file, sha256: sha256(content) } };
  }
  outputs.set('page/map-regions.json', json({ contractVersion: '1', maps }));
}

async function loadValidatedFixtures(outputs: OutputMap): Promise<Map<string, unknown>> {
  const validFixtureRoot = path.join(repoRoot, 'packages/page/fixtures/contract-valid');
  const fixtures = new Map<string, unknown>();
  for (const fileName of (await readdir(validFixtureRoot)).sort()) {
    if (!fileName.endsWith('.json')) {
      continue;
    }
    const content = await readFile(path.join(validFixtureRoot, fileName), 'utf8');
    const document: unknown = JSON.parse(content);
    const errors = validate(document);
    if (errors.length > 0) {
      throw new Error(`合法样例 ${fileName} 未通过校验:\n${JSON.stringify(errors, null, 2)}`);
    }
    fixtures.set(fileName.slice(0, -'.json'.length), document);
    outputs.set(`page/conformance/valid/${fileName}`, content);
  }

  // Feature pages are the single source for both browser acceptance and exported examples.
  const pageAssets = pageFilesById(path.join(repoRoot, 'pages'));
  for (const name of featureConformancePages) {
    const file = pageAssets.get(name);
    if (!file) {
      throw new Error(`缺少正例来源页面 ${name}`);
    }
    const content = await readFile(file, 'utf8');
    const document: unknown = JSON.parse(content);
    const errors = validate(document);
    if (errors.length > 0) {
      throw Error(JSON.stringify(errors));
    }
    outputs.set(`page/conformance/valid/${name}.json`, content);
    fixtures.set(name, document);
  }
  appendIocComponentFixtures(fixtures, outputs);
  return fixtures;
}

type LayoutCase = Omit<ConformanceCaseItem, 'name'>;

function buildLayoutCompatibilityCases(inlineReport: unknown): LayoutCase[] {
  const {
    layout: _currentLayout,
    layoutForm: _currentLegacyLayout,
    ...layoutBase
  } = recordAt(inlineReport);
  const versions = ['5.0', '5.4', '6.0', '6.1', '6.2', '6.3', '6.4', '6.5', '6.6', '7.0'];
  const declarations = [
    {},
    { layoutForm: 'report' },
    { layoutForm: 'dashboard' },
    { layout: 'report' },
    { layout: 'dashboard' },
    { layout: 'dashboard', layoutForm: 'dashboard' },
    { layout: 'dashboard', layoutForm: 'report' },
    { layout: 'kiosk' },
  ];
  type LayoutInput = (typeof declarations)[number] & { schemaVersion: string };
  return versions
    .flatMap((schemaVersion): NormalizedCase<LayoutInput>[] =>
      declarations.map((declaration): NormalizedCase<LayoutInput> => {
        const input = { ...layoutBase, schemaVersion, ...declaration };
        return { name: schemaVersion, input, expected: normalizePageDocument(input) };
      }),
    )
    .map(({ input, expected }): LayoutCase => ({ input, expected }));
}

function queryFilter(page: Doc, source: string): Doc {
  return recordAt(queryAt(page, source), 'body', 'dsl_list', 0, 'filter');
}

function buildGroupedParamCases(template: unknown): ConformanceCaseItem[] {
  return buildCaseSeries(template, [
    ['range-and-derived', (): void => {}],
    [
      'unfilled-template',
      (p): void => {
        delete recordAt(p, 'params', 'query', 'dimensions', 0).dim_value_list;
        for (const t of recordsAt(p, 'params', 'query', 'times')) {
          delete t.start;
          delete t.end;
        }
      },
    ],
    [
      'old-version',
      (p): void => {
        p.schemaVersion = '6.5';
      },
    ],
    [
      'duplicate-id',
      (p): void => {
        recordAt(p, 'params', 'query', 'times', 0).id = 'region';
      },
    ],
    [
      'legacy-flat-groups',
      (p): void => {
        p.params = {
          dimensions: recordAt(p, 'params', 'query').dimensions,
          times: recordAt(p, 'params', 'query').times,
        };
      },
    ],
    [
      'partial-range',
      (p): void => {
        delete recordAt(p, 'params', 'query', 'times', 0).end;
      },
    ],
    [
      'reversed-range',
      (p): void => {
        recordAt(p, 'params', 'query', 'times', 0).start = '2027-01';
      },
    ],
    [
      'invalid-calendar',
      (p): void => {
        recordAt(p, 'params', 'query', 'times', 0).start = '2026-13';
      },
    ],
    [
      'duplicate-dim-values',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).dim_value_list = ['A', 'A'];
      },
    ],
    [
      'dimension-mismatch',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).dim_name = 'other';
      },
    ],
    [
      'retired-endpoint-form',
      (p): void => {
        queryFilter(p, 'current').time = {
          period: 'month',
          is_aggregate: true,
          start: { param: 'report-period', part: 'start' },
          end: { param: 'report-period', part: 'end' },
        };
      },
    ],
    [
      'reference-with-literal-range',
      (p): void => {
        recordAt(queryFilter(p, 'current'), 'time').start = '2026-01';
      },
    ],
    [
      'window-precision-mismatch',
      (p): void => {
        recordAt(queryFilter(p, 'rolling'), 'time').window = {
          kind: 'lastN',
          unit: 'day',
          n: 7,
        };
      },
    ],
    [
      'window-on-range',
      (p): void => {
        recordAt(queryFilter(p, 'rolling'), 'time').param = 'report-period';
      },
    ],
    [
      'display-input-in-query',
      (p): void => {
        recordAt(p, 'params').display = [{ id: 'note', type: 'string', value: '中国地区部' }];
        recordAt(queryFilter(p, 'current'), 'dims', 0).dim_value_list = {
          param: 'note',
        };
      },
    ],
    [
      'uncontrolled-reference',
      (p): void => {
        recordAt(queryAt(p, 'current'), 'body', 'dsl_list', 0).output_dims = [{ param: 'region' }];
      },
    ],
    [
      'filter-conflict',
      (p): void => {
        queryAt(p, 'current').filterBindings = {
          other: { target: 'time' },
        };
      },
    ],
  ]);
}

function buildParameterBindingCases(template: unknown): ConformanceCaseItem[] {
  return buildCaseSeries(template, [
    ['multiple-partial-sharing', (): void => {}],
    [
      'single-dimension',
      (p): void => {
        recordAt(p, 'params', 0).multiple = false;
        recordAt(p, 'params', 0).default = 'APAC';
      },
    ],
    [
      'required-no-default',
      (p): void => {
        delete recordAt(p, 'params', 0).default;
      },
    ],
    [
      'old-version-floor',
      (p): void => {
        p.schemaVersion = '6.1';
      },
    ],
    [
      'wrong-default-shape',
      (p): void => {
        recordAt(p, 'params', 0).default = 'APAC';
      },
    ],
    [
      'duplicate-default',
      (p): void => {
        recordAt(p, 'params', 0).default = ['APAC', 'APAC'];
      },
    ],
    [
      'filter-two-defaults',
      (p): void => {
        recordAt(p, 'filters', 0).default = ['EU'];
      },
    ],
    [
      'unknown-initial-param',
      (p): void => {
        recordAt(p, 'filters', 0).initialParam = 'unknown';
      },
    ],
    [
      'query-two-defaults',
      (p): void => {
        queryFilter(p, 'sales').dims = [{ dim_name: 'region', dim_value_list: ['EU'] }];
      },
    ],
    [
      'mismatched-filter-target',
      (p): void => {
        recordAt(queryAt(p, 'sales'), 'paramBindings', 'regions').queryField = 'different';
      },
    ],
    [
      'duplicate-target',
      (p): void => {
        recordAt(queryAt(p, 'shared'), 'paramBindings', 'segment').queryField = 'region';
      },
    ],
    [
      'scalar-query-binding',
      (p): void => {
        recordAt(p, 'params', 1).type = 'string';
      },
    ],
    [
      'unknown-query-param',
      (p): void => {
        recordAt(queryAt(p, 'shared'), 'paramBindings').unknown = {
          target: 'dimension',
          queryField: 'other',
        };
      },
    ],
  ]);
}

function convertToLegacyToDate(p: Doc): void {
  p.schemaVersion = '6.3';
  for (const source of Object.values(recordAt(p, 'dataSources'))) {
    const binding = recordAt(source, 'source', 'query', 'paramBindings', 'report-month');
    const { kind } = recordAt(binding, 'window');
    if (kind === 'yearToDate' || kind === 'monthToDate') {
      binding.window = {
        kind: 'toDate',
        unit: kind === 'yearToDate' ? 'year' : 'month',
      };
    }
  }
}

function convertToDateWindows(p: Doc): void {
  recordAt(p, 'params', 0).granularity = 'date';
  recordAt(p, 'params', 0).default = '2024-02-29';
  for (const source of Object.values(recordAt(p, 'dataSources'))) {
    recordAt(source, 'source', 'query', 'body', 'dsl_list', 0, 'filter', 'time').period = 'day';
    const window = recordAt(source, 'source', 'query', 'paramBindings', 'report-month', 'window');
    if (window.kind === 'lastN') {
      window.unit = 'day';
    }
  }
}

function buildTimeParamCases(template: unknown): ConformanceCaseItem[] {
  return buildCaseSeries(template, [
    ['month-windows', (): void => {}],
    [
      'named-window-old-version',
      (p): void => {
        p.schemaVersion = '6.3';
      },
    ],
    [
      'month-to-date',
      (p): void => {
        recordAt(queryAt(p, 'current'), 'paramBindings', 'report-month').window = {
          kind: 'monthToDate',
        };
      },
    ],
    [
      'named-window-extra-unit',
      (p): void => {
        recordAt(queryAt(p, 'current'), 'paramBindings', 'report-month').window = {
          kind: 'yearToDate',
          unit: 'year',
        };
      },
    ],
    ['legacy-to-date', convertToLegacyToDate],
    [
      'required-no-default',
      (p): void => {
        delete recordAt(p, 'params', 0).default;
      },
    ],
    ['date-windows', convertToDateWindows],
    [
      'old-version-floor',
      (p): void => {
        p.schemaVersion = '6.2';
      },
    ],
    [
      'invalid-month',
      (p): void => {
        recordAt(p, 'params', 0).default = '2026-13';
      },
    ],
    [
      'optional-time',
      (p): void => {
        recordAt(p, 'params', 0).required = false;
      },
    ],
    [
      'unknown-param',
      (p): void => {
        recordAt(p, 'params', 0).id = 'other';
      },
    ],
    [
      'scalar-time',
      (p): void => {
        recordAt(p, 'params', 0).type = 'string';
        delete recordAt(p, 'params', 0).granularity;
      },
    ],
    [
      'duplicate-time',
      (p): void => {
        arrayAt(p, 'params').push({ ...recordAt(p, 'params', 0), id: 'other' });
        recordAt(queryAt(p, 'current'), 'paramBindings').other = {
          target: 'time',
          window: { kind: 'period', unit: 'month' },
        };
      },
    ],
    [
      'static-boundary',
      (p): void => {
        recordAt(queryFilter(p, 'current'), 'time').start = '2026-01';
      },
    ],
    [
      'missing-period',
      (p): void => {
        delete queryFilter(p, 'current').time;
      },
    ],
    [
      'wrong-period',
      (p): void => {
        recordAt(queryFilter(p, 'current'), 'time').period = 'day';
      },
    ],
    [
      'wrong-window-unit',
      (p): void => {
        recordAt(queryAt(p, 'current'), 'paramBindings', 'report-month', 'window').unit = 'day';
      },
    ],
    [
      'window-out-of-range',
      (p): void => {
        recordAt(p, 'params', 0).default = '0001-01';
      },
    ],
    [
      'filter-conflict',
      (p): void => {
        p.filters = [{ id: 'date-filter', type: 'timeRange' }];
        queryAt(p, 'current').filterBindings = {
          'date-filter': { target: 'time' },
        };
      },
    ],
  ]);
}

function setInlineAnchorWindow(p: Doc): void {
  arrayAt(p, 'params', 'query', 'times')[0] = {
    id: 'report-period',
    granularity: 'month',
    start: '2026-03',
    end: '2026-03',
  };
  recordAt(queryFilter(p, 'tokens'), 'time').window = {
    kind: 'lastN',
    unit: 'month',
    n: 12,
  };
}

function buildInlineParamCases(template: unknown): ConformanceCaseItem[] {
  return buildCaseSeries(template, [
    ['unfilled-template', (): void => {}],
    [
      'filled-range',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).dim_value_list = ['中国区'];
        recordAt(p, 'params', 'query', 'times', 0).start = '2026-01';
        recordAt(p, 'params', 'query', 'times', 0).end = '2026-06';
      },
    ],
    [
      'old-version',
      (p): void => {
        p.schemaVersion = '6.4';
      },
    ],
    [
      'optional-query-input',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).required = false;
      },
    ],
    [
      'value-default-conflict',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).default = '全球';
      },
    ],
    [
      'duplicate-values',
      (p): void => {
        recordAt(p, 'params', 'query', 'dimensions', 0).dim_value_list = ['中国区', '中国区'];
      },
    ],
    [
      'invalid-day',
      (p): void => {
        recordAt(p, 'params', 'query', 'times', 0).granularity = 'date';
        recordAt(p, 'params', 'query', 'times', 0).start = '2026-02-29';
        recordAt(p, 'params', 'query', 'times', 0).end = '2026-03-01';
      },
    ],
    [
      'reversed-range',
      (p): void => {
        recordAt(p, 'params', 'query', 'times', 0).start = '2026-06';
        recordAt(p, 'params', 'query', 'times', 0).end = '2026-01';
      },
    ],
    [
      'uncontrolled-reference',
      (p): void => {
        recordAt(queryAt(p, 'tokens'), 'body', 'dsl_list', 0).output_metrics = [
          { param: 'region' },
        ];
      },
    ],
    [
      'wrong-reference-key',
      (p): void => {
        recordAt(queryFilter(p, 'tokens'), 'dims', 0).dim_value_list = {
          param: 'report_period',
        };
      },
    ],
    [
      'extra-reference-key',
      (p): void => {
        recordAt(queryFilter(p, 'tokens'), 'dims', 0, 'dim_value_list').extra = 1;
      },
    ],
    [
      'mixed-time-endpoints',
      (p): void => {
        recordAt(queryFilter(p, 'tokens'), 'time').end = '2026-06';
      },
    ],
    [
      'mixed-binding-model',
      (p): void => {
        queryAt(p, 'tokens').paramBindings = {
          region: { target: 'dimension', queryField: 'other' },
        };
      },
    ],
    ['anchor-window', setInlineAnchorWindow],
    [
      'mismatched-windows',
      (p): void => {
        setInlineAnchorWindow(p);
        recordAt(queryFilter(p, 'tokens'), 'time').end = {
          param: 'report-period',
          part: 'end',
          window: { kind: 'lastN', unit: 'month', n: 6 },
        };
      },
    ],
  ]);
}

async function buildParameterExtractionOutput(): Promise<string> {
  const tokensInput: unknown = JSON.parse(
    await readFile(
      path.join(
        repoRoot,
        'packages/page/fixtures/parameter-extraction/tokens-parameter-source.json',
      ),
      'utf8',
    ),
  );
  const extractionContext = {
    baseline: 'tokens-local-verified-fixture',
    timeIdentities: Object.fromEntries(
      Object.keys(recordAt(tokensInput, 'dataSources')).map((id): [string, string] => [
        id,
        'tokens-report-period',
      ]),
    ),
    dimensionIdentities: Object.fromEntries(
      Object.keys(recordAt(tokensInput, 'dataSources')).map((id): [string, { 区域: string }] => [
        id,
        { 区域: 'region' },
      ]),
    ),
  };
  const extraction = extractPageParams(tokensInput, extractionContext);
  if (!extraction.ok) {
    throw Error(JSON.stringify(extraction.issues));
  }
  const selection = extraction.candidates.map((candidate): string => candidate.id);
  const selected = applyPageParamSelection(extraction, selection);
  if (!selected.ok) {
    throw Error(JSON.stringify(selected.issues));
  }
  const resolved = resolvePageParams(selected.document, selected.originalValues);
  if (!resolved.ok) {
    throw Error(JSON.stringify(resolved.issues));
  }
  return json({
    input: tokensInput,
    context: extractionContext,
    candidates: extraction.candidates,
    selectedIds: selection,
    template: selected.document,
    originalValues: selected.originalValues,
    filled: resolved.document,
    execution: resolved.resolvedPage,
  });
}

function conformanceInput(
  fixtures: ReadonlyMap<string, unknown>,
  base: string,
  mutate: (document: unknown) => void,
): unknown {
  // 唯一一个没有合法基底的反例：连 schemaVersion 都没有的裸文档。
  if (base === '__missing-schema-version__') {
    return { id: 'missing-schema-version', dataSources: {}, sections: [] };
  }
  const fixture = fixtures.get(base);
  if (fixture === undefined) {
    throw new Error(`反例引用了不存在的合法样例:${base}`);
  }
  const input = structuredClone(fixture);
  mutate(input);
  return input;
}

function evaluateInvalidCase(
  vectorCase: InvariantDefinition['cases'][number],
  invariantId: string,
  fixtures: ReadonlyMap<string, unknown>,
  seenCases: Set<string>,
): PageConformanceVector {
  if (seenCases.has(vectorCase.case)) {
    throw new Error(`反例名重复:${vectorCase.case}`);
  }
  seenCases.add(vectorCase.case);
  const { mutate } = vectorCase;
  const input = conformanceInput(fixtures, vectorCase.base, (document): void =>
    mutate(recordAt(document)),
  );
  const expected = validate(input);
  if (expected.length === 0) {
    throw new Error(`反例 ${vectorCase.case} 未产生任何错误`);
  }
  if (
    !expected.some(
      (error): boolean =>
        vectorCase.expect.test(error.message) || vectorCase.expect.test(error.path),
    )
  ) {
    throw new Error(
      `反例 ${vectorCase.case} 没有命中 ${vectorCase.expect}:\n${JSON.stringify(expected, null, 2)}`,
    );
  }
  return { case: vectorCase.case, invariant: invariantId, input, expected };
}

function assertInvariantFixtures(
  definition: InvariantDefinition,
  fixtures: ReadonlyMap<string, unknown>,
  seenInvariants: Set<string>,
): void {
  if (seenInvariants.has(definition.id)) {
    throw new Error(`不变式 id 重复:${definition.id}`);
  }
  seenInvariants.add(definition.id);
  if (definition.valid.length === 0 || definition.cases.length === 0) {
    throw new Error(`不变式 ${definition.id} 必须同时有正例与反例`);
  }
  for (const fixture of definition.valid) {
    if (!fixtures.has(fixture)) {
      throw new Error(`不变式 ${definition.id} 引用了不存在的合法样例:${fixture}`);
    }
  }
}

/**
 * 页面校验 conformance：逐条不变式各有正例（行使它的合法样例）与反例（单点破坏）。
 * 反例的 expected 由 TypeScript 校验器产出，Java 在同一输入上必须逐条相同；
 * 每个反例还要命中自己声明的 expect，防止因别的原因失败而被误记为覆盖。
 */
function buildPageConformance(
  fixtures: ReadonlyMap<string, unknown>,
  definitions: readonly InvariantDefinition[],
): { vectors: PageConformanceVector[]; coverage: PageConformanceCoverage } {
  const vectors: PageConformanceVector[] = [];
  const seenCases = new Set<string>();
  const seenInvariants = new Set<string>();
  const coverage: PageConformanceCoverage = { invariants: [] };

  for (const definition of definitions) {
    assertInvariantFixtures(definition, fixtures, seenInvariants);
    for (const vectorCase of definition.cases) {
      vectors.push(evaluateInvalidCase(vectorCase, definition.id, fixtures, seenCases));
    }
    coverage.invariants.push({
      id: definition.id,
      description: definition.description,
      valid: [...definition.valid],
      invalid: definition.cases.map((vectorCase): string => vectorCase.case),
    });
  }
  return { vectors, coverage };
}

/** Build all neutral product contract, conformance, and page reference outputs. */
export async function buildProductOutputs(): Promise<OutputMap> {
  const outputs: OutputMap = new Map();
  await addStaticProductOutputs(outputs);
  const fixtures = await loadValidatedFixtures(outputs);

  outputs.set(
    'page/conformance/layout-compatibility.json',
    json({ cases: buildLayoutCompatibilityCases(fixtures.get('inline-report')) }),
  );
  outputs.set(
    'page/conformance/grouped-params.json',
    json({ cases: buildGroupedParamCases(fixtures.get('grouped-params-page')) }),
  );
  outputs.set(
    'page/conformance/param-bindings.json',
    json({ cases: buildParameterBindingCases(fixtures.get('dimension-params-page')) }),
  );
  outputs.set(
    'page/conformance/time-param-bindings.json',
    json({ cases: buildTimeParamCases(fixtures.get('time-params-page')) }),
  );
  outputs.set(
    'page/conformance/inline-params.json',
    json({ cases: buildInlineParamCases(fixtures.get('inline-params-page')) }),
  );
  outputs.set(
    'page/conformance/query-result-bindings.json',
    json({ cases: queryResultCases(fixtures.get('query-cascade-page')) }),
  );
  outputs.set('page/conformance/parameter-extraction.json', await buildParameterExtractionOutput());

  const conformance = buildPageConformance(fixtures, invariants);
  for (const vector of conformance.vectors) {
    outputs.set(`page/conformance/invalid/${vector.case}.json`, json(vector));
  }
  outputs.set('page/conformance/coverage.json', json(conformance.coverage));
  const reference = await buildPageReference(
    repoRoot,
    pageSchema,
    componentCatalog,
    outputs,
    versionPolicy.current,
  );
  for (const [file, content] of reference) {
    outputs.set(`page/reference/${file}`, content);
  }

  outputs.set(
    'manifest.json',
    json({
      productContractVersion,
      pageSchemaVersion: versionPolicy.current,
      source: 'TypeScript/Zod single-way export',
      files: manifestFiles(outputs),
    }),
  );
  return outputs;
}

/** Export frozen legacy interface specification bytes under provenance control. */
export async function buildInterfaceOutputs(): Promise<OutputMap> {
  const outputs: OutputMap = new Map();
  outputs.set(interfaceCopyRelative, await legacyContract('rest-services-page-assets.yaml'));
  return outputs;
}
