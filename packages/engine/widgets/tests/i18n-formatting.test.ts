import { describe, expect, it } from 'vitest';
import { numericAxisPresentation } from '../src/shared/charts/chart-axis-presentation';
import { appendDisplayUnit, seriesDisplayName } from '../src/shared/formatting/display-unit';
import { fieldUnitText } from '../src/shared/formatting/field-presentation';
import { numericScale } from '../src/shared/formatting/numeric-scale';
import { formatValue } from '../src/shared/formatting/value-format';

describe('engine i18n numeric and unit formatting (ADR-0133)', (): void => {
  it('converts non-money scales to K / 10K / M / 100M / B and hides Chinese quantifiers in English', (): void => {
    // 2.5万家 -> 25K (hides 家)
    expect(formatValue(25_000, 'count-adaptive', '—', { unit: '家', locale: 'zh-CN' })).toBe('2.5万家');
    expect(formatValue(25_000, 'count-adaptive', '—', { unit: '家', locale: 'en-US' })).toBe('25K');
    expect(formatValue(25_500, 'count-adaptive', '—', { unit: '家', locale: 'en-US' })).toBe('25.5K');
    expect(formatValue(0, 'count-adaptive', '—', { unit: '家', locale: 'en-US' })).toBe('0');
    expect(formatValue(-25_000, 'count-adaptive', '—', { unit: '家', locale: 'en-US' })).toBe('-25K');
    expect(formatValue(null, 'count-adaptive', '—', { unit: '家', locale: 'en-US' })).toBe('—');

    // compact-wan & compact-yi map to K / M / B from base numeric value
    expect(formatValue(10_000, 'compact-wan-0', '—', { locale: 'en-US' })).toBe('10K');
    expect(formatValue(1_000_000, 'compact-wan-0', '—', { locale: 'en-US' })).toBe('1M');
    expect(formatValue(100_000_000, 'compact-yi-1', '—', { locale: 'en-US' })).toBe('100M');
    expect(formatValue(1_200_000_000, 'compact-yi-1', '—', { locale: 'en-US' })).toBe('1.2B');
    expect(formatValue(12_350_000, 'compact-million-2', '—', { locale: 'en-US' })).toBe('12.35M');
  });

  it('localizes money formats without exchange-rate conversion and fixes USD small amounts', (): void => {
    expect(formatValue(9_500, 'usd-adaptive', '—', { locale: 'zh-CN' })).toBe('9,500美元');
    expect(formatValue(9_500, 'usd-adaptive', '—', { locale: 'en-US' })).toBe('$9.5K');
    expect(formatValue(850, 'usd-adaptive', '—', { locale: 'en-US' })).toBe('$850');
    expect(formatValue(1_500_000_000, 'usd-adaptive', '—', { locale: 'en-US' })).toBe('$1.5B');

    expect(formatValue(25_000, 'cny-adaptive', '—', { locale: 'en-US' })).toBe('¥25K');
    expect(formatValue(-1_500_000, 'cny-adaptive', '—', { locale: 'en-US' })).toBe('-¥1.5M');
    expect(formatValue(500, 'cny-adaptive-trimmed-no-yuan', '—', { locale: 'en-US' })).toBe('500');
  });

  it('localizes percentage points to lowercase p and translates real measurement units', (): void => {
    expect(formatValue(1.2, 'points-1-signed', '—', { locale: 'zh-CN' })).toBe('+1.2P');
    expect(formatValue(1.2, 'points-1-signed', '—', { locale: 'en-US' })).toBe('+1.2p');
    expect(formatValue(0.05, 'yoy-p-signed', '—', { locale: 'en-US' })).toBe('+5p');
    expect(formatValue(600, 'points-1-signed', '—', { locale: 'en-US' })).toBe('>500p');

    expect(formatValue(25_000, 'minutes-adaptive', '—', { locale: 'en-US' })).toBe('25K min');
    expect(formatValue(5_400, 'billing-hours', '—', { locale: 'en-US' })).toBe('1.5h');
    expect(formatValue(2_000, 'resource-adaptive', '—', { unit: '核', locale: 'en-US' })).toBe('2K cores');
    expect(formatValue(2_048, 'bytes-adaptive', '—', { unit: 'KB/s', locale: 'en-US' })).toBe('2 MB/s');

    // Display unit helpers hide Chinese quantifiers and translate 天 -> d
    expect(appendDisplayUnit('3.5', 3.5, '天', 'number-1', 'en-US')).toBe('3.5 d');
    expect(appendDisplayUnit('12', 12, '人', 'number-0', 'en-US')).toBe('12');
    expect(appendDisplayUnit('12', 12, '次', 'number-0', 'en-US')).toBe('12');
    expect(fieldUnitText('天', 'number-1', '3.5', 'en-US')).toBe('d');
    expect(fieldUnitText('家', 'number-0', '12', 'en-US')).toBeUndefined();
    expect(seriesDisplayName('Avg Duration', '天', 'en-US')).toBe('Avg Duration (d)');
    expect(seriesDisplayName('Customers', '家', 'en-US')).toBe('Customers');
  });

  it('selects consistent axis numericScale for en-US and zh-CN', (): void => {
    expect(numericScale('compact-wan-0', 50_000, '', false, 'zh-CN')?.unit).toBe('万');
    expect(numericScale('compact-wan-0', 50_000, '', false, 'en-US')).toMatchObject({ divisor: 1e3, unit: 'K' });
  });

  it('localizes chart value-axis headings and tick numbers in English', (): void => {
    const countAxis = numericAxisPresentation(
      [{ format: 'count-adaptive', unit: '家', displayUnit: '家', magnitude: 180_000 }],
      'en-US',
    );
    expect(countAxis.name).toBe('K');
    expect(countAxis.axisLabel.formatter(25_000)).toBe('25');

    const billionAxis = numericAxisPresentation(
      [{ format: 'compact-yi-1', magnitude: 3_500_000_000 }],
      'en-US',
    );
    expect(billionAxis.name).toBe('B');
    expect(billionAxis.axisLabel.formatter(1_200_000_000)).toBe('1.2');

    const pointsAxis = numericAxisPresentation(
      [{ format: 'points-1-signed', magnitude: 2.4 }],
      'en-US',
    );
    expect(pointsAxis.name).toBe('p');

    const cnyAxis = numericAxisPresentation(
      [{ format: 'cny-adaptive-trimmed', magnitude: 120_000_000 }],
      'en-US',
    );
    expect(cnyAxis.name).toBe('¥M');

    const usdAxis = numericAxisPresentation(
      [{ format: 'usd-adaptive', magnitude: 15_000_000 }],
      'en-US',
    );
    expect(usdAxis.name).toBe('$M');
  });

  it('handles compositional units (位, 万位, 万天, 万元) cleanly in English', (): void => {
    expect(fieldUnitText('位', 'number-0', '12', 'en-US')).toBeUndefined();
    expect(fieldUnitText('万位', 'number-1', '1.2', 'en-US')).toBe('10K');
    expect(fieldUnitText('万天', 'number-1', '1.2', 'en-US')).toBe('10K d');
    expect(appendDisplayUnit('12', 12, '位', 'number-0', 'en-US')).toBe('12');
    expect(appendDisplayUnit('1.5', 1.5, '万位', 'number-1', 'en-US')).toBe('1.5 10K');
    expect(seriesDisplayName('Users', '位', 'en-US')).toBe('Users');
    expect(seriesDisplayName('Users', '万位', 'en-US')).toBe('Users (10K)');
  });
});
