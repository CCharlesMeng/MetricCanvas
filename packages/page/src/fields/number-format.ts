import type { ValueFormat } from './field';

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
  let digits: number | undefined;
  if (precision === 'grouped') {
    digits = 3;
  } else if (precision !== undefined) {
    digits = Number(precision);
  }
  return {
    digits,
    grouped: !ungrouped,
    signed: Boolean(signed),
  };
}
