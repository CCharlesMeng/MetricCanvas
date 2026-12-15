import { readFileSync } from 'node:fs';
import type { Page } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import { initializePageParams, seedPageParamFilters } from '../src/page-params';

function loadGroupedPage(): Page {
  const raw: unknown = JSON.parse(
    readFileSync('packages/page/fixtures/contract-valid/grouped-params-page.json', 'utf8'),
  );
  const parsed = parsePage(raw);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}

describe('seedPageParamFilters 边界行为', (): void => {
  it('校验必填参数与参数类型，缺值或错型即报错', (): void => {
    const page = loadGroupedPage();
    expect((): Page => seedPageParamFilters(page, new Map())).toThrow('参数取值缺失或类型错误');
    expect(
      (): Page =>
        seedPageParamFilters(
          {
            ...page,
            params: [{ id: 'code', type: 'number', required: false }],
          },
          new Map([['code', 'not-a-number']]),
        ),
    ).toThrow('参数取值缺失或类型错误:code');
  });

  it('为 dimension 筛选器写入初值数组、单值转换及校验选择规则', (): void => {
    const base = loadGroupedPage();
    const page = {
      ...base,
      params: [
        { id: 'pMulti', type: 'dimension' as const, multiple: true, required: false },
        { id: 'pSingle', type: 'dimension' as const, required: false },
      ],
      filters: [
        { id: 'fArr', type: 'dimension' as const, dimension: 'reg', initialParam: 'pMulti' },
        { id: 'fScalar', type: 'dimension' as const, dimension: 'reg', initialParam: 'pSingle' },
        {
          id: 'fAbsent',
          type: 'dimension' as const,
          dimension: 'reg',
          initialParam: 'missingParam',
          default: ['stale'],
        },
        { id: 'fNoInit', type: 'dimension' as const, dimension: 'reg', default: ['keep'] },
        { id: 'fSearch', type: 'search' as const, default: 'abc' },
      ],
    };
    const arrInput = ['CN', 'US'];
    const seeded = seedPageParamFilters(
      page,
      new Map<string, string | string[]>([
        ['pMulti', arrInput],
        ['pSingle', 'EU'],
      ]),
    );
    expect(seeded.filters?.[0]).toMatchObject({ default: ['CN', 'US'] });
    expect((seeded.filters?.[0] as { default?: string[] }).default).not.toBe(arrInput);
    expect(seeded.filters?.[1]).toMatchObject({ default: ['EU'] });
    expect(seeded.filters?.[2]).toMatchObject({ default: [] });
    expect(seeded.filters?.[3]).toMatchObject({ default: ['keep'] });

    const singlePage = {
      ...page,
      filters: [
        {
          id: 'fSingleRule',
          type: 'dimension' as const,
          dimension: 'reg',
          selection: { mode: 'single' as const },
          initialParam: 'pMulti',
        },
      ],
    };
    expect(
      (): Page => seedPageParamFilters(singlePage, new Map([['pMulti', ['CN', 'US']]])),
    ).toThrow('筛选参数不符合已声明选择规则');
  });

  it('为 timeRange 写入自然期间与普通区间初值并执行边界校验', (): void => {
    const base = loadGroupedPage();
    const periodPage = {
      ...base,
      params: [
        { id: 'pTime', type: 'timeRange' as const, granularity: 'month' as const, required: false },
      ],
      filters: [
        {
          id: 'fPeriod',
          type: 'timeRange' as const,
          display: 'period' as const,
          initialMode: 'month' as const,
          precision: 'month' as const,
          max: '2026-06',
          initialParam: 'pTime',
        },
      ],
    };
    const validPeriod = seedPageParamFilters(
      periodPage,
      new Map([['pTime', { start: '2026-05', end: '2026-05' }]]),
    );
    expect(validPeriod.filters?.[0]).toMatchObject({
      default: { mode: 'month', value: '2026-05' },
    });
    expect(
      (): Page =>
        seedPageParamFilters(
          periodPage,
          new Map([['pTime', { start: '2026-01', end: '2026-02' }]]),
        ),
    ).toThrow('参数不是完整自然期间');
    expect(
      (): Page =>
        seedPageParamFilters(
          periodPage,
          new Map([['pTime', { start: '2026-07', end: '2026-07' }]]),
        ),
    ).toThrow('筛选器 fPeriod:');

    const rangePage = {
      ...base,
      params: [
        { id: 'pDay', type: 'timeRange' as const, granularity: 'date' as const, required: false },
      ],
      filters: [
        {
          id: 'fRange',
          type: 'timeRange' as const,
          min: '2026-01-01',
          disableFuture: false,
          initialParam: 'pDay',
        },
      ],
    };
    const validRange = seedPageParamFilters(
      rangePage,
      new Map([['pDay', { start: '2026-02-01', end: '2026-02-10' }]]),
    );
    expect(validRange.filters?.[0]).toMatchObject({
      default: { from: '2026-02-01', to: '2026-02-10' },
    });
    expect(
      (): Page =>
        seedPageParamFilters(
          rangePage,
          new Map([['pDay', { start: '2025-12-01', end: '2025-12-31' }]]),
        ),
    ).toThrow('筛选器 fRange:');
  });

  it('为 timePoint 写入或清除初值，initializePageParams 保持模板不变', (): void => {
    const base = loadGroupedPage();
    const page = {
      ...base,
      dataSources: {
        main: { fields: {}, source: { type: 'inline' as const, rows: [] } },
      },
      params: [
        {
          id: 'pMonth',
          type: 'timeRange' as const,
          granularity: 'month' as const,
          required: false,
        },
      ],
      filters: [
        {
          id: 'fPoint',
          type: 'timePoint' as const,
          granularity: 'month' as const,
          min: '2025-01',
          disableFuture: false,
          initialParam: 'pMonth',
          default: '2025-12',
        },
      ],
    };
    const withValue = initializePageParams(
      page,
      new Map([['pMonth', { start: '2026-03', end: '2026-03' }]]),
    );
    expect(withValue.filters?.[0]).toMatchObject({ default: '2026-03' });
    expect(page.filters[0].default).toBe('2025-12');

    const cleared = seedPageParamFilters(page, new Map());
    expect('default' in (cleared.filters?.[0] ?? {})).toBe(false);

    expect(
      (): Page =>
        seedPageParamFilters(page, new Map([['pMonth', { start: '2024-12', end: '2024-12' }]])),
    ).toThrow('筛选器 fPoint:');
  });
});
