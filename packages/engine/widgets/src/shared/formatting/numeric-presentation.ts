import type { ValueFormat } from '@metriccanvas/page/internal';
import { numericScale } from './numeric-scale';

export function decimalText(value: number, digits = 0, grouped = true): string {
  const text = new Intl.NumberFormat('en-US', {
    useGrouping: grouped,
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);
  return text === '-0' ? '0' : text;
}

function percentSign(value: number, text: string, signed: boolean): string {
  if (text === '0') {
    return '';
  }
  if (value < 0) {
    return '-';
  }
  return signed ? '+' : '';
}

export function adaptivePercent(value: number, signed = false): string {
  const magnitude = Math.abs(value);
  const digits = percentDigits(magnitude);
  const text =
    magnitude > 0 && magnitude < 1e-20 ? String(magnitude) : decimalText(magnitude, digits, false);
  return `${percentSign(value, text, signed)}${text}%`;
}

export function percentDigits(magnitude: number): number {
  if (magnitude >= 100) {
    return 0;
  }
  if (magnitude >= 10) {
    return 1;
  }
  if (magnitude === 0) {
    return 2;
  }
  return Math.min(20, Math.max(2, Math.ceil(-Math.log10(magnitude))));
}

export function cnyPresentation(value: number, mobile: boolean, locale?: string): string {
  return scaledText(value, 'cny-adaptive', '', mobile, locale);
}

export function usdPresentation(value: number, locale?: string): string {
  return scaledText(value, 'usd-adaptive', '', false, locale);
}

function countPresentation(value: number, unit: string, locale?: string): string {
  return scaledText(value, 'count-adaptive', unit, false, locale);
}

function resourcePresentation(value: number, unit: string, locale?: string): string {
  return scaledText(value, 'resource-adaptive', unit, false, locale);
}

/** Normalize the declared input prefix, retaining bit/byte and per-second dimensions. */
export function bytePresentation(value: number, unit = 'Bytes'): string {
  return scaledText(value, 'bytes-adaptive', unit);
}

function minutesPresentation(value: number, locale?: string): string {
  return scaledText(value, 'minutes-adaptive', '', false, locale);
}

function scaledText(
  value: number,
  format: ValueFormat,
  unit = '',
  mobile = false,
  locale?: string,
): string {
  const scale = numericScale(format, Math.abs(value), unit, mobile, locale);
  if (!scale) {
    throw new TypeError('A scaled value requires a numeric scale.');
  }
  const body = decimalText(Math.abs(value) / scale.divisor, scale.digits, scale.grouped);
  const sign = value < 0 && body !== '0' ? '-' : '';
  return `${sign}${scale.prefix ?? ''}${body}${scale.space ? ' ' : ''}${scale.unit}`;
}

export function adaptiveNumericText(
  value: number,
  format: ValueFormat,
  unit = '',
  mobile = false,
  locale?: string,
): string | undefined {
  switch (format) {
    case 'cny-adaptive':
      return cnyPresentation(value, mobile, locale);
    case 'usd-adaptive':
      return usdPresentation(value, locale);
    case 'percent-adaptive':
      return adaptivePercent(value);
    case 'percent-adaptive-signed':
      return adaptivePercent(value, true);
    case 'count-adaptive':
      return countPresentation(value, unit, locale);
    case 'resource-adaptive':
      return resourcePresentation(value, unit, locale);
    case 'bytes-adaptive':
      return bytePresentation(value, unit || 'Bytes');
    case 'minutes-adaptive':
      return minutesPresentation(value, locale);
    case 'messages-adaptive':
      return scaledText(value, format, '', false, locale);
    case 'billing-hours':
      return scaledText(value, format, '', false, locale);
    default:
      return undefined;
  }
}

export function formatIncludesUnit(format?: ValueFormat): boolean {
  return (
    /^(?:(?:cny|usd)-adaptive(?:-trimmed(?:-no-yuan)?|-km)?|(?:count|resource|bytes|minutes|messages)-adaptive)$/.test(
      typeof format === 'string' ? format : '',
    ) || format === 'billing-hours'
  );
}
