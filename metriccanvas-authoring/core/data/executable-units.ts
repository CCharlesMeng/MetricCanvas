import {
  createSemanticSurface,
  type DataContext,
  type SemanticDimension,
  type SemanticSurface,
} from './data-context';
import {
  type DqeExecutionResult,
  type ExecutableUnit,
  type FieldContract,
  type FormulaTrace,
  isRecord,
  optionalString,
  PageBuildingIssue,
  type UnitScope,
} from './types';
import {
  createValidationPolicy,
  type QueryValidationPolicy,
  SUPPORTED_PERIODS,
} from './validation-policy';

const SUPPORTED_PERIOD_SET = new Set<string>(SUPPORTED_PERIODS);
const EMPTY_AMBIGUOUS: ReadonlyMap<string, string[]> = new Map();

export function effectiveQuery(unit: ExecutableUnit): Record<string, unknown> {
  return {
    language: 'dqe',
    body: structuredClone(unit.queryBody),
    fieldMappings: structuredClone(unit.fields),
    filterValues: [],
  };
}

function candidateNames(unknown: string, names: readonly string[], limit = 5): string[] {
  const partial = names.filter((name): boolean => name.includes(unknown) || unknown.includes(name));
  return (partial.length > 0 ? partial : names).slice(0, limit);
}

function canonicalDimensionNames(surface: SemanticSurface): string[] {
  const seen = new Set<string>();
  for (const dimension of surface.dimensionsByName.values()) {
    seen.add(dimension.name);
  }
  return [...seen];
}

function canonicalMetricNames(surface: SemanticSurface): string[] {
  const seen = new Set<string>();
  for (const metric of surface.metricsByName.values()) {
    seen.add(metric.name);
  }
  return [...seen];
}

function requiredDimension(surface: SemanticSurface, name: string): SemanticDimension {
  const declaration = surface.dimension(name);
  if (!declaration) {
    throw new Error(`dimension names are checked before query derivation: ${name}`);
  }
  return declaration;
}

function filterDimensionNames(surface: SemanticSurface): string[] {
  return canonicalDimensionNames(surface).filter(
    (name): boolean => !requiredDimension(surface, name).isTime,
  );
}

function allowedGranularities(surface: SemanticSurface): string[] {
  const seen = new Set<string>();
  for (const dimension of surface.dimensionsByName.values()) {
    if (!dimension.isTime) {
      continue;
    }
    for (const granularity of dimension.granularities) {
      seen.add(granularity);
    }
  }
  return [...seen];
}

function checkSemantic(
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
  issue: PageBuildingIssue,
): void {
  if (policy.strict) {
    throw issue;
  }
  if (warnings.length < 50) {
    warnings.push({
      code: issue.code,
      path: issue.path,
      candidates: issue.candidates.slice(0, 10),
      action: 'delegated_to_dqe',
    });
  }
}

function metricAmbiguousMap(
  name: string,
  surface: SemanticSurface,
  policy: QueryValidationPolicy,
): ReadonlyMap<string, string[]> {
  if (surface.ambiguousMetrics.has(name)) {
    return surface.ambiguousMetrics;
  }
  if (!policy.strict && !surface.metric(name)) {
    return surface.ambiguousMeasures;
  }
  return EMPTY_AMBIGUOUS;
}

function checkAmbiguousSelections(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  policy: QueryValidationPolicy,
  unitIndex: number,
): void {
  const checks: Array<[string, ReadonlyMap<string, string[]>, string]> = [];
  const metrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  for (let mi = 0; mi < metrics.length; mi++) {
    const m = metrics[mi];
    if (isRecord(m) && m.kind === 'metric') {
      const name = String(m.name);
      checks.push([
        name,
        metricAmbiguousMap(name, surface, policy),
        `/units/${unitIndex}/metrics/${mi}/name`,
      ]);
    }
  }
  const groupBy: unknown[] = Array.isArray(unit.groupBy) ? unit.groupBy : [];
  for (let di = 0; di < groupBy.length; di++) {
    checks.push([
      String(groupBy[di]),
      surface.ambiguousDimensions,
      `/units/${unitIndex}/groupBy/${di}`,
    ]);
  }
  const filters: unknown[] = Array.isArray(unit.filters) ? unit.filters : [];
  for (let fi = 0; fi < filters.length; fi++) {
    const f = filters[fi];
    if (isRecord(f)) {
      checks.push([
        String(f.dimension),
        surface.ambiguousDimensions,
        `/units/${unitIndex}/filters/${fi}/dimension`,
      ]);
    }
  }
  for (const [name, ambiguous, path] of checks) {
    const candidates = ambiguous.get(name);
    if (candidates) {
      throw new PageBuildingIssue(
        'DATA_CONTEXT_NAME_AMBIGUOUS',
        path,
        'Use an exact canonical name',
        candidates.slice(0, 10),
      );
    }
  }
}

function applyDeclaredMeasureFallbacks(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
  unitIndex: number,
): SemanticSurface {
  if (policy.strict) {
    return surface;
  }
  const metrics = new Map(surface.metricsByName);
  const rawMetrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  for (const selected of rawMetrics) {
    if (!isRecord(selected) || selected.kind !== 'metric') {
      continue;
    }
    const name = String(selected.name ?? '');
    const declared = !metrics.has(name) ? surface.declaredMeasures.get(name) : undefined;
    if (!declared) {
      continue;
    }
    metrics.set(name, declared);
    metrics.set(declared.name, declared);
    warnings.push({
      code: 'METRIC_CATALOG_ENTRY_MISSING',
      path: `/units/${unitIndex}/metrics`,
      action: 'using_declared_measure_contract',
    });
  }
  return createSemanticSurface({
    businessDomain: surface.businessDomain,
    metricsByName: metrics,
    dimensionsByName: new Map(surface.dimensionsByName),
    declaredMeasures: new Map(surface.declaredMeasures),
    ambiguousMetrics: new Map(surface.ambiguousMetrics),
    ambiguousDimensions: new Map(surface.ambiguousDimensions),
    ambiguousMeasures: new Map(surface.ambiguousMeasures),
  });
}

function selectedDimensionList(unit: Record<string, unknown>): string[] {
  const groupBy = Array.isArray(unit.groupBy) ? unit.groupBy.map(String) : [];
  const filters: unknown[] = Array.isArray(unit.filters) ? unit.filters : [];
  const filterDims = filters.filter(isRecord).map((f): string => String(f.dimension));
  return [...groupBy, ...filterDims];
}

function checkSingleMetricCompatibility(
  metricName: string,
  selectedDimensions: string[],
  {
    surface,
    policy,
    warnings,
    unitIndex,
  }: {
    surface: SemanticSurface;
    policy: QueryValidationPolicy;
    warnings: Array<Record<string, unknown>>;
    unitIndex: number;
  },
): void {
  const declaration = surface.metric(metricName);
  if (!declaration) {
    return;
  }
  const resolvedSelected = selectedDimensions.flatMap((name): string[] => {
    const dim = surface.dimension(name);
    return dim ? [dim.name] : [];
  });
  const allowed = new Set(
    declaration.dimensions.map((name): string => surface.dimension(name)?.name ?? name),
  );
  if (allowed.size === 0 || resolvedSelected.some((name): boolean => !allowed.has(name))) {
    checkSemantic(
      policy,
      warnings,
      new PageBuildingIssue(
        'METRIC_DIMENSION_COMPATIBILITY_UNKNOWN',
        `/units/${unitIndex}/metrics`,
        'Metric dimension compatibility is not established',
        [...allowed].sort(),
      ),
    );
  }
}

function checkMetricDimensionCompatibility(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
  unitIndex: number,
): void {
  const selectedDimensions = selectedDimensionList(unit);
  if (selectedDimensions.length === 0) {
    return;
  }
  const metrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  for (const metric of metrics) {
    if (isRecord(metric) && metric.kind === 'metric') {
      const name = String(metric.name ?? '');
      checkSingleMetricCompatibility(name, selectedDimensions, {
        surface,
        policy,
        warnings,
        unitIndex,
      });
    }
  }
}

function deriveFormulaTraces(
  unit: Record<string, unknown>,
  dataContext: DataContext,
  question: string,
  unitIndex: number,
): FormulaTrace[] {
  const rawMetrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  const formulas = rawMetrics.filter(
    (m): m is Record<string, unknown> => isRecord(m) && m.kind === 'formula',
  );
  if (formulas.length > 0 && !question) {
    throw new PageBuildingIssue(
      'FORMULA_QUESTION_MISSING',
      `/units/${unitIndex}/metrics`,
      'formula must retain the originating question',
    );
  }
  const metricNames = [...new Set(dataContext.metricEntries.map((entry): string => entry.name))];
  return formulas.map(
    (metric): { question: string; expression: string; referencedMetrics: string[] } => {
      const expression = String(metric.expression);
      return {
        question,
        expression,
        referencedMetrics: metricNames.filter((name): boolean => expression.includes(name)),
      };
    },
  );
}

function componentTitle(
  unit: Record<string, unknown>,
  question: string,
  hasFormula: boolean,
): string | null {
  const title = optionalString(unit.title);
  if (!hasFormula) {
    return title;
  }
  const titleText = title ?? '';
  const visibleTitle = titleText.length > 0 ? titleText : question;
  const marker = '(临时指标)';
  return visibleTitle.includes(marker) ? visibleTitle : `${visibleTitle}${marker}`;
}

function buildDimensionField(
  declaration: SemanticDimension,
  granularity: string | null,
): FieldContract {
  const canonicalName = declaration.name;
  let fieldType: string;
  if (declaration.isTime && granularity === 'day') {
    fieldType = 'date';
  } else if (declaration.isTime) {
    fieldType = 'string';
  } else {
    fieldType = declaration.fieldType;
  }
  return {
    queryField:
      declaration.isTime && granularity !== null
        ? `${canonicalName}(${granularity})`
        : canonicalName,
    type: fieldType,
    role: 'dimension',
    label: canonicalName,
    nullable: declaration.nullable,
  };
}

function buildMetricField(
  metric: Record<string, unknown>,
  metricIndex: number,
  surface: SemanticSurface,
  unitIndex: number,
): FieldContract {
  if (metric.kind === 'formula') {
    const label = String(metric.label);
    return {
      queryField: label,
      type: 'number',
      role: 'measure',
      label,
      ...(metric.unit != null ? { unit: String(metric.unit) } : {}),
      nullable: true,
    };
  }
  const name = String(metric.name);
  const declaration = surface.metric(name);
  if (!declaration) {
    throw new PageBuildingIssue(
      'METRIC_NOT_IN_DATA_CONTEXT',
      `/units/${unitIndex}/metrics/${metricIndex}/name`,
      `metric is not in data context: ${name}`,
      candidateNames(name, canonicalMetricNames(surface)),
    );
  }
  return {
    queryField: declaration.name,
    type: declaration.fieldType,
    role: 'measure',
    label: declaration.name,
    ...(declaration.unit !== null ? { unit: declaration.unit } : {}),
    nullable: declaration.nullable,
  };
}

function buildFieldContracts(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  unitIndex: number,
): Record<string, FieldContract> {
  const fields: Record<string, FieldContract> = {};
  let fieldNumber = 0;
  const time = isRecord(unit.time) ? unit.time : null;
  const granularity = time === null ? null : String(time.granularity);
  const groupBy: unknown[] = Array.isArray(unit.groupBy) ? unit.groupBy : [];
  for (let di = 0; di < groupBy.length; di++) {
    const name = String(groupBy[di]);
    const declaration = surface.dimension(name);
    if (!declaration) {
      throw new PageBuildingIssue(
        'DIMENSION_NOT_IN_DATA_CONTEXT',
        `/units/${unitIndex}/groupBy/${di}`,
        `dimension is not in data context: ${name}`,
        candidateNames(name, canonicalDimensionNames(surface)),
      );
    }
    fieldNumber += 1;
    fields[`field-${fieldNumber}`] = buildDimensionField(declaration, granularity);
  }
  const metrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  for (let mi = 0; mi < metrics.length; mi++) {
    const metric = metrics[mi];
    if (!isRecord(metric)) {
      continue;
    }
    fieldNumber += 1;
    fields[`field-${fieldNumber}`] = buildMetricField(metric, mi, surface, unitIndex);
  }
  return fields;
}

function checkUnitTimeGranularity(
  time: Record<string, unknown> | null,
  surface: SemanticSurface,
  unitIndex: number,
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
): void {
  if (!time) {
    return;
  }
  const granularity = String(time.granularity);
  const allowed = allowedGranularities(surface);
  if (!SUPPORTED_PERIOD_SET.has(granularity)) {
    throw new PageBuildingIssue(
      'TIME_GRANULARITY_NOT_IN_DATA_CONTEXT',
      `/units/${unitIndex}/time/granularity`,
      'Unsupported DQE time period',
      policy.strict ? allowed : [...SUPPORTED_PERIODS],
    );
  }
  if (!allowed.includes(granularity)) {
    checkSemantic(
      policy,
      warnings,
      new PageBuildingIssue(
        'TIME_GRANULARITY_NOT_IN_DATA_CONTEXT',
        `/units/${unitIndex}/time/granularity`,
        `time granularity is not in data context: ${granularity}`,
        allowed,
      ),
    );
  }
}

function checkFilterValues(
  declaration: SemanticDimension,
  values: unknown[],
  {
    unitIndex,
    filterIndex,
    policy,
    warnings,
  }: {
    unitIndex: number;
    filterIndex: number;
    policy: QueryValidationPolicy;
    warnings: Array<Record<string, unknown>>;
  },
): void {
  if (!declaration.values) {
    return;
  }
  for (let vi = 0; vi < values.length; vi++) {
    const value = values[vi];
    if (!declaration.values.includes(String(value))) {
      checkSemantic(
        policy,
        warnings,
        new PageBuildingIssue(
          'DIMENSION_VALUE_NOT_IN_DATA_CONTEXT',
          `/units/${unitIndex}/filters/${filterIndex}/values/${vi}`,
          `dimension value is not in data context: ${declaration.name}=${String(value)}`,
          declaration.values,
        ),
      );
    }
  }
}

function buildDimensionFilters(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  unitIndex: number,
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const filters: unknown[] = Array.isArray(unit.filters) ? unit.filters : [];
  const result: Array<Record<string, unknown>> = [];
  for (let fi = 0; fi < filters.length; fi++) {
    const rawFilter = filters[fi];
    if (!isRecord(rawFilter)) {
      continue;
    }
    const name = String(rawFilter.dimension);
    const declaration = surface.dimension(name);
    if (!declaration) {
      throw new PageBuildingIssue(
        'DIMENSION_NOT_IN_DATA_CONTEXT',
        `/units/${unitIndex}/filters/${fi}/dimension`,
        `filter dimension is not in data context: ${name}`,
        candidateNames(name, filterDimensionNames(surface)),
      );
    }
    if (declaration.isTime) {
      throw new PageBuildingIssue(
        'DIMENSION_NOT_IN_DATA_CONTEXT',
        `/units/${unitIndex}/filters/${fi}/dimension`,
        `time dimension must be expressed by unit time: ${name}`,
      );
    }
    const values = Array.isArray(rawFilter.values) ? [...rawFilter.values] : [];
    checkFilterValues(declaration, values, { unitIndex, filterIndex: fi, policy, warnings });
    result.push({ dim_name: declaration.name, dim_value_list: values });
  }
  return result;
}

function outputMetric(
  metric: Record<string, unknown>,
  surface: SemanticSurface,
): string | { formula: string; alias: string } {
  if (metric.kind === 'metric') {
    const declaration = surface.metric(String(metric.name));
    if (!declaration) {
      throw new Error('metric names are checked before query derivation');
    }
    return declaration.name;
  }
  return { formula: String(metric.expression), alias: String(metric.label) };
}

function buildQueryBody(
  unit: Record<string, unknown>,
  surface: SemanticSurface,
  unitIndex: number,
  policy: QueryValidationPolicy,
  warnings: Array<Record<string, unknown>>,
): Record<string, unknown> {
  const time = isRecord(unit.time) ? unit.time : null;
  checkUnitTimeGranularity(time, surface, unitIndex, policy, warnings);
  const dimensionFilters = buildDimensionFilters(unit, surface, unitIndex, policy, warnings);
  const groupBy: unknown[] = Array.isArray(unit.groupBy) ? unit.groupBy : [];
  const metrics: unknown[] = Array.isArray(unit.metrics) ? unit.metrics : [];
  return {
    dsl_list: [
      {
        output_dims: groupBy.map((name): string => requiredDimension(surface, String(name)).name),
        output_metrics: metrics
          .filter(isRecord)
          .map((metric): string | { formula: string; alias: string } =>
            outputMetric(metric, surface),
          ),
        filter: {
          ...(time === null
            ? {}
            : {
                time: {
                  period: time.granularity,
                  start: time.start,
                  end: time.end,
                },
              }),
          dims: dimensionFilters,
          metrics: [],
        },
        order: {},
      },
    ],
  };
}

function scopeOf(unit: Record<string, unknown>, surface: SemanticSurface): UnitScope {
  const time = isRecord(unit.time) ? unit.time : null;
  const timeRange =
    time === null ? '不限定时间范围' : `${String(time.start)} ~ ${String(time.end)}`;
  const granularity = time === null ? '未指定' : String(time.granularity);
  const groupBy: unknown[] = Array.isArray(unit.groupBy) ? unit.groupBy : [];
  const filters: unknown[] = Array.isArray(unit.filters) ? unit.filters : [];
  return {
    businessDomain: surface.businessDomain,
    groupBy: groupBy.map((name): string => requiredDimension(surface, String(name)).name),
    timeRange,
    granularity,
    filters: filters.filter(isRecord).map((rawFilter): { dimension: string; values: string[] } => ({
      dimension: requiredDimension(surface, String(rawFilter.dimension)).name,
      values: Array.isArray(rawFilter.values) ? rawFilter.values.map(String) : [],
    })),
  };
}

function deriveSingleUnit(
  unit: Record<string, unknown>,
  index: number,
  {
    question,
    seenDataSourceIds,
    dataContext,
    policy,
    warnings,
  }: {
    question: string;
    seenDataSourceIds: Set<string>;
    dataContext: DataContext;
    policy: QueryValidationPolicy;
    warnings: Array<Record<string, unknown>>;
  },
): ExecutableUnit {
  const rawDataSourceId = optionalString(unit.dataSourceId) ?? '';
  const dataSourceId = rawDataSourceId.length > 0 ? rawDataSourceId : `unit-${index + 1}`;
  if (seenDataSourceIds.has(dataSourceId)) {
    throw new PageBuildingIssue(
      'PAGE_BUILD_SPEC_DUPLICATE_UNIT_ID',
      `/units/${index}/dataSourceId`,
      `duplicate data request unit id: ${dataSourceId}`,
    );
  }
  seenDataSourceIds.add(dataSourceId);

  const businessDomain = String(unit.businessDomain);
  const rawSurface = dataContext.surface(businessDomain);
  if (!rawSurface) {
    throw new PageBuildingIssue(
      'DATA_CONTEXT_NAME_NOT_FOUND',
      `/units/${index}/businessDomain`,
      `business domain is not in data context: ${businessDomain}`,
      candidateNames(businessDomain, [...dataContext.surfacesByDomain.keys()]),
    );
  }

  checkAmbiguousSelections(unit, rawSurface, policy, index);
  const surface = applyDeclaredMeasureFallbacks(unit, rawSurface, policy, warnings, index);
  checkMetricDimensionCompatibility(unit, surface, policy, warnings, index);
  const formulaTraces = deriveFormulaTraces(unit, dataContext, question, index);
  const fields = buildFieldContracts(unit, surface, index);
  const queryBody = buildQueryBody(unit, surface, index, policy, warnings);

  return {
    dataSourceId,
    title: componentTitle(unit, question, formulaTraces.length > 0),
    fields,
    queryBody,
    intent: String(unit.intent),
    pinnedComponent: optionalString(unit.pinnedComponent),
    scope: scopeOf(unit, surface),
    formulaTraces,
  };
}

export function deriveExecutableUnits(
  spec: Record<string, unknown>,
  dataContext: DataContext,
  policy: QueryValidationPolicy = createValidationPolicy(true),
  warnings: Array<Record<string, unknown>> = [],
): ExecutableUnit[] {
  const question = String(spec.question ?? '').trim();
  const seenDataSourceIds = new Set<string>();
  const rawUnits: unknown[] = Array.isArray(spec.units) ? spec.units : [];
  const units: ExecutableUnit[] = [];
  for (let index = 0; index < rawUnits.length; index++) {
    const rawUnit = rawUnits[index];
    if (isRecord(rawUnit)) {
      units.push(
        deriveSingleUnit(rawUnit, index, {
          question,
          seenDataSourceIds,
          dataContext,
          policy,
          warnings,
        }),
      );
    }
  }
  return units;
}

export function buildQuerySource(
  unit: ExecutableUnit,
  execution: DqeExecutionResult,
): Record<string, unknown> {
  const source: Record<string, unknown> = {
    type: 'query',
    query: { language: 'dqe', body: structuredClone(unit.queryBody) },
  };
  if (execution.capturedAt !== null && execution.capturedAt !== undefined) {
    source.initial = {
      capturedAt: execution.capturedAt,
      rows: execution.rows.map((row): Record<string, unknown> => structuredClone(row)),
      ...(execution.totalCount !== null && execution.totalCount !== undefined
        ? { totalCount: execution.totalCount }
        : {}),
    };
  }
  return { fields: structuredClone(unit.fields), source };
}
