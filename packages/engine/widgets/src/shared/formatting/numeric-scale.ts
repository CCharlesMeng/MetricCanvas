import { isEnglishLocale, type ValueFormat } from '@metriccanvas/page/internal';
import { adaptiveMoneyScale } from './adaptive-money-format';
import { currentWidgetLocale } from '../contexts/locale-context';

export interface NumericScale {
  divisor: number;
  unit: string;
  digits: number;
  grouped: boolean;
  space?: boolean;
  prefix?: string;
}

const scale = (divisor: number, unit: string, digits: number, prefix?: string): NumericScale => ({
  divisor,
  unit,
  digits,
  grouped: true,
  ...(prefix ? { prefix } : {}),
});

const fixedZh: Readonly<Record<string, NumericScale>> = {
  'compact-wan-0': scale(1e4, '万', 0),
  'compact-wan-1': scale(1e4, '万', 1),
  'compact-million-0': scale(1e6, '百万', 0),
  'compact-million-1': scale(1e6, '百万', 1),
  'compact-million-2': scale(1e6, '百万', 2),
  'compact-yi-1': scale(1e8, '亿', 1),
  'billing-hours': scale(3600, '小时', 2),
};

const fixedEn: Readonly<Record<string, NumericScale>> = {
  'compact-million-0': scale(1e6, 'M', 0),
  'compact-million-1': scale(1e6, 'M', 1),
  'compact-million-2': scale(1e6, 'M', 2),
  'billing-hours': scale(3600, 'h', 2),
};

/** 英文非金额与通用缩放档位（ADR-0133：1K / 10K / 1M / 100M / 1B）。 */
function enCompactScale(magnitude: number, suffix = '', prefix?: string): NumericScale {
  if (magnitude < 1e3) {
    return scale(1, suffix, 0, prefix);
  }
  if (magnitude < 1e6) {
    return scale(1e3, `K${suffix}`, magnitude < 1e5 ? 1 : 0, prefix);
  }
  if (magnitude < 1e9) {
    return scale(1e6, `M${suffix}`, magnitude < 1e8 ? 1 : 0, prefix);
  }
  return scale(1e9, `B${suffix}`, 1, prefix);
}

function cnyScale(magnitude: number, mobile: boolean, english: boolean): NumericScale {
  if (english) {
    return enCompactScale(magnitude, '', '¥');
  }
  if (magnitude < 1e4) {
    return scale(1, '元', 0);
  }
  if (magnitude < 1e5) {
    return scale(1e4, '万', mobile ? 1 : 2);
  }
  if (magnitude < 1e8) {
    return scale(1e4, '万', 0);
  }
  if (magnitude < 1e9) {
    return scale(1e8, '亿', 2);
  }
  return scale(1e8, '亿', 1);
}

function usdScale(magnitude: number, english: boolean): NumericScale {
  if (english) {
    return enCompactScale(magnitude, '', '$');
  }
  if (magnitude < 1e4) {
    return scale(1, '美元', 0);
  }
  if (magnitude < 1e6) {
    return scale(1e3, 'K', 1);
  }
  if (magnitude < 1e8) {
    return scale(1e3, 'K', 0);
  }
  return scale(1e6, 'M', 0);
}

function countScale(magnitude: number, unit: string, english: boolean): NumericScale {
  if (english) {
    return enCompactScale(magnitude);
  }
  if (magnitude < 1e4) {
    return scale(1, unit, 0);
  }
  return scale(1e4, `万${unit}`, magnitude < 1e5 ? 1 : 0);
}

const EN_RESOURCE_SUFFIX: Readonly<Record<string, string>> = {
  核: ' cores',
  卡: ' cards',
  台: '',
};

function resourceScale(magnitude: number, unit: string, english: boolean): NumericScale {
  if (english) {
    const suffix = EN_RESOURCE_SUFFIX[unit.trim()] ?? (unit ? ` ${unit}` : '');
    return enCompactScale(magnitude, suffix);
  }
  if (magnitude < 1e4) {
    return scale(1, unit, 0);
  }
  return magnitude < 1e8 ? scale(1e4, `万${unit}`, 2) : scale(1e8, `亿${unit}`, 2);
}

function minuteScale(magnitude: number, english: boolean): NumericScale {
  if (english) {
    return enCompactScale(magnitude, ' min');
  }
  if (magnitude < 1000) {
    return scale(1, '分钟', 0);
  }
  return magnitude < 10000 ? scale(1000, '千分钟', 2) : scale(10000, '万分钟', 2);
}

function messageScale(magnitude: number, english: boolean): NumericScale {
  if (english) {
    return enCompactScale(magnitude);
  }
  return magnitude < 10000 ? scale(1, '条', 0) : scale(10000, '万条', 2);
}

function byteScale(magnitude: number, unit: string): NumericScale {
  const match =
    /^(?<prefix>[KMGTPEZY]?)(?<unitName>Bytes|bytes|B|bits|bit|b)(?<rate>\/s|ps)?$/.exec(unit);
  if (!match?.groups) {
    return { ...scale(1, unit, 2), space: true };
  }
  const prefixes = ['', 'K', 'M', 'G', 'T', 'P', 'E', 'Z', 'Y'];
  const input = prefixes.indexOf(match.groups.prefix ?? '');
  const exponent = magnitude === 0 ? 0 : Math.floor((Math.log2(magnitude) / 10) + input);
  const output = Math.max(0, Math.min(8, exponent));
  const bit = ['bit', 'bits', 'b'].includes(match.groups.unitName ?? '');
  let suffix: string;
  if (output === 0) {
    suffix = bit ? 'bits' : 'Bytes';
  } else {
    suffix = `${prefixes[output]}${bit ? 'b' : 'B'}`;
  }
  return {
    ...scale(1024 ** (output - input), `${suffix}${match.groups.rate ? '/s' : ''}`, output === 0 ? 0 : 2),
    space: true,
  };
}

type AdaptiveSelector = (
  magnitude: number,
  unit: string,
  mobile: boolean,
  english: boolean,
) => NumericScale;

const adaptive: Readonly<Record<string, AdaptiveSelector>> = {
  'cny-adaptive': (magnitude, _unit, mobile, english): NumericScale => cnyScale(magnitude, mobile, english),
  'usd-adaptive': (magnitude, _unit, _mobile, english): NumericScale => usdScale(magnitude, english),
  'count-adaptive': (magnitude, unit, _mobile, english): NumericScale => countScale(magnitude, unit, english),
  'resource-adaptive': (magnitude, unit, _mobile, english): NumericScale =>
    resourceScale(magnitude, unit, english),
  'bytes-adaptive': (magnitude, unit): NumericScale => byteScale(magnitude, unit || 'Bytes'),
  'minutes-adaptive': (magnitude, _unit, _mobile, english): NumericScale => minuteScale(magnitude, english),
  'messages-adaptive': (magnitude, _unit, _mobile, english): NumericScale => messageScale(magnitude, english),
};

const EN_ADAPTIVE_FIXED = new Set(['compact-wan-0', 'compact-wan-1', 'compact-yi-1']);

function fixedLocaleScale(
  format: string,
  magnitude: number,
  english: boolean,
): NumericScale | undefined {
  if (!english) {
    return fixedZh[format];
  }
  if (EN_ADAPTIVE_FIXED.has(format)) {
    return enCompactScale(magnitude);
  }
  return fixedEn[format];
}

/** Select a scale independently from rendering text, so an axis can freeze it for every tick. */
export function numericScale(
  format: ValueFormat | undefined,
  magnitude: number,
  unit = '',
  mobile = false,
  locale?: string,
): NumericScale | undefined {
  if (typeof format !== 'string') {
    return undefined;
  }
  const activeLocale = currentWidgetLocale(locale);
  const english = isEnglishLocale(activeLocale);
  const fixed = fixedLocaleScale(format, magnitude, english);
  if (fixed) {
    return fixed;
  }
  if (
    format === 'cny-adaptive-trimmed' ||
    format === 'cny-adaptive-trimmed-no-yuan' ||
    format === 'usd-adaptive-km'
  ) {
    return { ...adaptiveMoneyScale(format, magnitude, activeLocale), grouped: true };
  }
  return adaptive[format]?.(magnitude, unit, mobile, english);
}
