import type {
  Component,
  ComponentProps,
  DataBlock,
  DataSource,
  MetricChange,
  PagedJoin,
  RankingDetail,
  RecordList,
  ResultRecord,
  Sources,
  TextBlock,
} from './model';
import {
  ASSEMBLED_COMPONENT_TYPES,
  orderedPairDimensions,
  recommendComponents,
  shouldUseHorizontalBar,
  type ComponentCandidate,
} from './component-selection';
import { PATTERNS } from './contracts';
import {
  bindingKeys,
  clone,
  deepEqual,
  initialRows,
  ownValue,
  queryField,
  PageBuildingIssue,
  StructureError,
  type JsonRecord,
} from './shared';

export interface DataUnitInput {
  dataSourceId: string;
  title: string | null;
  fields: Record<string, JsonRecord>;
  intent: string | null;
  pinnedComponent: string | null;
}

export interface ExecutionEvidence {
  rows: JsonRecord[];
  totalCount: number | null;
}

function kebabCase(value: string): string {
  let result = '';
  for (const ch of value) {
    result += ch >= 'A' && ch <= 'Z' ? `-${ch.toLowerCase()}` : ch;
  }
  return result;
}

function selectCandidate(
  unit: DataUnitInput,
  candidates: ComponentCandidate[],
  unitIndex: number,
): ComponentCandidate {
  if (unit.pinnedComponent !== null) {
    const pinnedCandidate = candidates.find((item): boolean => item.pinned);
    if (!pinnedCandidate || !pinnedCandidate.ok) {
      const reasons = pinnedCandidate?.reasons ?? [];
      throw new PageBuildingIssue(
        'PINNED_COMPONENT_REJECTED',
        `/units/${unitIndex}/pinnedComponent`,
        `pinned component ${unit.pinnedComponent} failed the capability gate: ${reasons.join('; ')}`,
      );
    }
    return pinnedCandidate;
  }
  const selected = candidates.find((item): boolean => item.recommended);
  if (!selected) {
    throw new PageBuildingIssue(
      'COMPONENT_GATE_REJECTED',
      `/units/${unitIndex}`,
      'no component passed the capability gate',
    );
  }
  return selected;
}

function buildCartesianProps(
  componentType: 'barChart' | 'lineChart',
  titleProp: JsonRecord,
  dimensions: Array<readonly [string, JsonRecord]>,
  series: JsonRecord[],
  rows: readonly JsonRecord[],
): JsonRecord {
  const axisKey = componentType === 'lineChart' ? 'xField' : 'categoryField';
  if (dimensions.length === 2) {
    const [axisDim, seriesDim] = orderedPairDimensions(dimensions);
    return {
      ...titleProp,
      [axisKey]: axisDim[0],
      seriesField: seriesDim[0],
      series: series.slice(0, 1),
    };
  }
  const horizontal = componentType === 'barChart' && shouldUseHorizontalBar(dimensions, rows);
  return {
    ...titleProp,
    [axisKey]: dimensions[0][0],
    ...(horizontal ? { horizontal: true } : {}),
    series,
  };
}

function buildRankingDetailProps(
  titleProp: JsonRecord,
  dimensions: Array<readonly [string, JsonRecord]>,
  measures: Array<readonly [string, JsonRecord]>,
): JsonRecord {
  const nameField = dimensions[0][0];
  const valueField = measures[0][0];
  const extraDims = dimensions.slice(1);
  const descHint =
    /reason|desc|note|comment|summary|explain|cause|detail|归因|原因|说明|备注|点评/i;
  const descEntry =
    extraDims.find(([id, f]): boolean => descHint.test(`${id} ${String(f.label ?? '')}`)) ??
    (extraDims.length >= 2 ? extraDims[extraDims.length - 1] : undefined);
  const badgeEntries = extraDims.filter((entry): boolean => entry !== descEntry).slice(0, 2);
  const changeHint = /change|mom|yoy|delta|rate|growth|diff|环比|同比|变化|增速/i;
  const extraMeasures = measures.slice(1);
  const changeEntry =
    extraMeasures.find(([id, f]): boolean => changeHint.test(`${id} ${String(f.label ?? '')}`)) ??
    extraMeasures[0];
  return {
    ...titleProp,
    nameField,
    valueField,
    variant: 'report',
    ...(badgeEntries.length > 0 ? { badgeFields: badgeEntries.map(([id]): string => id) } : {}),
    ...(descEntry !== undefined ? { descriptionField: descEntry[0] } : {}),
    ...(changeEntry !== undefined ? { changeField: changeEntry[0] } : {}),
  };
}

function buildComponentProps(
  componentType: string,
  title: string | null,
  {
    scalars,
    dimensions,
    measures,
    rows,
  }: {
    scalars: Array<readonly [string, JsonRecord]>;
    dimensions: Array<readonly [string, JsonRecord]>;
    measures: Array<readonly [string, JsonRecord]>;
    rows: readonly JsonRecord[];
  },
): JsonRecord {
  const titleProp = title === null ? {} : { title };
  const series = measures.map(([id, field]): { field: string; label: unknown } => ({
    field: id,
    label: field.label ?? id,
  }));
  switch (componentType) {
    case 'metricCard':
      return {
        ...titleProp,
        variant: measures.length === 1 ? 'primaryDetail' : 'compactStack',
        rows: measures.map(([id, field]): { label: unknown; valueField: string } => ({
          label: field.label ?? id,
          valueField: id,
        })),
      };
    case 'barChart':
    case 'lineChart':
      return buildCartesianProps(componentType, titleProp, dimensions, series, rows);
    case 'table':
      return {
        ...titleProp,
        columns: scalars.map(([id, field]): { field: string; title: unknown } => ({
          field: id,
          title: field.label ?? id,
        })),
      };
    case 'pieChart':
      return { ...titleProp, categoryField: dimensions[0][0], valueField: measures[0][0] };
    case 'gauge':
      return { ...titleProp, valueField: measures[0][0] };
    case 'keyValuePanel':
      return {
        ...titleProp,
        items: scalars.map(([id, field]): { label: unknown; field: string } => ({
          label: field.label ?? id,
          field: id,
        })),
      };
    case 'categoryBreakdown':
      return {
        ...titleProp,
        categoryField: dimensions[0][0],
        columns: measures.map(([id, field]): { label: unknown; field: string } => ({
          label: field.label ?? id,
          field: id,
        })),
      };
    case 'rankingDetailCard':
      return buildRankingDetailProps(titleProp, dimensions, measures);
    default:
      return { ...titleProp, nameField: dimensions[0][0], valueField: measures[0][0] };
  }
}

export function buildDataComponent(
  unit: DataUnitInput,
  execution: ExecutionEvidence,
  unitIndex: number,
): Component {
  const rowCount = execution.totalCount !== null ? execution.totalCount : execution.rows.length;
  const candidates = recommendComponents(unit.fields, {
    rowCount,
    intent: unit.intent,
    pinned: unit.pinnedComponent,
    rows: execution.rows,
  });
  const selected = selectCandidate(unit, candidates, unitIndex);
  if (!ASSEMBLED_COMPONENT_TYPES.has(selected.componentType)) {
    throw new PageBuildingIssue(
      'COMPONENT_ASSEMBLY_UNSUPPORTED',
      `/units/${unitIndex}/pinnedComponent`,
      `component assembly is not migrated: ${selected.componentType}`,
    );
  }
  const scalars = Object.entries(unit.fields).filter(
    ([, field]): boolean => field.role !== 'detail',
  );
  const dimensions = scalars.filter(([, field]): boolean => field.role === 'dimension');
  const measures = scalars.filter(([, field]): boolean => field.role === 'measure');
  const props = buildComponentProps(selected.componentType, unit.title, {
    scalars,
    dimensions,
    measures,
    rows: execution.rows,
  });
  return {
    id: `${unit.dataSourceId}-${kebabCase(selected.componentType)}`,
    type: selected.componentType,
    layout: { span: selected.defaultSpan },
    data: { main: unit.dataSourceId },
    props,
  };
}

export function fieldId(fields: Record<string, JsonRecord>, reference: string): string {
  const found = Object.entries(fields)
    .filter(
      ([key, field]): boolean =>
        reference === key || reference === field.queryField || reference === field.label,
    )
    .map(([key]): string => key);
  if (found.length !== 1) {
    throw new StructureError(
      found.length > 0 ? 'STRUCTURE_FIELD_AMBIGUOUS' : 'STRUCTURE_FIELD_NOT_FOUND',
      '',
      reference,
    );
  }
  return found[0];
}

export function selectMetricRow(
  block: DataBlock,
  fields: Record<string, JsonRecord>,
  rows: JsonRecord[],
  count: number | null,
): { matchId: string | null; rows: JsonRecord[] } {
  if (count === null || count !== rows.length) {
    throw new StructureError('STRUCTURE_ROW_SELECTION_UNVERIFIED', '/match');
  }
  const match = block.match;
  const matchId = match !== undefined ? fieldId(fields, match.field) : null;
  if (matchId !== null && fields[matchId].role !== 'dimension') {
    throw new StructureError('STRUCTURE_ROW_SELECTION_UNVERIFIED', '/match/field');
  }
  const selected =
    match !== undefined && matchId !== null
      ? rows.filter((row): boolean => row[queryField(fields[matchId], matchId)] === match.equals)
      : rows;
  if (selected.length !== 1) {
    throw new StructureError('STRUCTURE_ROW_SELECTION_AMBIGUOUS', '/match');
  }
  return { matchId, rows: selected };
}

function pagedTableComponent(block: DataBlock, source: PagedJoin, keys: string[]): Component {
  if (block.component !== 'table') {
    throw new StructureError('STRUCTURE_COMPONENT_INVALID');
  }
  const sortable = new Set<string>(source.ordering.sortableFields ?? []);
  const props: JsonRecord = {
    rowKey: source.rowKey,
    pagination: { mode: 'query' },
    columns: keys.map((field): { field: string; sortable: boolean } => ({
      field,
      sortable: sortable.has(field),
    })),
  };
  if ('title' in block) {
    props.title = block.title;
  }
  return {
    id: block.id,
    type: 'table',
    data: { main: block.source },
    layout: { span: 12 },
    props,
  };
}

export function validateChartEvidence(
  componentType: string,
  fields: Record<string, JsonRecord>,
  rows: JsonRecord[],
  count: number | null,
): void {
  if (componentType === 'barChart' || componentType === 'lineChart') {
    const measures = Object.values(fields).filter((field): boolean => field.role === 'measure');
    const units = new Set(
      measures.map((f): string =>
        JSON.stringify([f.unit ?? null, f.currency ?? null, f.scale ?? null]),
      ),
    );
    if (units.size > 1) {
      throw new StructureError('STRUCTURE_MIXED_MEASURE_UNITS');
    }
  }
  if (componentType === 'pieChart' && count !== rows.length) {
    throw new StructureError('STRUCTURE_INCOMPLETE_PROPORTION');
  }
}

const WIDTH_SPANS: Readonly<Record<string, number>> = {
  full: 12,
  half: 6,
  third: 4,
  'two-thirds': 8,
};

export function componentSpan(block: DataBlock, pattern: string, componentType: string): number {
  const recipe = ownValue(PATTERNS.patterns, pattern) ?? PATTERNS.patterns.custom;
  let fallback: number;
  if (block.presentation?.kind === 'metric-summary') {
    fallback = PATTERNS.presentations['metric-summary'].metricSpan;
  } else if (componentType === 'metricCard') {
    fallback = recipe.metricSpan;
  } else {
    fallback = recipe.defaultSpan;
  }
  if (componentType === 'table' || componentType === 'lineChart') {
    fallback = 12;
  }
  return typeof block.width === 'string' && block.width in WIDTH_SPANS
    ? WIDTH_SPANS[block.width]
    : fallback;
}

export function componentRows(
  source: DataSource,
  evidence?: ResultRecord | null,
): { rows: JsonRecord[]; count: number | null } {
  if (evidence != null) {
    return { rows: evidence.rows, count: evidence.totalCount };
  }
  const raw = source.source;
  const initial = initialRows(raw);
  const rows = initial?.rows ?? [];
  let count: number | null;
  if (initial?.totalCount !== undefined) {
    count = initial.totalCount;
  } else if (raw.type === 'inline') {
    count = rows.length;
  } else {
    count = null;
  }
  return { rows, count };
}

const PURPOSE_INTENTS: Readonly<Record<string, string>> = {
  'primary-value': 'single_value',
  change: 'single_value',
  trend: 'trend',
  comparison: 'comparison',
  distribution: 'composition',
  ranking: 'ranking',
  reconciliation: 'detail',
};

export function purposeIntent(purpose?: string): string {
  return purpose === undefined ? 'detail' : (ownValue(PURPOSE_INTENTS, purpose) ?? 'detail');
}

const PRESENTATION_COMPONENTS: Readonly<Record<string, string>> = {
  'metric-summary': 'metricCard',
  'bar-comparison': 'barChart',
  'record-list': 'table',
  'ranking-detail': 'rankingDetailCard',
};

function requireChangeField(
  auxiliary: string,
  fields: Record<string, JsonRecord>,
  allowed: ReadonlySet<string>,
  consumed: ReadonlySet<string>,
  path: string,
): void {
  if (!allowed.has(auxiliary)) {
    throw new StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, undefined, {
      reason: 'field_not_declared',
    });
  }
  if (consumed.has(auxiliary)) {
    throw new StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, undefined, {
      reason: 'field_already_consumed',
    });
  }
  if (fields[auxiliary].role !== 'measure') {
    throw new StructureError('STRUCTURE_CHANGE_FIELD_INVALID', path, undefined, {
      reason: 'field_not_measure',
    });
  }
}

function buildSummaryBinding(
  key: string,
  fields: Record<string, JsonRecord>,
  match: DataBlock['match'],
  matchId: string | null,
): JsonRecord {
  const value: JsonRecord = { data: 'main', field: key };
  if (match !== undefined) {
    value.match = { field: matchId, equals: match.equals };
  }
  if (fields[key].defaultFormat) {
    value.format = fields[key].defaultFormat;
  }
  return value;
}

function verifyAndBuildChange(
  change: MetricChange,
  {
    metricIndex,
    changeIndex,
    primary,
    fields,
    allowed,
    consumed,
    relations,
    match,
    matchId,
  }: {
    metricIndex: number;
    changeIndex: number;
    primary: string;
    fields: Record<string, JsonRecord>;
    allowed: ReadonlySet<string>;
    consumed: Set<string>;
    relations: readonly JsonRecord[];
    match: DataBlock['match'];
    matchId: string | null;
  },
): JsonRecord {
  const auxiliary = fieldId(fields, change.field);
  const path = `/presentation/metrics/${metricIndex}/changes/${changeIndex}/field`;
  requireChangeField(auxiliary, fields, allowed, consumed, path);
  const rawPrimary = fields[primary].queryField ?? primary;
  const rawAuxiliary = fields[auxiliary].queryField ?? auxiliary;
  const matching = relations.filter(
    (rel): boolean =>
      rel.evidenceRef === change.evidenceRef &&
      rel.primaryField === rawPrimary &&
      rel.changeField === rawAuxiliary &&
      (!rel.match ||
        (match !== undefined &&
          matchId !== null &&
          deepEqual(rel.match, {
            field: queryField(fields[matchId], matchId),
            equals: match.equals,
          }))),
  );
  if (matching.length !== 1) {
    throw new StructureError('STRUCTURE_CHANGE_RELATION_UNVERIFIED');
  }
  if (fields[auxiliary].unit !== '%' || fields[auxiliary].type !== 'number') {
    throw new StructureError('STRUCTURE_CHANGE_UNIT_INVALID');
  }
  consumed.add(auxiliary);
  return { label: change.label, field: buildSummaryBinding(auxiliary, fields, match, matchId) };
}

export function presentMetricSummary(
  block: DataBlock,
  source: DataSource,
  component: Component,
  relations: readonly JsonRecord[],
  matchId: string | null,
): Component {
  const presentation = block.presentation;
  if (presentation?.kind !== 'metric-summary') {
    throw new StructureError('STRUCTURE_PRESENTATION_UNSUPPORTED', '/presentation');
  }
  const fields = source.fields;
  const match = block.match;
  const allowed = new Set<string>(block.fields.map((ref): string => fieldId(fields, ref)));
  const consumed = new Set<string>();
  const metrics: JsonRecord[] = [];

  for (let mi = 0; mi < presentation.metrics.length; mi++) {
    const item = presentation.metrics[mi];
    const primary = fieldId(fields, item.field);
    if (!allowed.has(primary) || fields[primary].role !== 'measure' || consumed.has(primary)) {
      throw new StructureError('STRUCTURE_PRIMARY_FIELD_INVALID');
    }
    consumed.add(primary);
    const row: JsonRecord = {
      label: item.label ?? fields[primary].label ?? primary,
      valueField: buildSummaryBinding(primary, fields, match, matchId),
    };
    const rawChanges = item.changes ?? [];
    if (rawChanges.length > 0) {
      row.changes = rawChanges.map(
        (ch, ci): JsonRecord =>
          verifyAndBuildChange(ch, {
            metricIndex: mi,
            changeIndex: ci,
            primary,
            fields,
            allowed,
            consumed,
            relations,
            match,
            matchId,
          }),
      );
    }
    metrics.push(row);
  }
  if (consumed.size !== allowed.size) {
    throw new StructureError('STRUCTURE_PRESENTATION_FIELDS_UNUSED');
  }
  const recipe = PATTERNS.presentations[presentation.kind];
  const result = clone(component);
  result.props = { variant: presentation.variant ?? recipe.variant, rows: metrics };
  if (
    !(
      metrics.length === 1 &&
      metrics[0].label === block.title &&
      !('label' in presentation.metrics[0])
    )
  ) {
    result.props.title = block.title;
  }
  return result;
}

function applyRecordListColumns(p: RecordList, source: DataSource, props: ComponentProps): void {
  const displayed = new Set<string>();
  for (const column of props.columns ?? []) {
    for (const [slot, field] of bindingKeys(column.field)) {
      if (slot === 'main') {
        displayed.add(field);
      }
    }
  }
  const overrides = new Map<string, JsonRecord>();
  for (const column of p.columns ?? []) {
    const key = fieldId(source.fields, column.field);
    if (!displayed.has(key) || overrides.has(key)) {
      throw new StructureError('STRUCTURE_COLUMN_REFERENCE_INVALID', '/presentation/columns');
    }
    const { field: _ignored, ...rest } = column;
    overrides.set(key, rest);
  }
  for (const column of props.columns ?? []) {
    const mainKeys = bindingKeys(column.field)
      .filter(([slot]): boolean => slot === 'main')
      .map(([, field]): string => field);
    if (mainKeys.every((key): boolean => source.fields[key]?.role === 'measure')) {
      column.align = 'right';
    }
    const changes = mainKeys
      .map((key): JsonRecord | undefined => overrides.get(key))
      .filter((change): change is JsonRecord => change !== undefined);
    if (changes.length > 0) {
      if (changes.some((change): boolean => !deepEqual(change, changes[0]))) {
        throw new StructureError('STRUCTURE_COLUMN_REFERENCE_INVALID', '/presentation/columns');
      }
      Object.assign(column, clone(changes[0]));
    }
  }
}

function applyRecordListPresentation(
  p: RecordList,
  source: DataSource,
  props: ComponentProps,
): void {
  if (p.density === 'compact') {
    props.variant = 'reportCompact';
  }
  if ('subtitle' in p) {
    props.subtitle = p.subtitle;
  }
  if (p.toolbar !== undefined) {
    const toolbar = clone(p.toolbar);
    if (toolbar.search !== undefined) {
      toolbar.search.fields = toolbar.search.fields.map((f): string => fieldId(source.fields, f));
    }
    props.toolbar = toolbar;
  }
  applyRecordListColumns(p, source, props);
}

function applyRankingDetailPresentation(
  p: RankingDetail,
  source: DataSource,
  props: JsonRecord,
): void {
  if ('variant' in p) {
    props.variant = p.variant;
  }
  for (const key of ['nameField', 'valueField', 'changeField', 'descriptionField'] as const) {
    if (p[key] !== undefined) {
      props[key] = fieldId(source.fields, p[key]);
    }
  }
  if (Array.isArray(p.badgeFields)) {
    props.badgeFields = p.badgeFields.map((f): string => fieldId(source.fields, f));
  }
}

export function applyPresentation(
  block: DataBlock,
  source: DataSource,
  component: Component,
): Component {
  const p = block.presentation;
  if (!p) {
    return component;
  }
  if (PRESENTATION_COMPONENTS[p.kind] !== component.type) {
    throw new StructureError('STRUCTURE_PRESENTATION_UNSUPPORTED', '/presentation');
  }
  const props = component.props;
  switch (p.kind) {
    case 'bar-comparison':
      if ('horizontal' in p) {
        props.horizontal = p.horizontal;
      }
      if ('stacked' in p) {
        props.stacked = p.stacked;
      }
      break;
    case 'record-list':
      applyRecordListPresentation(p, source, props);
      break;
    case 'ranking-detail':
      applyRankingDetailPresentation(p, source, props);
      break;
    default:
      break;
  }
  return component;
}

function resolvePurposeComponent(
  purpose: string | null,
  fields: Record<string, JsonRecord>,
  okTypes: ReadonlySet<string>,
  completeCount: boolean,
): string | null {
  if (purpose === 'trend' && okTypes.has('lineChart')) {
    return 'lineChart';
  }
  if (purpose === 'distribution') {
    if (okTypes.has('pieChart') && completeCount) {
      return 'pieChart';
    }
    return okTypes.has('barChart') ? 'barChart' : 'table';
  }
  if (purpose === 'comparison' && okTypes.has('barChart')) {
    return 'barChart';
  }
  if (purpose === 'primary-value' || purpose === 'change') {
    return 'metricCard';
  }
  if (purpose === 'reconciliation') {
    return 'table';
  }
  if (purpose === 'ranking') {
    const dims = Object.values(fields).filter((f): boolean => f.role === 'dimension').length;
    const meas = Object.values(fields).filter((f): boolean => f.role === 'measure').length;
    return dims > 1 || meas > 1 ? 'rankingDetailCard' : 'rankingCard';
  }
  return null;
}

function resolveRuleChartComponent(
  block: DataBlock,
  {
    fields,
    rows,
    count,
    adjustments,
    blockPath,
  }: {
    fields: Record<string, JsonRecord>;
    rows: JsonRecord[];
    count: number | null;
    adjustments?: JsonRecord[];
    blockPath?: string;
  },
): string {
  const purpose = typeof block.purpose === 'string' ? block.purpose : undefined;
  const requested = typeof block.component === 'string' ? block.component : undefined;
  if (requested !== undefined && requested.length > 0) {
    if (purpose === 'trend' && requested === 'pieChart') {
      adjustments?.push({
        code: 'CHART_TYPE_RULE_ENFORCED',
        path: `${blockPath ?? ''}/component`,
        blockId: block.id,
        from: requested,
        to: 'lineChart',
        purpose,
      });
      return 'lineChart';
    }
    return requested;
  }
  if (
    block.presentation !== undefined &&
    Object.hasOwn(PRESENTATION_COMPONENTS, block.presentation.kind)
  ) {
    return PRESENTATION_COMPONENTS[block.presentation.kind];
  }
  const candidates = recommendComponents(fields, {
    rowCount: count !== null ? count : rows.length,
    intent: block.intent ?? purposeIntent(purpose),
    pinned: null,
    rows,
  });
  const okTypes = new Set(
    candidates.filter((c): boolean => c.ok).map((c): string => c.componentType),
  );
  const byPurpose = resolvePurposeComponent(
    purpose ?? null,
    fields,
    okTypes,
    count === rows.length,
  );
  if (byPurpose !== null) {
    return byPurpose;
  }
  return candidates.find((c): boolean => c.recommended)?.componentType ?? 'table';
}

function applySummaryOrMatch(
  block: DataBlock,
  source: DataSource,
  component: Component,
  relations: readonly JsonRecord[],
  matchId: string | null,
): Component {
  if (block.presentation?.kind === 'metric-summary') {
    return presentMetricSummary(block, source, component, relations, matchId);
  }
  if (block.match !== undefined) {
    for (const row of component.props.rows ?? []) {
      row.valueField = {
        data: 'main',
        field: row.valueField,
        match: { field: matchId, equals: block.match.equals },
      };
    }
  }
  return component;
}

export function buildSingleSourceBlock(
  block: DataBlock,
  sources: Sources,
  pattern: string,
  {
    relations,
    evidence,
    adjustments,
    blockPath,
  }: {
    relations: readonly JsonRecord[];
    evidence?: ResultRecord | null;
    adjustments?: JsonRecord[];
    blockPath?: string;
  },
): Component {
  const source = ownValue(sources, block.source);
  if (!source) {
    throw new StructureError('STRUCTURE_SOURCE_NOT_FOUND', '/source', undefined, {
      candidates: Object.keys(sources),
    });
  }
  const keys = block.fields.map((name): string => fieldId(source.fields, name));
  if (new Set(keys).size !== keys.length) {
    throw new StructureError('STRUCTURE_DUPLICATE_FIELD');
  }
  const fields = Object.fromEntries(
    keys.map((key): [string, JsonRecord] => [key, clone(source.fields[key])]),
  );
  let { rows, count } = componentRows(source, evidence);
  const componentType = resolveRuleChartComponent(block, {
    fields,
    rows,
    count,
    adjustments,
    blockPath,
  });
  if (source.source.type === 'pagedJoin') {
    return pagedTableComponent({ ...block, component: componentType }, source.source, keys);
  }
  const match = block.match;
  if (match !== undefined && componentType !== 'metricCard') {
    throw new StructureError('STRUCTURE_MATCH_UNSUPPORTED', '/match');
  }
  let matchId: string | null = null;
  if (componentType === 'metricCard') {
    const selected = selectMetricRow(block, source.fields, rows, count);
    matchId = selected.matchId;
    rows = selected.rows;
    count = 1;
  }
  validateChartEvidence(componentType, fields, rows, count);
  let component: Component;
  try {
    component = buildDataComponent(
      {
        dataSourceId: block.source,
        title: block.title,
        fields,
        intent: block.intent ?? purposeIntent(block.purpose),
        pinnedComponent: componentType,
      },
      { rows, totalCount: count },
      0,
    );
  } catch (error) {
    if (error instanceof PageBuildingIssue) {
      throw new StructureError(error.code, error.path, error.message);
    }
    throw error;
  }
  component.id = block.id;
  component = applySummaryOrMatch(block, source, component, relations, matchId);
  component = applyPresentation(block, source, component);
  component.layout.span = componentSpan(block, pattern, componentType);
  return component;
}

export function blockTextComponent(block: TextBlock): Component {
  const props: JsonRecord = { body: block.body };
  if ('title' in block) {
    props.title = block.title;
  }
  if ('bodyFormat' in block) {
    props.bodyFormat = block.bodyFormat;
  }
  if ('variant' in block) {
    props.variant = block.variant;
  }
  return { id: block.id, type: 'text', layout: { span: 12 }, props };
}
