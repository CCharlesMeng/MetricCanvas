import {
  basicNumberFormat,
  isEnglishLocale,
  localizeDisplayUnit,
  type ResolvedField,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import type { CellObject } from 'write-excel-file/universal';
import {
  appendDisplayUnit,
  numericScale,
  percentDigits,
  ratioLimitText,
  resolvedUnit,
  type NumericScale,
} from '../../../../widgets/src/internal';
import {
  basicWorkbookNumberFormat,
  registerWorkbookFallback,
  registerWorkbookPrecision,
} from './workbook-number-format';

interface NumberStyle {
  code: string;
  digits?: number;
  factor?: number;
  suffix?: string;
  percent?: boolean;
  fallback?: string;
}

const scalableDivisors = new Set([1, 1000, 1000000, 1000000000]);

export function literalWorkbookFormat(text: string): string {
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, '');
  return clean ? `"${clean.replaceAll('"', '"\\""')}"` : '';
}

function localizedUnit(unit?: string, locale?: string): string | undefined {
  if (!unit) {
    return undefined;
  }
  if (!isEnglishLocale(locale)) {
    return unit;
  }
  return localizeDisplayUnit(unit, locale) || undefined;
}

function presentationSuffix(preset: string, displayUnit?: string, space = false): string {
  if (!displayUnit || preset === displayUnit) {
    return `${space && preset ? ' ' : ''}${preset}`;
  }
  const unit = preset && !displayUnit.startsWith(preset) ? `${preset} ${displayUnit}` : displayUnit;
  return ` ${unit}`;
}

function basicStyle(value: number, format?: ValueFormat): NumberStyle {
  const preset = format ?? 'number-2';
  const code = basicWorkbookNumberFormat(preset, value);
  const options = basicNumberFormat(preset);
  if (code === undefined || !options) {
    return { code: 'General' };
  }
  const fallbackDigits = options.grouped ? 30 : 0;
  const digits = code.includes('E+') ? undefined : (options.digits ?? fallbackDigits) || undefined;
  return { code, digits };
}

const RAW_FORMAT_UNITS: Readonly<Record<string, readonly [zh: string, en: string | undefined]>> = {
  'billing-hours': ['秒', 's'],
  'minutes-adaptive': ['分钟', 'min'],
  'messages-adaptive': ['条', undefined],
};

function rawScaleUnit(
  field: ResolvedField,
  scale: NumericScale,
  displayUnit?: string,
  locale?: string,
): string | undefined {
  const english = isEnglishLocale(locale);
  if (field.definition?.type === 'money') {
    const usd = field.definition.currency === 'USD';
    if (english) {
      return usd ? 'USD' : 'CNY';
    }
    return usd ? '美元' : '元';
  }
  const sourceUnit = localizedUnit(resolvedUnit(field), locale);
  if (sourceUnit) {
    return sourceUnit;
  }
  if (typeof field.format === 'string') {
    if (field.format.startsWith('cny-')) {
      return english ? 'CNY' : '元';
    }
    const mapped = RAW_FORMAT_UNITS[field.format];
    if (mapped) {
      return english ? mapped[1] : mapped[0];
    }
  }
  if (scale.unit && displayUnit?.startsWith(scale.unit)) {
    return localizedUnit(displayUnit.slice(scale.unit.length).trim() || undefined, locale);
  }
  return undefined;
}

export function workbookColumnUnit(
  field: ResolvedField,
  displayUnit?: string,
  locale?: string,
): { raw: boolean; unit?: string } {
  const unit = resolvedUnit(field);
  const low = numericScale(field.format ?? null, 0, unit, false, locale);
  const high = numericScale(field.format ?? null, Number.MAX_VALUE, unit, false, locale);
  const unsupported = [low, high].find(
    (scale): boolean | undefined => scale && !scalableDivisors.has(scale.divisor),
  );
  if (unsupported) {
    return { raw: true, unit: rawScaleUnit(field, unsupported, displayUnit, locale) };
  }
  return { raw: false, unit: localizedUnit(displayUnit ?? unit, locale) };
}

function scaledStyle(
  scale: NumericScale,
  field: ResolvedField,
  value: number,
  displayUnit?: string,
  locale?: string,
): NumberStyle {
  if (!scalableDivisors.has(scale.divisor)) {
    const unit = rawScaleUnit(field, scale, displayUnit, locale);
    return { ...basicStyle(value, 'number'), suffix: unit ? ` ${unit}` : undefined };
  }
  const decimals = scale.digits ? `.${'#'.repeat(scale.digits)}` : '';
  const commas = ','.repeat(Math.log10(scale.divisor) / 3);
  const prefix = scale.prefix ? literalWorkbookFormat(scale.prefix) : '';
  const base = `${prefix}${scale.grouped ? '#,##' : ''}0${decimals}${commas}`;
  const zero = `${prefix}0`;
  const code = scale.digits || prefix ? `${base};-${base};${zero}` : base;
  return {
    code,
    digits: scale.digits,
    factor: 1 / scale.divisor,
    suffix: presentationSuffix(scale.unit, localizedUnit(displayUnit, locale), scale.space),
  };
}

function ratioStyle(value: number, format?: ValueFormat, locale?: string): NumberStyle | undefined {
  if (typeof format !== 'string') {
    return undefined;
  }
  if (format === 'points-1-signed') {
    const unit = isEnglishLocale(locale) ? 'p' : 'P';
    return { code: '+0.#;-0.#;0', digits: 1, suffix: unit, fallback: `0.0"${unit}"` };
  }
  if (format === 'yoy-p-signed') {
    return {
      code: '+0;-0;0',
      digits: 0,
      factor: 100,
      percent: true,
      fallback: '0%',
    };
  }
  const fixed = /^percent-(?<digits>[012])(?<signed>-signed)?$/.exec(format);
  if (fixed?.groups) {
    return ratioDecimals(Number(fixed.groups.digits), Boolean(fixed.groups.signed), '0');
  }
  if (format === 'percent-raw') {
    return { code: 'General', suffix: '%', fallback: '0.00"%"' };
  }
  if (format === 'percent-adaptive' || format === 'percent-adaptive-signed') {
    if (value !== 0 && Math.abs(value) < 1e-20) {
      return { code: '0.################E+00', suffix: '%', fallback: '0.00"%"' };
    }
    return ratioDecimals(percentDigits(Math.abs(value)), format.endsWith('-signed'), '#');
  }
  return undefined;
}

function ratioDecimals(digits: number, signed: boolean, placeholder: string): NumberStyle {
  const base = digits ? `0.${placeholder.repeat(digits)}` : '0';
  return { code: signed ? `+${base};-${base};0` : base, digits, suffix: '%', fallback: '0.00"%"' };
}

function numberStyle(
  field: ResolvedField,
  value: number,
  displayUnit?: string,
  locale?: string,
): NumberStyle {
  const { format } = field;
  const unit = localizedUnit(displayUnit, locale);
  const ratio = ratioStyle(value, format, locale);
  if (ratio) {
    return {
      ...ratio,
      suffix: ratio.percent ? undefined : presentationSuffix(ratio.suffix ?? '', unit),
    };
  }
  const scale = numericScale(format ?? null, Math.abs(value), resolvedUnit(field), false, locale);
  if (scale) {
    return scaledStyle(scale, field, value, displayUnit, locale);
  }
  const style = basicStyle(value, format);
  return { ...style, suffix: presentationSuffix('', unit) };
}

function decorateNumber(code: string, style: NumberStyle, arrow: string, after: boolean): string {
  const prefix = literalWorkbookFormat(arrow && !after ? `${arrow} ` : '');
  const suffix = literalWorkbookFormat(`${style.suffix ?? ''}${arrow && after ? ` ${arrow}` : ''}`);
  const percent = style.percent ? '%' : '';
  return code
    .split(';')
    .map((section): string => `${prefix}${section}${percent}${suffix}`)
    .join(';');
}

interface NumericCellPresentation {
  displayUnit?: string;
  arrow: string;
  after: boolean;
  absoluteDisplayLimit?: number;
  locale?: string;
}

export function numericWorkbookCell(
  value: number,
  field: ResolvedField,
  presentation: NumericCellPresentation,
): CellObject {
  const { displayUnit, arrow, after, absoluteDisplayLimit, locale } = presentation;
  const style = numberStyle(field, value, displayUnit, locale);
  const limit =
    absoluteDisplayLimit === undefined
      ? ratioLimitText(value, field.format, displayUnit, locale)
      : undefined;
  if (limit) {
    const label = appendDisplayUnit(limit, value, displayUnit, field.format, locale);
    let text = label;
    if (arrow) {
      text = after ? `${label} ${arrow}` : `${arrow} ${label}`;
    }
    return registerWorkbookFallback(
      { value, type: Number, format: literalWorkbookFormat(text) },
      style.fallback,
    );
  }
  const decorate = (code: string): string => decorateNumber(code, style, arrow, after);
  const cell = registerWorkbookFallback(
    { value, type: Number, format: decorate(style.code) },
    style.fallback,
  );
  return registerWorkbookPrecision(cell, {
    code: style.code,
    digits: style.digits,
    factor: style.factor ?? 1,
    decorate,
  });
}
