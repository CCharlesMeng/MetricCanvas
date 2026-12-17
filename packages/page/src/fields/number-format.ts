import type { ValueFormat } from './field';

function parsePrecisionDigits(precision?: string): number | undefined {
  if (precision === undefined) {
    return undefined;
  }
  return precision === 'grouped' ? 3 : Number(precision);
}

/** Basic number presets share precision, grouping and signs across screen and XLSX. */
export function basicNumberFormat(
  format?: ValueFormat,
): { digits?: number; grouped: boolean; signed: boolean } | undefined {
  if (typeof format !== 'string') {
    return undefined;
  }
  const match =
    /^number(?:-(?<precision>[0-5]|grouped))?(?<ungrouped>-ungrouped)?(?<signed>-signed)?$/.exec(
      format,
    );
  if (!match?.groups) {
    return undefined;
  }
  const { precision, ungrouped, signed } = match.groups;
  return {
    digits: parsePrecisionDigits(precision),
    grouped: !ungrouped,
    signed: Boolean(signed),
  };
}
