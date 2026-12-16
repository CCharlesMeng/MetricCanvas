import { expect, it } from 'vitest';
import { valueFormatPresets } from '@metriccanvas/page/internal';
import { formatValue } from '../src/shared/formatting/value-format';
import { formatChartNumber } from '../src/shared/charts/chart-option';
import { formatTableCell } from '../src/components/table/model/cell-presentation';

it.each(valueFormatPresets)(
  '%s renders actual missing values as a single em dash',
  (format): void => {
    for (const value of [null, undefined, NaN, Infinity, -Infinity]) {
      expect(formatValue(value, format)).toBe('—');
      expect(formatTableCell(value, format)).toBe('—');
      expect(formatChartNumber(value, { format, unit: '%', displayUnit: '天' })).toBe('—');
    }
  },
);
it.each(['—', '–', '-', '- -', '--', '--%', '- -%'])(
  'normalizes legacy missing placeholder %s without rewriting real strings',
  (text): void => {
    expect(formatValue(null, 'percent-1', text)).toBe('—');
    expect(formatChartNumber(null, { format: 'percent-1', missingText: text })).toBe('—');
    expect(formatValue(text, 'text')).toBe(text);
    expect(formatChartNumber(text, { format: 'text' })).toBe(text);
  },
);
it('retains real zero, false and declared business text', (): void => {
  expect(formatValue(0, 'percent-1')).toBe('0%');
  expect(formatValue(false)).toBe('false');
  expect(formatValue(null, 'number', '暂无数据')).toBe('暂无数据');
});
