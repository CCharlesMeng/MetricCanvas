import { describe, expect, it } from 'vitest';
import { formatValue, hasDisplayValue, valuePolarity } from '../src/shared/formatting/value-format';

describe('缺省文案判定', (): void => {
  it.each([null, undefined, NaN, Infinity, -Infinity])('缺失值 %s 使用缺省文案', (value): void => {
    expect(hasDisplayValue(value)).toBe(false);
    expect(formatValue(value, 'number', '暂无')).toBe('暂无');
  });

  it.each([0, false, '', '—', '暂无'])('真实值 %s 不因文案相同而被禁用', (value): void => {
    expect(hasDisplayValue(value)).toBe(true);
    expect(formatValue(value, 'text', '暂无')).toBe(String(value));
  });
});

describe('formatValue', (): void => {
  it('无格式数字默认千分位，文本与空值保持', (): void => {
    expect(formatValue(1234.5)).toBe('1,234.5');
    expect(formatValue('06-23')).toBe('06-23');
    expect(formatValue(null)).toBe('—');
    expect(formatValue(undefined)).toBe('—');
  });

  it('按封闭预设格式化精度和千分位', (): void => {
    expect(formatValue(123456.789, 'number-2')).toBe('123,456.79');
    expect(formatValue(123456.789, 'number-grouped')).toBe('123,456.789');
  });

  it('压缩万/亿并保留数量级单位，供排行等组件继承', (): void => {
    expect(formatValue(1_070_000, 'compact-wan-0')).toBe('107万');
    expect(formatValue(866_160_000_000, 'compact-yi-1')).toBe('8,661.6亿');
  });

  it.each([
    [1_234_567, 'compact-million-0', '1百万'],
    [1_234_567, 'compact-million-1', '1.2百万'],
    [1_234_567, 'compact-million-2', '1.23百万'],
    [-1_235_000, 'compact-million-2', '-1.24百万'],
    [1_234_567_890, 'compact-million-2', '1,234.57百万'],
    [0, 'compact-million-2', '0百万'],
    [500_000, 'compact-million-1', '0.5百万'],
    ['2500000', 'compact-million-2', '2.5百万'],
    [null, 'compact-million-2', '—'],
    ['暂无', 'compact-million-2', '暂无'],
  ] as const)('百万格式 %s / %s → %s', (value, format, expected): void => {
    expect(formatValue(value, format)).toBe(expected);
  });

  it.each([
    [9_999, '9,999元'],
    [10_000, '1万'],
    [99_999, '10万'],
    [100_000, '10万'],
    [99_999_999, '10,000万'],
    [100_000_000, '1亿'],
    [999_999_999, '10亿'],
    [1_000_000_000, '10亿'],
    [-9_999, '-9,999元'],
    [-10_000, '-1万'],
    [-99_999, '-10万'],
    [-100_000, '-10万'],
    [-99_999_999, '-10,000万'],
    [-100_000_000, '-1亿'],
    [-999_999_999, '-10亿'],
    [-1_000_000_000, '-10亿'],
  ] as const)('cny-adaptive 按原始绝对值为 %s 选档后得到 %s', (value, expected): void => {
    expect(formatValue(value, 'cny-adaptive')).toBe(expected);
  });

  it('cny-adaptive 处理小数、零、空值与非有限值回退', (): void => {
    expect(formatValue(12.6, 'cny-adaptive')).toBe('13元');
    expect(formatValue(-12.6, 'cny-adaptive')).toBe('-13元');
    expect(formatValue(0, 'cny-adaptive')).toBe('0元');
    expect(formatValue(-0, 'cny-adaptive')).toBe('0元');
    expect(formatValue(null, 'cny-adaptive')).toBe('—');
    expect(formatValue(Number.NaN, 'cny-adaptive')).toBe('—');
    expect(formatValue(Number.POSITIVE_INFINITY, 'cny-adaptive')).toBe('—');
  });

  it('百分比不乘 100,并接受数据快照中的数值字符串', (): void => {
    expect(formatValue(4.24, 'percent-2')).toBe('4.24%');
    expect(formatValue(4.24, 'percent-2-signed')).toBe('+4.24%');
    expect(formatValue('-2.52', 'percent-2-signed')).toBe('-2.52%');
  });

  it('空值统一显示占位符', (): void => {
    expect(formatValue(null, 'number')).toBe('—');
  });

  it('支持日期完整值与 Tokens 趋势所需 MM-DD', (): void => {
    expect(formatValue('2026-06-23T08:30:00+08:00', 'date')).toBe('2026-06-23');
    expect(formatValue('2026-06-23T08:30:00+08:00', 'date-month-day')).toBe('06-23');
  });
});

describe('valuePolarity', (): void => {
  it.each([
    ['number-2-signed', 1234.5678, '+1,234.57', 'positive'],
    ['number-2-signed', -1234.5678, '-1,234.57', 'negative'],
    ['number-2-signed', 0.004, '0', 'neutral'],
    ['number-2-signed', '-0.004', '0', 'neutral'],
    ['number-2-signed', 0.005, '+0.01', 'positive'],
    ['number-2-signed', -0.005, '-0.01', 'negative'],
    ['number-grouped-signed', 1234.5678, '+1,234.568', 'positive'],
    ['number-grouped-signed', '-1234.5678', '-1,234.568', 'negative'],
    ['number-grouped-signed', 0.0004, '0', 'neutral'],
    ['number-grouped-signed', -0.0004, '0', 'neutral'],
    ['number-grouped-signed', 0.0005, '+0.001', 'positive'],
    ['number-grouped-signed', -0.0005, '-0.001', 'negative'],
    ['number-grouped-signed', 1000, '+1,000', 'positive'],
    ['number-grouped-signed', -1000, '-1,000', 'negative'],
  ] as const)('%s renders %s with matching displayed polarity', (format, value, text, polarity): void => {
    expect(formatValue(value, format)).toBe(text);
    expect(valuePolarity(value, format)).toBe(polarity);
  });
  it.each([
    'number-signed',
    'number-1-signed',
    'number-2-signed',
    'number-grouped-signed',
  ] as const)('%s handles missing and negative zero', (format): void => {
    for (const value of [null, undefined, NaN, Infinity]) {
      expect(formatValue(value, format, '暂无')).toBe('暂无');
      expect(valuePolarity(value, format)).toBe('neutral');
    }
    expect(formatValue(-0, format)).toBe(formatValue(0, format));
    expect(formatValue(-0, format)).not.toMatch(/^[+-]/);
  });
  it.each([
    [1.24, '+1.2', 'positive'],
    [-1.24, '-1.2', 'negative'],
    [0.04, '0', 'neutral'],
    [-0.04, '0', 'neutral'],
    [0.05, '+0.1', 'positive'],
    [-0.05, '-0.1', 'negative'],
    [0, '0', 'neutral'],
    [-0, '0', 'neutral'],
    ['0.04', '0', 'neutral'],
    ['-0.05', '-0.1', 'negative'],
    [null, '—', 'neutral'],
    [Infinity, '—', 'neutral'],
    [NaN, '—', 'neutral'],
  ] as const)('signed decimal text and direction agree for %s', (value, text, polarity): void => {
    expect(formatValue(value, 'number-1-signed')).toBe(text);
    expect(valuePolarity(value, 'number-1-signed')).toBe(polarity);
  });
  it('preserves unrounded number precision and keeps old formats unchanged', (): void => {
    expect(formatValue(3, 'number-signed')).toBe('+3');
    expect(formatValue('-3', 'number-signed')).toBe('-3');
    expect(formatValue(-0, 'number-signed')).toBe('0');
    expect(formatValue(0.04, 'number-signed')).toBe('+0.04');
    expect(formatValue(-0.04, 'number-signed')).toBe('-0.04');
    expect(formatValue(null, 'number-signed', '暂无')).toBe('暂无');
    expect(valuePolarity(-0.04, 'number-1')).toBe('negative');
    expect(formatValue(0.004, 'percent-2-signed')).toBe('+0%');
  });
  it('按数值及数值字符串返回语义状态', (): void => {
    expect(valuePolarity(4.24)).toBe('positive');
    expect(valuePolarity('-2.52')).toBe('negative');
    expect(valuePolarity(0)).toBe('neutral');
    expect(valuePolarity(null)).toBe('neutral');
    expect(valuePolarity('暂无')).toBe('neutral');
  });
});

it('IOC F9 preserves zero and negative values while binding-specific missing text stays presentation-only', (): void => {
  expect(formatValue(null, 'number', '暂无数据')).toBe('暂无数据');
  expect(formatValue(undefined, 'number', '暂无数据')).toBe('暂无数据');
  expect(formatValue(0, 'number', '暂无数据')).toBe('0');
  expect(formatValue(-1200, 'number-grouped', '暂无数据')).toBe('-1,200');
  expect(formatValue(0.5, 'percent-1')).toBe('0.5%');
  expect(formatValue(50, 'percent-1')).toBe('50%');
  expect(formatValue(Infinity, 'number', '暂无数据')).toBe('暂无数据');
});

it('formats percentage point differences without scaling and with rounded neutral zero', (): void => {
  expect(formatValue(10, 'points-1-signed')).toBe('+10P');
  expect(formatValue(-2.56, 'points-1-signed')).toBe('-2.6P');
  expect(formatValue(-0.04, 'points-1-signed')).toBe('0P');
  expect(formatValue(499.99, 'points-1-signed')).toBe('+500P');
  expect(formatValue(-499.99, 'points-1-signed')).toBe('-500P');
  expect(formatValue(500, 'points-1-signed')).toBe('+500P');
  expect(formatValue(-500, 'points-1-signed')).toBe('-500P');
  expect(formatValue(500.01, 'points-1-signed')).toBe('>500P');
  expect(formatValue(-500.01, 'points-1-signed')).toBe('<-500P');
  expect(formatValue(null, 'points-1-signed')).toBe('—');
});

it.each([
  [12, 'number-1', '12'],
  [12, 'number-2', '12'],
  [-12, 'number-2', '-12'],
  [0, 'number-2', '0'],
  ['12.0', 'number-1', '12'],
  [50, 'percent-1', '50%'],
  [100, 'percent-2', '100%'],
  [0, 'percent-2', '0%'],
  [-50, 'percent-2-signed', '-50%'],
  [50, 'percent-2-signed', '+50%'],
  [12, 'number-1-signed', '+12'],
  [10, 'points-1-signed', '+10P'],
  [10000, 'compact-wan-1', '1万'],
  [1000000, 'compact-million-2', '1百万'],
  [100000000, 'compact-yi-1', '1亿'],
  [10000, 'cny-adaptive', '1万'],
  [12, 'usd-adaptive', '12美元'],
  [11.999, 'number-2', '12'],
  [12.5, 'number-2', '12.5'],
  [12.5, 'percent-2', '12.5%'],
] as const)('integer display %s / %s → %s', (value, format, expected): void => {
  expect(formatValue(value, format)).toBe(expected);
});

it.each([null, undefined, NaN, Infinity, -Infinity])(
  'missing %s uses a single em dash',
  (value): void => {
    expect(formatValue(value)).toBe('—');
    expect(formatValue(value, 'percent-2')).toBe('—');
    expect(formatValue(value, 'number-2', '暂无')).toBe('暂无');
  },
);

it.each(['--', '—', '- -'])(
  'legacy missing placeholder %s uses a single em dash',
  (missingText): void => {
    expect(formatValue(null, 'percent-1', missingText)).toBe('—');
    expect(formatValue(0, 'percent-1', missingText)).toBe('0%');
    expect(formatValue(missingText, 'text', missingText)).toBe(missingText);
  },
);

it.each([
  [1.2, 'number-2', '1.2'],
  [12.5, 'percent-2', '12.5%'],
  [-12.5, 'percent-2-signed', '-12.5%'],
  [12.5, 'number-2-signed', '+12.5'],
  [25000, 'cny-adaptive', '2.5万'],
  [12.5, 'usd-adaptive', '13美元'],
  [2500000, 'compact-million-2', '2.5百万'],
] as const)(
  'fractional display also strips trailing zeroes: %s / %s',
  (value, format, expected): void => {
    expect(formatValue(value, format)).toBe(expected);
  },
);
