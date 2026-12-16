import presentationPolicy from '../../contracts/exported/authoring-presentation-policy.json';
import {
  type DqeExecutionResult,
  type ExecutableUnit,
  type FieldContract,
  isRecord,
} from './types';

export type PresentationProfile = 'legacy' | 'authoring';

const CNY_BASE_UNITS = new Set(['元', '人民币元', '人民币（元）', '人民币(元)', 'CNY', 'RMB']);
const SCALED_UNITS = presentationPolicy.scaledUnitMarkers;
const PERCENT_SCALES = new Set<string>(presentationPolicy.percentScales);
const PERCENT_UNITS = new Set<string>(presentationPolicy.percentUnits);
const BASE_SCALES = new Set<string>(presentationPolicy.baseScales);
const TOKENS_UNITS = new Set<string>(presentationPolicy.tokensUnits);
const SCALING_FORMATS = new Set<string>(presentationPolicy.scalingFormats);
const MILLION_FORMATS = new Set<string>(presentationPolicy.millionFormats);
const SCALE_DIVISORS = presentationPolicy.scaleDivisors as Record<string, number>;
const SCALE_ORDER: Record<string, number> = {
  number: 0,
  'compact-wan-1': 1,
  'compact-yi-1': 2,
};

function isPercentPoints(unitName: string, descriptor?: Record<string, unknown>): boolean {
  if (descriptor && !PERCENT_SCALES.has(String(descriptor.scale ?? ''))) {
    return false;
  }
  return PERCENT_UNITS.has(unitName) || Boolean(descriptor && descriptor.scale === 'percent');
}

interface MagnitudeStats {
  hasNonzero: boolean;
  minimum: number;
  maximum: number;
}

function finiteMagnitudes(
  rows: ReadonlyArray<Record<string, unknown>>,
  queryField: string,
): MagnitudeStats {
  let hasNonzero = false;
  let minimum = Infinity;
  let maximum = 0;
  for (const row of rows) {
    const value = row[queryField];
    if (typeof value !== 'number' || !Number.isFinite(value) || value === 0) {
      continue;
    }
    const magnitude = Math.abs(value);
    hasNonzero = true;
    if (magnitude < minimum) {
      minimum = magnitude;
    }
    if (magnitude > maximum) {
      maximum = magnitude;
    }
  }
  return { hasNonzero, minimum: hasNonzero ? minimum : 0, maximum };
}

function emitPrecisionWarning(
  dataSourceId: string,
  fieldId: string,
  field: FieldContract,
  minimum: number,
  warnings?: Array<Record<string, unknown>>,
): void {
  const fmt = typeof field.defaultFormat === 'string' ? field.defaultFormat : '';
  if (!warnings || !fmt.startsWith('percent-')) {
    return;
  }
  const digitToken = fmt.split('-')[1] ?? '';
  if (!/^\d+$/.test(digitToken)) {
    return;
  }
  const digits = Number(digitToken);
  if (minimum > 0 && minimum < 0.5 * (10 ** -digits)) {
    warnings.push({
      code: 'PRESENTATION_PRECISION_LIMIT',
      dataSourceId,
      fieldId,
      format: fmt,
      message: '非零百分比在当前精度下显示为零；保留百分号及原值，请用原值明细核对。',
    });
  }
}

function isTokensBase(unitName: string, descriptor?: Record<string, unknown>): boolean {
  return TOKENS_UNITS.has(unitName.toLowerCase()) && (!descriptor || descriptor.scale === 'none');
}

function hasScaledUnitMarker(unitName: string): boolean {
  const lower = unitName.toLowerCase();
  return SCALED_UNITS.some((marker): boolean => lower.includes(marker));
}

function hasProviderConflict(
  fmt: unknown,
  unitName: string,
  descriptor: Record<string, unknown> | undefined,
  percent: boolean,
  profile: PresentationProfile,
): boolean {
  if (!descriptor || fmt !== descriptor.defaultFormat) {
    return false;
  }
  const fmtStr = String(fmt);
  if (percent && fmtStr.startsWith('number')) {
    return true;
  }
  if (profile !== 'authoring') {
    return false;
  }
  if (SCALING_FORMATS.has(fmtStr) && hasScaledUnitMarker(unitName)) {
    return true;
  }
  return MILLION_FORMATS.has(fmtStr) && !isTokensBase(unitName, descriptor);
}

function magnitudeFormat(stats: MagnitudeStats): string {
  if (stats.hasNonzero && stats.maximum >= 1e8 && stats.minimum / 1e8 > 0.05) {
    return 'compact-yi-1';
  }
  if (stats.hasNonzero && stats.maximum >= 1e4 && stats.minimum / 1e4 > 0.05) {
    return 'compact-wan-1';
  }
  return 'number';
}

function chooseFormat(
  unitName: string,
  descriptor: Record<string, unknown> | undefined,
  complete: boolean,
  stats: MagnitudeStats,
  profile: PresentationProfile,
): string {
  if (isPercentPoints(unitName, descriptor)) {
    return presentationPolicy.percentFormat;
  }
  if (!complete || (descriptor && !BASE_SCALES.has(String(descriptor.scale ?? '')))) {
    return 'number';
  }
  if (hasScaledUnitMarker(unitName)) {
    return 'number';
  }
  if (profile === 'authoring' && isTokensBase(unitName, descriptor)) {
    const divisor = SCALE_DIVISORS[presentationPolicy.tokensFormat] ?? 1_000_000;
    return stats.hasNonzero && stats.minimum / divisor > presentationPolicy.minimumScaledNonzero
      ? presentationPolicy.tokensFormat
      : 'number';
  }
  return magnitudeFormat(stats);
}

function emitAdjustedWarning(
  dataSourceId: string,
  fieldId: string,
  {
    fromFormat,
    toFormat,
    profile,
    warnings,
  }: {
    fromFormat: unknown;
    toFormat: string;
    profile: PresentationProfile;
    warnings?: Array<Record<string, unknown>>;
  },
): void {
  if (!warnings) {
    return;
  }
  warnings.push({
    code: 'PRESENTATION_FORMAT_ADJUSTED',
    dataSourceId,
    fieldId,
    from: fromFormat,
    to: toFormat,
    message:
      profile === 'legacy'
        ? '来源普通数值格式建议与可信百分比刻度不相容；保留原值，默认显示百分号。'
        : '来源格式建议与已知单位或刻度不相容；只调整默认展示，保留原值。',
  });
}

function chooseFieldPresentation(
  unit: ExecutableUnit,
  {
    execution,
    key,
    field,
    descriptor,
    warnings,
    profile,
  }: {
    execution: DqeExecutionResult;
    key: string;
    field: FieldContract;
    descriptor: Record<string, unknown> | undefined;
    warnings: Array<Record<string, unknown>> | undefined;
    profile: PresentationProfile;
  },
): boolean {
  if (field.role !== 'measure' || (field.type !== 'number' && field.type !== 'money')) {
    return false;
  }
  const unitName = String(field.unit ?? '').trim();
  const stats = finiteMagnitudes(execution.rows, field.queryField);
  const fmt = field.defaultFormat;
  const conflict = hasProviderConflict(
    fmt,
    unitName,
    descriptor,
    isPercentPoints(unitName, descriptor),
    profile,
  );
  if (fmt && !conflict) {
    emitPrecisionWarning(unit.dataSourceId, key, field, stats.minimum, warnings);
    return false;
  }
  const complete = execution.totalCount !== null && execution.totalCount === execution.rows.length;
  const selected = chooseFormat(unitName, descriptor, complete, stats, profile);
  if (conflict) {
    emitAdjustedWarning(unit.dataSourceId, key, {
      fromFormat: fmt,
      toFormat: selected,
      profile,
      warnings,
    });
  }
  field.defaultFormat = selected;
  emitPrecisionWarning(unit.dataSourceId, key, field, stats.minimum, warnings);
  return true;
}

function scaleGroup(field: FieldContract): string {
  const unitName = String(field.unit ?? '').trim();
  const isCny =
    CNY_BASE_UNITS.has(unitName) || (field.type === 'money' && field.currency === 'CNY');
  return isCny ? 'currency:CNY' : unitName;
}

function buildDescriptorMap(
  description?: Record<string, unknown> | null,
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  if (!description || !Array.isArray(description.fields)) {
    return map;
  }
  const fields: unknown[] = description.fields;
  for (const item of fields) {
    if (isRecord(item) && typeof item.queryField === 'string') {
      map.set(item.queryField, item);
    }
  }
  return map;
}

function alignGroupFormats(
  fields: Record<string, FieldContract>,
  chosen: ReadonlyMap<string, string[]>,
): void {
  for (const keys of chosen.values()) {
    let common: string | undefined;
    for (const key of keys) {
      const candidate = fields[key].defaultFormat;
      if (candidate === undefined) {
        throw new Error('A grouped field requires a selected format');
      }
      if (common === undefined || (SCALE_ORDER[candidate] ?? 0) < (SCALE_ORDER[common] ?? 0)) {
        common = candidate;
      }
    }
    for (const key of keys) {
      fields[key].defaultFormat = common;
    }
  }
}

export function applyFieldPresentation(
  unit: ExecutableUnit,
  execution: DqeExecutionResult,
  description?: Record<string, unknown> | null,
  options: { warnings?: Array<Record<string, unknown>>; profile?: PresentationProfile } = {},
): ExecutableUnit {
  const profile = options.profile ?? 'legacy';
  const fields = structuredClone(unit.fields);
  const descriptors = buildDescriptorMap(description);
  const chosen = new Map<string, string[]>();

  for (const [key, field] of Object.entries(fields)) {
    const selected = chooseFieldPresentation(unit, {
      execution,
      key,
      field,
      descriptor: descriptors.get(field.queryField),
      warnings: options.warnings,
      profile,
    });
    const group = scaleGroup(field);
    const fmt = field.defaultFormat;
    if (selected && group && fmt !== undefined && fmt in SCALE_ORDER) {
      const list = chosen.get(group) ?? [];
      list.push(key);
      chosen.set(group, list);
    }
  }

  alignGroupFormats(fields, chosen);
  return { ...unit, fields };
}
