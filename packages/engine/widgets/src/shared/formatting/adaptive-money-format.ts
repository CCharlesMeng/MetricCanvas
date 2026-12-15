import { isEnglishLocale } from '@metriccanvas/page/internal';

type AdaptiveMoneyFormat =
  | 'cny-adaptive-trimmed'
  | 'cny-adaptive-trimmed-no-yuan'
  | 'usd-adaptive-km';
export interface MoneyBand {
  divisor: number;
  digits: number;
  unit: string;
  prefix?: string;
}

export function adaptiveMoneyScale(
  format: AdaptiveMoneyFormat,
  magnitude: number,
  locale?: string,
): MoneyBand {
  if (isEnglishLocale(locale)) {
    return format === 'usd-adaptive-km'
      ? usdBandEn(magnitude)
      : cnyBandEn(magnitude, format === 'cny-adaptive-trimmed');
  }
  return format === 'usd-adaptive-km'
    ? usdBand(magnitude)
    : cnyBand(magnitude, format === 'cny-adaptive-trimmed');
}

// 使用原始绝对值选档；显示舍入不触发第二次选档。
function cnyBand(magnitude: number, withYuan: boolean): MoneyBand {
  if (magnitude < 10_000) {
    return { divisor: 1, digits: 0, unit: withYuan ? '元' : '' };
  }
  if (magnitude < 100_000) {
    return { divisor: 1e4, digits: 1, unit: '万' };
  }
  if (magnitude < 100_000_000) {
    return { divisor: 1e4, digits: 0, unit: '万' };
  }
  if (magnitude < 1_000_000_000) {
    return { divisor: 1e8, digits: 2, unit: '亿' };
  }
  return { divisor: 1e8, digits: 1, unit: '亿' };
}

function cnyBandEn(magnitude: number, withSymbol: boolean): MoneyBand {
  const prefix = withSymbol ? '¥' : '';
  if (magnitude < 1_000) {
    return { divisor: 1, digits: 0, unit: '', prefix };
  }
  if (magnitude < 100_000) {
    return { divisor: 1e3, digits: 1, unit: 'K', prefix };
  }
  if (magnitude < 1_000_000) {
    return { divisor: 1e3, digits: 0, unit: 'K', prefix };
  }
  if (magnitude < 1_000_000_000) {
    return { divisor: 1e6, digits: magnitude < 1e7 ? 2 : 1, unit: 'M', prefix };
  }
  return { divisor: 1e9, digits: 2, unit: 'B', prefix };
}

function usdBand(magnitude: number): MoneyBand {
  if (magnitude < 10_000) {
    return { divisor: 1, digits: 0, unit: '$' };
  }
  if (magnitude < 1_000_000) {
    return { divisor: 1e3, digits: 1, unit: 'K' };
  }
  if (magnitude < 100_000_000) {
    return { divisor: 1e3, digits: 0, unit: 'K' };
  }
  return { divisor: 1e6, digits: 0, unit: 'M' };
}

function usdBandEn(magnitude: number): MoneyBand {
  if (magnitude < 1_000) {
    return { divisor: 1, digits: 0, unit: '', prefix: '$' };
  }
  if (magnitude < 1_000_000) {
    return { divisor: 1e3, digits: magnitude < 100_000 ? 1 : 0, unit: 'K', prefix: '$' };
  }
  if (magnitude < 1_000_000_000) {
    return { divisor: 1e6, digits: magnitude < 10_000_000 ? 1 : 0, unit: 'M', prefix: '$' };
  }
  return { divisor: 1e9, digits: 1, unit: 'B', prefix: '$' };
}

/** 对绝对值舍入后恢复符号，零不带负号；不修改原始金额或执行换汇。 */
export function formatAdaptiveMoney(
  value: number,
  format: AdaptiveMoneyFormat,
  locale?: string,
): string {
  const magnitude = Math.abs(value);
  const band = adaptiveMoneyScale(format, magnitude, locale);
  const body = new Intl.NumberFormat('en-US', {
    useGrouping: true,
    minimumFractionDigits: 0,
    maximumFractionDigits: band.digits,
  }).format(magnitude / band.divisor);
  const sign = value < 0 && Number(body.replaceAll(',', '')) !== 0 ? '-' : '';
  return `${sign}${band.prefix ?? ''}${body}${band.unit}`;
}
