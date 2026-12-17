import { absoluteDisplayText } from './absolute-display-limit';
import type {
  ColorRule,
  FieldValue,
  MetricCardChange,
  TableColumn,
  ValueFormat,
} from '@metriccanvas/page/internal';
import { finiteNumber, isSignedNumberFormat, valuePolarity } from './value-format';

type ValueColorTone = 'red' | 'green';

interface ColorInput {
  color?: ValueColorTone;
  value?: FieldValue;
}

export type ValueColor = ColorInput['color'];

/** Both numeric consumers share theme tokens and identical fallback shades. */
export function valueColorStyle(color?: ValueColorTone): string | undefined {
  if (color === 'red') {
    return 'var(--mc-color-negative, #f5222d)';
  }
  if (color === 'green') {
    return 'var(--mc-color-positive, #52c41a)';
  }
  return undefined;
}

export function valueColor(
  value: ColorInput['value'],
  rule: ColorRule,
  format?: ValueFormat,
): ValueColor {
  const numeric = finiteNumber(value);
  if (numeric === undefined) {
    return undefined;
  }
  if (rule.mode === 'fixed') {
    return rule.color;
  }
  const polarity = valuePolarity(numeric, format);
  if (polarity === 'positive') {
    return rule.positive;
  }
  return polarity === 'negative' ? rule.negative : undefined;
}

/** Explicit rules win only on validated inputs; old pages keep their documented color behavior. */
export function tableValueColor(
  value: ColorInput['value'],
  column: TableColumn,
  format?: ValueFormat,
): ValueColor {
  const polarityFormat =
    absoluteDisplayText(value, column.absoluteDisplayLimit) === undefined ? format : undefined;
  if (column.colorRule) {
    return valueColor(value, column.colorRule, polarityFormat);
  }
  return column.visual === 'signed' ? legacyColor(value, polarityFormat) : undefined;
}

export function changeValueColor(
  value: ColorInput['value'],
  change: MetricCardChange,
  format?: ValueFormat,
): ValueColor {
  if (change.colorRule) {
    return valueColor(value, change.colorRule, format);
  }
  if (
    (isSignedNumberFormat(format) || format === 'yoy-p-signed') &&
    valuePolarity(value, format) === 'neutral'
  ) {
    return undefined;
  }
  if (change.tone === 'neutral') {
    return undefined;
  }
  if (change.tone === 'positive') {
    return 'green';
  }
  if (change.tone === 'danger') {
    return 'red';
  }
  return legacyColor(value, format);
}

function legacyColor(value?: FieldValue, format?: ValueFormat): ValueColor {
  const polarity = valuePolarity(value, format);
  if (polarity === 'positive') {
    return 'green';
  }
  return polarity === 'negative' ? 'red' : undefined;
}
