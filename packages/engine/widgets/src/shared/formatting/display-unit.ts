import {
  isEnglishLocale,
  localizeDisplayUnit,
  type FieldValue,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import { currentWidgetLocale } from '../contexts/locale-context';
import { finiteNumber } from './value-format';

export function hasRatioSuffix(text: string | undefined, unit?: string): boolean {
  if (unit === 'P' || unit === 'p') {
    return text?.endsWith('P') === true || text?.endsWith('p') === true;
  }
  return (unit === '%' || unit === '％') && text?.endsWith('%') === true;
}

/** Only declared presentation is joined; never infer or rescale a business unit. */
export function appendDisplayUnit(
  text: string,
  value: FieldValue | undefined,
  unit?: string,
  format?: ValueFormat,
  locale?: string,
): string {
  const activeLocale = currentWidgetLocale(locale);
  const displayUnit = localizeDisplayUnit(unit, activeLocale);
  if (typeof format === 'object' || !displayUnit || finiteNumber(value) === undefined) {
    return text;
  }
  if (text.endsWith(displayUnit) || hasRatioSuffix(text, displayUnit)) {
    return text;
  }
  const suffix = presetUnit(format, text);
  const number = suffix && displayUnit.startsWith(suffix) ? text.slice(0, -suffix.length) : text;
  return `${number} ${displayUnit}`;
}
function presetUnit(format: ValueFormat | undefined, text: string): string | undefined {
  if (typeof format !== 'string' || !/^(?:compact-|percent-|points-|cny-|usd-)/.test(format)) {
    return undefined;
  }
  return /(?:百万|美元|万|亿|元|%|P|p|K|M|B)$/.exec(text)?.[0];
}
export function seriesDisplayName(label: string, unit?: string, locale?: string): string {
  const activeLocale = currentWidgetLocale(locale);
  const displayUnit = localizeDisplayUnit(unit, activeLocale);
  if (!displayUnit) {
    return label;
  }
  return isEnglishLocale(activeLocale) ? `${label} (${displayUnit})` : `${label}（${displayUnit}）`;
}
export function chartLegendVisible(series: ReadonlyArray<{ unit?: string }>): boolean {
  return series.length > 1 || series.some((source): boolean => !!source.unit);
}
