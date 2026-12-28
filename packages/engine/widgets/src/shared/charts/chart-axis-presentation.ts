import {
  isEnglishLocale,
  localizeDisplayUnit,
  type Row,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import type { ResolvedComponentValue } from '../component-value';
import { currentWidgetLocale } from '../contexts/locale-context';
import { decimalText } from '../formatting/numeric-presentation';
import { numericScale, type NumericScale } from '../formatting/numeric-scale';
import { mobilePresentation } from '../contexts/widget-contexts';
import { finiteNumber, formatValue } from '../formatting/value-format';

export interface AxisField {
  format?: ValueFormat;
  unit?: string;
  displayUnit?: string;
  magnitude?: number;
}

export function chartAxisField(
  field: ResolvedComponentValue,
  rows: readonly Row[],
  displayUnit?: string,
): AxisField {
  const magnitude = rows.reduce(
    (max, row): number => Math.max(max, Math.abs(finiteNumber(field.read(row)) ?? 0)),
    0,
  );
  return { format: field.format, unit: field.unit, displayUnit, magnitude };
}

function inferredUnit(english: boolean, format?: ValueFormat): string | undefined {
  if (typeof format !== 'string') {
    return undefined;
  }
  if (format.startsWith('percent-')) {
    return '%';
  }
  if (format.startsWith('cny-')) {
    return english ? '¥' : '元';
  }
  if (format.startsWith('usd-')) {
    return english ? '$' : '美元';
  }
  if (format === 'points-1-signed' || format === 'yoy-p-signed') {
    return english ? 'p' : 'P';
  }
  return undefined;
}

function sharedFormat(fields: AxisField[]): ValueFormat | undefined {
  const first = fields[0]?.format;
  if (
    fields.length > 0 &&
    fields.every(
      (field): boolean => typeof field.format === 'string' && field.format.startsWith('percent-'),
    )
  ) {
    return fields.every((field): boolean => field.format === first) ? first : 'percent-adaptive';
  }
  return fields.every((field): boolean => field.format === first) ? first : undefined;
}

function joinScaleUnit(prefix: string, unit = ''): string {
  if (!unit) {
    return prefix;
  }
  if (!prefix) {
    return unit;
  }
  return unit.startsWith(prefix) ? unit : `${prefix}${unit}`;
}

function englishAxisUnit(scale: NumericScale, unit?: string): string | undefined {
  if (scale.prefix) {
    return `${scale.prefix}${scale.unit}`;
  }
  return scale.unit || unit;
}

function chineseAxisUnit(field: AxisField, scale: NumericScale, unit?: string): string | undefined {
  const format = typeof field.format === 'string' ? field.format : '';
  if (format.startsWith('compact-')) {
    return joinScaleUnit(scale.unit, unit);
  }
  if (/^(?:cny|usd)-/.test(format)) {
    const prefix = ['元', '美元', '$'].includes(scale.unit) ? '' : scale.unit;
    return joinScaleUnit(prefix, unit);
  }
  if (field.displayUnit !== undefined && /^(?:count|resource)-adaptive$/.test(format)) {
    const input = field.unit ?? field.displayUnit;
    const prefix = input ? scale.unit.slice(0, -input.length) : scale.unit;
    return joinScaleUnit(prefix, field.displayUnit);
  }
  return scale.unit || unit;
}

function axisUnit(field: AxisField, locale: string, scale?: NumericScale): string | undefined {
  if (field.displayUnit === '') {
    return undefined;
  }
  const english = isEnglishLocale(locale);
  const rawUnit = field.displayUnit ?? field.unit;
  const localizedRaw = rawUnit ? localizeDisplayUnit(rawUnit, locale) : undefined;
  const unit =
    localizedRaw !== undefined && localizedRaw !== ''
      ? localizedRaw
      : inferredUnit(english, field.format);
  if (!scale) {
    return unit;
  }
  return english ? englishAxisUnit(scale, unit) : chineseAxisUnit(field, scale, unit);
}

function percentAxisText(value: number, format: string, locale: string): string {
  if (format === 'percent-raw') {
    return String(value);
  }
  if (!format.startsWith('percent-adaptive')) {
    return formatValue(
      value,
      format.replace(
        /^percent-(?<digits>[012])(?<signed>-signed)?$/,
        'number-$<digits>-ungrouped$<signed>',
      ) as ValueFormat,
      undefined,
      { locale },
    );
  }
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 1e-20) {
    return String(value);
  }
  let digits: number;
  if (magnitude >= 100) {
    digits = 0;
  } else if (magnitude >= 10) {
    digits = 1;
  } else {
    digits = Math.min(20, Math.max(2, Math.ceil(-Math.log10(magnitude || 1))));
  }
  const text = decimalText(value, digits, false);
  return format.endsWith('-signed') && value > 0 && text !== '0' ? `+${text}` : text;
}

function axisNumber(
  value: number,
  locale: string,
  format?: ValueFormat,
  scale?: NumericScale,
): string {
  if (scale) {
    const digits =
      typeof format === 'string' && format.endsWith('-adaptive')
        ? Math.max(2, scale.digits)
        : scale.digits;
    return decimalText(value / scale.divisor, digits, scale.grouped);
  }
  if (typeof format === 'string' && format.startsWith('percent-')) {
    return percentAxisText(value, format, locale);
  }
  if (format === 'points-1-signed') {
    return formatValue(value, 'number-1-ungrouped-signed', undefined, { locale });
  }
  if (format === 'yoy-p-signed') {
    return yoyAxisText(value, locale);
  }
  return formatValue(value, format ?? 'number-2', undefined, { locale });
}

function yoyAxisText(value: number, locale: string): string {
  const rounded =
    Number(formatValue(value, 'number-2-ungrouped-signed', undefined, { locale })) * 100;
  const text = formatValue(rounded, 'number-0-ungrouped', undefined, { locale });
  return rounded > 0 && text !== '0' ? `+${text}` : text;
}

interface NumericAxisPresentation {
  name?: string;
  nameLocation: 'end';
  nameRotate: number;
  nameGap: number;
  axisLabel: { formatter: (value: number) => string };
}

/** Percent units follow each tick; other units belong to the axis heading. */
export function numericAxisPresentation(
  fields: AxisField[],
  locale?: string,
): NumericAxisPresentation {
  const activeLocale = currentWidgetLocale(locale);
  const english = isEnglishLocale(activeLocale);
  const format = sharedFormat(fields);
  const magnitude = fields.reduce((max, field): number => Math.max(max, field.magnitude ?? 0), 0);
  const sourceUnit = fields[0]?.unit ?? fields[0]?.displayUnit;
  const scale = numericScale(
    format ?? null,
    magnitude,
    sourceUnit,
    mobilePresentation(),
    activeLocale,
  );
  const units = fields.map((field): string | undefined =>
    axisUnit(
      { ...field, format },
      activeLocale,
      numericScale(
        format ?? null,
        magnitude,
        field.unit ?? field.displayUnit,
        mobilePresentation(),
        activeLocale,
      ),
    ),
  );
  const sameUnit = units.every((unit): boolean => unit === units[0]);
  const compatible =
    sameUnit &&
    fields.every(
      (field): boolean =>
        (field.unit ?? field.displayUnit ?? inferredUnit(english, field.format)) ===
        (sourceUnit ?? inferredUnit(english, fields[0]?.format)),
    );
  const name = compatible ? units[0] : undefined;
  const percent = name === '%';
  return {
    // The top tick is centered on the endpoint: 16px clear gap + half its 12px text height.
    name: percent ? undefined : name,
    nameLocation: 'end' as const,
    nameRotate: 0,
    nameGap: 22,
    axisLabel: {
      formatter: (value: number): string =>
        `${axisNumber(value, activeLocale, compatible ? format : undefined, compatible ? scale : undefined)}${percent ? '%' : ''}`,
    },
  };
}
