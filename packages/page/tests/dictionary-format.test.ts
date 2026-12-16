import type { RawPageFixture } from './fixtures/raw-page';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parsePage } from '../src/validate';

function makeDoc(
  schemaVersion: string,
  options?: {
    defaultFormat?: unknown;
    bindingFormat?: unknown;
    fieldType?: 'string' | 'number' | 'boolean' | 'date';
  },
): RawPageFixture {
  const fieldType = options?.fieldType ?? 'string';
  let sampleValue: string | boolean | number;
  if (fieldType === 'number') {
    sampleValue = 1;
  } else if (fieldType === 'boolean') {
    sampleValue = true;
  } else if (fieldType === 'date') {
    sampleValue = '2026-10-01';
  } else {
    sampleValue = '德国代表处';
  }
  return {
    schemaVersion,
    id: 'dict-format-test',
    layout: 'dashboard',
    meta: { title: '字典格式测试' },
    dataSources: {
      offices: {
        fields: {
          org: {
            type: fieldType,
            role: 'dimension',
            ...(options?.defaultFormat !== undefined ? { defaultFormat: options.defaultFormat } : {}),
          },
          discount: { type: 'number', role: 'measure' },
        },
        source: {
          type: 'inline',
          rows: [{ org: sampleValue, discount: 35.7 }],
        },
      },
    },
    sections: [
      {
        id: 'main',
        components: [
          {
            id: 'office-table',
            type: 'table',
            layout: { span: 6 },
            data: { main: 'offices' },
            props: {
              columns: [
                {
                  title: '区域',
                  field:
                    options?.bindingFormat !== undefined
                      ? { data: 'main', field: 'org', format: options.bindingFormat }
                      : { data: 'main', field: 'org' },
                },
                { title: '折扣', field: { data: 'main', field: 'discount' } },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('6.145 展示字典格式（dictionary）', (): void => {
  it('6.145 允许在 string/number 字段 defaultFormat 与组件 binding format 声明 dictionary', (): void => {
    const viaDefault = parsePage(
      makeDoc('6.145', { defaultFormat: { type: 'dictionary', id: 'rep-office-short' } }),
    );
    expect(viaDefault.ok).toBe(true);

    const viaBinding = parsePage(
      makeDoc('6.145', {
        fieldType: 'number',
        bindingFormat: { type: 'dictionary', id: 'status-code' },
      }),
    );
    expect(viaBinding.ok).toBe(true);
  });

  it('6.144 及更早版本声明 dictionary 格式触发能力下限错误', (): void => {
    const defaultResult = parsePage(
      makeDoc('6.144', { defaultFormat: { type: 'dictionary', id: 'rep-office-short' } }),
    );
    expect(defaultResult.ok).toBe(false);
    if (!defaultResult.ok) {
      expect(
        defaultResult.errors.some(
          (err): boolean => err.path === '/dataSources/offices/fields/org/defaultFormat' && err.message.includes('6.145'),
        ),
      ).toBe(true);
    }

    const bindingResult = parsePage(
      makeDoc('6.144', { bindingFormat: { type: 'dictionary', id: 'rep-office-short' } }),
    );
    expect(bindingResult.ok).toBe(false);
    if (!bindingResult.ok) {
      expect(
        bindingResult.errors.some(
          (err): boolean => err.path.endsWith('/format') && err.message.includes('6.145'),
        ),
      ).toBe(true);
    }
  });

  it('拒绝非法字典 id、多余属性以及非 string/number 字段声明', (): void => {
    const badId = parsePage(
      makeDoc('6.145', { bindingFormat: { type: 'dictionary', id: 'Bad_ID' } }),
    );
    expect(badId.ok).toBe(false);

    const extraKey = parsePage(
      makeDoc('6.145', { bindingFormat: { type: 'dictionary', id: 'rep-office-short', extra: true } }),
    );
    expect(extraKey.ok).toBe(false);

    const onBoolean = parsePage(
      makeDoc('6.145', {
        fieldType: 'boolean',
        defaultFormat: { type: 'dictionary', id: 'flag-label' },
      }),
    );
    expect(onBoolean.ok).toBe(false);
    if (!onBoolean.ok) {
      expect(
        onBoolean.errors.some(
          (err): boolean => err.path === '/dataSources/offices/fields/org/defaultFormat',
        ),
      ).toBe(true);
    }

    const onDateBinding = parsePage(
      makeDoc('6.145', {
        fieldType: 'date',
        bindingFormat: { type: 'dictionary', id: 'date-label' },
      }),
    );
    expect(onDateBinding.ok).toBe(false);
  });

  it('合同商务总览 6.145 展示字典声明通过完整页面校验', (): void => {
    const raw = readFileSync(
      resolve(process.cwd(), 'pages/business/dashboard/ioc/commercial/contract-business-overview.json'),
      'utf8',
    );
    const parsed = parsePage(JSON.parse(raw));
    expect(parsed.ok).toBe(true);
  });
});
