import type { ValueFormat } from './field';

/** Basic number presets share precision, grouping and signs across screen and XLSX. */
export function basicNumberFormat(
  format: ValueFormat | undefined,
): { digits: number | undefined; grouped: boolean; signed: boolean } | undefined {
  if (typeof format !== 'string') {
    return undefined;
  }
  const match = /^number(?:-([0-5]|grouped))?(-ungrouped)?(-signed)?$/.exec(format);
  if (!match) {
    return undefined;
  }
  let digits: number | undefined;
  if (match[1] === 'grouped') {
    digits = 3;
  } else if (match[1] !== undefined) {
    digits = Number(match[1]);
  }
  return {
    digits,
    grouped: !match[2],
    signed: !!match[3],
  };
}
