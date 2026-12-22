import { describe, expect, it } from 'vitest';
import {
  formatCurrencyTabOption,
  isCurrencyOptionSet,
  isCurrencyTabsMode,
} from '../../src/filters/currency-tabs';

describe('currency tabs switcher formatting', (): void => {
  it('recognizes CNY/USD option pairs and rejects non-currency sets', (): void => {
    expect(
      isCurrencyOptionSet([
        { value: 'CNY', label: '人民币' },
        { value: 'USD', label: '美元' },
      ]),
    ).toBe(true);
    expect(
      isCurrencyOptionSet([
        { value: 'RMB', label: '￥' },
        { value: 'USD', label: '$' },
      ]),
    ).toBe(true);
    expect(
      isCurrencyOptionSet([
        { value: '国内', label: '国内' },
        { value: '海外', label: '海外' },
      ]),
    ).toBe(false);
    expect(
      isCurrencyTabsMode(
        [
          { value: 'CNY', label: '人民币' },
          { value: 'USD', label: '美元' },
        ],
        'select',
      ),
    ).toBe(false);
    expect(
      isCurrencyTabsMode(
        [
          { value: 'CNY', label: '人民币' },
          { value: 'USD', label: '美元' },
        ],
        'tabs',
      ),
    ).toBe(true);
  });

  it('auto-maps 人民币/美元 and CNY/USD to ￥/$ while preserving accessible title', (): void => {
    expect(formatCurrencyTabOption({ value: 'CNY', label: '人民币' }, true)).toEqual({
      text: '￥',
      title: '人民币',
      ariaLabel: '人民币',
    });
    expect(formatCurrencyTabOption({ value: 'USD', label: '美元' }, true)).toEqual({
      text: '$',
      title: '美元',
      ariaLabel: '美元',
    });
    expect(formatCurrencyTabOption({ value: 'RMB', label: '￥' }, true)).toEqual({
      text: '￥',
      title: '人民币',
      ariaLabel: '人民币',
    });
    expect(formatCurrencyTabOption({ value: 'CNY', label: '人民币' }, false)).toEqual({
      text: '人民币',
    });
  });
});
