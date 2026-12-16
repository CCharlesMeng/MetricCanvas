import { readFileSync } from 'node:fs';
import type { RawPageFixture, RawSourceFixture } from './fixtures/raw-page';
import { describe, expect, it } from 'vitest';
import {
  MAX_DETAIL_RECORDS,
  MAX_SEMANTIC_HTML_LENGTH,
  matchesFieldValue,
  normalizeQueryRows,
  validateContractRows,
  type FieldDefinition,
  type QueryFieldDefinition,
  type StandardFieldType,
} from '../src/internal';
import { computeOutputFields, isFoldingOperator } from '../src/compute';
import { validate } from '../src/validate';
import { requiredFixture } from './fixtures/required-fixture';

describe('result-field-contract', (): void => {
  /**
   * 结果字段契约共享校验(issue #50):inline 数据校验与查询结果归一化
   * 必须调用同一实现。查询数值度量先容错归一化，维度、结构等其余规则
   * 仍与 inline 相同；表驱动用例同时验证一致部分与这项显式差异。
   */

  interface Verdict {
    ok: boolean;
    codes: string[];
  }

  /** inline 路径:数据行已在稳定页面字段空间,直接走共享公开接口。 */
  function inlineVerdict(field: FieldDefinition, value: unknown): Verdict {
    const result = validateContractRows([{ f: value }], { f: field });
    return { ok: result.ok, codes: result.issues.map((issue): typeof issue.code => issue.code) };
  }

  /** 查询结果路径:内嵌初始行与数据网关共用的归一化(经查询字段映射)。 */
  function queryVerdict(field: FieldDefinition, value: unknown): Verdict {
    const mapping = withQueryFields(field);
    const result = normalizeQueryRows([{ RAW: value }], { f: mapping });
    return { ok: result.ok, codes: result.issues.map((issue): typeof issue.code => issue.code) };
  }

  function withQueryFields(field: FieldDefinition): QueryFieldDefinition {
    if (field.type === 'recordList') {
      return {
        ...field,
        queryField: 'RAW',
        items: {
          fields: Object.fromEntries(
            Object.entries(field.items.fields).map(
              ([itemFieldId, item]): [string, typeof item & { queryField: string }] => [
                itemFieldId,
                { ...item, queryField: `RAW_${itemFieldId}` },
              ],
            ),
          ),
        },
      };
    }
    return { ...field, queryField: 'RAW' };
  }

  /** 查询路径的原始明细项使用 DQE 字段名;由 withQueryFields 的约定改写。 */
  function rawDetailItem(item: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(item).map(([key, value]): [string, unknown] => [`RAW_${key}`, value]),
    );
  }

  function bothVerdicts(field: FieldDefinition, value: unknown): [Verdict, Verdict] {
    return [inlineVerdict(field, value), queryVerdict(field, value)];
  }

  const scalarRules: Array<{
    type: StandardFieldType;
    accepted: unknown[];
    rejected: unknown[];
  }> = [
    {
      type: 'string',
      accepted: ['华东', '', '41.67%'],
      rejected: [42, true, ['华东'], { value: '华东' }],
    },
    {
      type: 'number',
      accepted: [0, -12.5, 128600],
      rejected: ['42', true, [42]],
    },
    {
      type: 'boolean',
      accepted: [true, false],
      rejected: ['true', 0, 1],
    },
    {
      type: 'date',
      accepted: ['2026-08-13', '2024-02-29'],
      rejected: [
        '2026-8-13',
        '2026-13-01',
        '2026-02-30',
        '20260813',
        '2026-08-13T10:00',
        1723500000,
      ],
    },
    {
      type: 'datetime',
      accepted: ['2026-08-13T10:00', '2026-08-13T10:00:00Z', '2026-08-13T10:00:00.123+08:00'],
      rejected: ['2026-08-13', '2026-08-13 10:00:00', 'T10:00', 42],
    },
  ];

  describe('结果字段契约:标量类型规则(表驱动,两条路径同一实现)', (): void => {
    it.each(scalarRules)(
      '$type 的inline 严格验证，查询标量可降级保留展示',
      ({ type, accepted, rejected }): void => {
        const field: FieldDefinition = { type, role: 'dimension', nullable: false };
        for (const value of accepted) {
          const [inline, query] = bothVerdicts(field, value);
          expect(inline).toEqual({ ok: true, codes: [] });
          expect(query).toEqual({ ok: true, codes: [] });
        }
        for (const value of rejected) {
          const [inline, query] = bothVerdicts(field, value);
          expect(inline).toEqual({ ok: false, codes: ['TYPE_MISMATCH'] });
          expect(query).toEqual(
            value !== null && typeof value === 'object'
              ? { ok: false, codes: ['TYPE_MISMATCH'] }
              : { ok: true, codes: [] },
          );
        }
      },
    );

    it.each(scalarRules)('$type 的 nullable 语义在两条路径一致', ({ type }): void => {
      const rejecting: FieldDefinition = { type, role: 'dimension', nullable: false };
      expect(inlineVerdict(rejecting, null)).toEqual({ ok: false, codes: ['NULL_NOT_ALLOWED'] });
      expect(queryVerdict(rejecting, null)).toEqual({ ok: true, codes: [] });

      const allowing: FieldDefinition = { type, role: 'dimension', nullable: true };
      const defaulted: FieldDefinition = { type, role: 'dimension' };
      for (const field of [allowing, defaulted]) {
        for (const verdict of bothVerdicts(field, null)) {
          expect(verdict).toEqual({ ok: true, codes: [] });
        }
      }
    });
  });

  describe('结果字段契约:货币金额字段', (): void => {
    const field: FieldDefinition = {
      type: 'money',
      role: 'measure',
      currency: 'CNY',
      nullable: false,
    };

    it('inline 严格，查询金额转为有限数字或缺失', (): void => {
      for (const value of [0, -0, 12.5, -13_123_173.26]) {
        for (const verdict of bothVerdicts(field, value)) {
          expect(verdict).toEqual({ ok: true, codes: [] });
        }
      }

      for (const value of ['12.5', Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(inlineVerdict(field, value)).toEqual({ ok: false, codes: ['TYPE_MISMATCH'] });
        expect(queryVerdict(field, value)).toEqual({ ok: true, codes: [] });
      }
    });

    it('查询金额的 nullable=false 仅为数据预期，inline 仍拒绝 null', (): void => {
      expect(inlineVerdict(field, null)).toEqual({ ok: false, codes: ['NULL_NOT_ALLOWED'] });
      expect(queryVerdict(field, null)).toEqual({ ok: true, codes: [] });
      for (const verdict of bothVerdicts({ ...field, nullable: true }, null)) {
        expect(verdict).toEqual({ ok: true, codes: [] });
      }
    });
  });

  describe('结果字段契约:明细字段规则(两条路径同一实现)', (): void => {
    const recordListField: FieldDefinition = {
      type: 'recordList',
      role: 'detail',
      nullable: false,
      items: {
        fields: {
          service: { type: 'string', role: 'dimension', nullable: false },
          delta: { type: 'number', role: 'measure', nullable: false },
        },
      },
    };

    it('接受符合项契约的一层对象数组与空数组', (): void => {
      const inlineRows = [{ f: [{ service: 'ModelArts', delta: -20 }] }, { f: [] }];
      const inline = validateContractRows(inlineRows, { f: recordListField });
      expect(inline).toEqual({ ok: true, issues: [] });

      const query = normalizeQueryRows(
        [{ RAW: [rawDetailItem({ service: 'ModelArts', delta: -20 })] }, { RAW: [] }],
        { f: withQueryFields(recordListField) },
      );
      expect(query.ok).toBe(true);
      if (query.ok) {
        expect(query.rows).toEqual([{ f: [{ service: 'ModelArts', delta: -20 }] }, { f: [] }]);
      }
    });

    it('项字段类型与 nullable 违规在两条路径同类上报', (): void => {
      const badType = [{ service: 'ModelArts', delta: '非数字' }];
      const badNull = [{ service: null, delta: -20 }];

      expect(inlineVerdict(recordListField, badType).codes).toEqual(['DETAIL_TYPE_MISMATCH']);
      expect(inlineVerdict(recordListField, badNull).codes).toEqual(['DETAIL_NULL_NOT_ALLOWED']);
      expect(queryVerdict(recordListField, badType.map(rawDetailItem)).codes).toEqual([]);
      expect(queryVerdict(recordListField, badNull.map(rawDetailItem)).codes).toEqual([
        'DETAIL_NULL_NOT_ALLOWED',
      ]);
    });

    it('明细项数量上限与非对象项在两条路径同类上报', (): void => {
      const oversized = Array.from(
        { length: MAX_DETAIL_RECORDS + 1 },
        (): { service: string; delta: number } => ({
          service: 'x',
          delta: 1,
        }),
      );
      expect(inlineVerdict(recordListField, oversized).codes).toEqual(['DETAIL_LIST_TOO_LARGE']);
      expect(queryVerdict(recordListField, oversized.map(rawDetailItem)).codes).toEqual([
        'DETAIL_LIST_TOO_LARGE',
      ]);

      expect(inlineVerdict(recordListField, ['非对象']).codes).toEqual(['DETAIL_ITEM_NOT_OBJECT']);
      expect(queryVerdict(recordListField, ['非对象']).codes).toEqual(['DETAIL_ITEM_NOT_OBJECT']);
    });

    it('semanticHtml 的类型、nullable 与长度上限在两条路径一致', (): void => {
      const field: FieldDefinition = {
        type: 'semanticHtml',
        role: 'detail',
        nullable: false,
      };
      const html = '<span class="tone-negative">-12.0万</span>';
      for (const verdict of bothVerdicts(field, html)) {
        expect(verdict).toEqual({ ok: true, codes: [] });
      }
      for (const verdict of bothVerdicts(field, null)) {
        expect(verdict).toEqual({ ok: false, codes: ['NULL_NOT_ALLOWED'] });
      }
      for (const verdict of bothVerdicts(field, 42)) {
        expect(verdict).toEqual({ ok: false, codes: ['TYPE_MISMATCH'] });
      }
      for (const verdict of bothVerdicts(field, 'x'.repeat(MAX_SEMANTIC_HTML_LENGTH + 1))) {
        expect(verdict).toEqual({ ok: false, codes: ['SEMANTIC_HTML_TOO_LARGE'] });
      }
    });
  });

  describe('结果字段契约:错误只报告行号、字段名与错误分类', (): void => {
    const sentinel = '机密客户名-绝不入错误信息';

    it('inline 路径的结构化失败不回显业务字段值', (): void => {
      const result = validateContractRows([{ amount: sentinel }], {
        amount: { type: 'number', role: 'measure', nullable: false },
      });
      expect(result.ok).toBe(false);
      expect(result.issues).toEqual([
        {
          code: 'TYPE_MISMATCH',
          rowIndex: 0,
          fieldId: 'amount',
          expectedType: 'number',
        },
      ]);
      expect(JSON.stringify(result)).not.toContain(sentinel);
    });

    it('查询结果路径的结构化失败不回显业务字段值', (): void => {
      const result = normalizeQueryRows([{ 金额: { raw: sentinel } }], {
        amount: {
          queryField: '金额',
          type: 'number',
          role: 'dimension',
          nullable: false,
        },
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.issues).toEqual([
          {
            code: 'TYPE_MISMATCH',
            rowIndex: 0,
            fieldId: 'amount',
            queryField: '金额',
            expectedType: 'number',
          },
        ]);
      }
      expect(JSON.stringify(result)).not.toContain(sentinel);
    });

    it('明细项违规也不回显业务字段值', (): void => {
      const field: FieldDefinition = {
        type: 'recordList',
        role: 'detail',
        items: {
          fields: { reason: { type: 'number', role: 'dimension' } },
        },
      };
      const inline = validateContractRows([{ f: [{ reason: sentinel }] }], {
        f: field,
      });
      const query = normalizeQueryRows([{ RAW: [{ RAW_reason: sentinel }] }], {
        f: withQueryFields(field),
      });
      expect(inline.ok).toBe(false);
      expect(query.ok).toBe(false);
      expect(JSON.stringify(inline)).not.toContain(sentinel);
      expect(JSON.stringify(query)).not.toContain(sentinel);
    });
  });

  describe('结果字段契约:行集合校验', (): void => {
    const fields: Record<string, FieldDefinition> = {
      region: { type: 'string', role: 'dimension', nullable: false },
    };

    it('拒绝非数组行集与非对象行', (): void => {
      expect(validateContractRows('not-rows', fields).issues).toEqual([{ code: 'ROWS_NOT_ARRAY' }]);
      expect(validateContractRows(['not-object'], fields).issues).toEqual([
        { code: 'ROW_NOT_OBJECT', rowIndex: 0 },
      ]);
      const query = normalizeQueryRows('not-rows', {
        region: { queryField: '区域', type: 'string', role: 'dimension' },
      });
      expect(query.issues).toEqual([{ code: 'ROWS_NOT_ARRAY' }]);
    });

    it('拒绝未声明字段与缺少字段,并携带行号与字段名', (): void => {
      const result = validateContractRows([{ unexpected: 1 }], fields);
      expect(result.issues).toEqual(
        expect.arrayContaining([
          { code: 'UNDECLARED_FIELD', rowIndex: 0, fieldId: 'unexpected' },
          { code: 'MISSING_FIELD', rowIndex: 0, fieldId: 'region' },
        ]),
      );
    });

    it('matchesFieldValue 是同一实现的布尔简写', (): void => {
      const field: FieldDefinition = { type: 'date', role: 'dimension' };
      expect(matchesFieldValue('2026-08-13', field)).toBe(true);
      expect(matchesFieldValue('2026-02-30', field)).toBe(false);
      expect(matchesFieldValue(null, field)).toBe(true);
      expect(matchesFieldValue(null, { ...field, nullable: false })).toBe(false);
    });
  });
});

describe('compute', (): void => {
  const page = (dataSource: Record<string, unknown>): RawPageFixture => ({
    schemaVersion: '6.5',
    id: 'forecast',
    dataSources: { forecast: dataSource },
    sections: [
      {
        id: 'body',
        components: [
          {
            id: 'grid',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'forecast' },
            props: { columns: [{ field: 'business-type' }] },
          },
        ],
      },
    ],
  });

  const forecastFields = {
    'business-type': { type: 'string', role: 'dimension' },
    'row-kind': { type: 'string', role: 'dimension' },
    jan: { type: 'number', role: 'measure', collapsible: true, nullable: true },
  } as const;

  const foldingSource = (
    overrides: Record<string, unknown> = {},
  ): RawSourceFixture & { compute: Array<Record<string, unknown>> } => ({
    fields: forecastFields,
    compute: [
      {
        op: 'groupSubtotal',
        groupBy: 'business-type',
        measures: ['jan'],
        rowKind: { field: 'row-kind', value: 'subtotal' },
        labelSuffix: '合计',
      },
    ],
    source: {
      type: 'inline',
      rows: [{ 'business-type': '类型A', jan: 100 }],
    },
    ...overrides,
  });

  describe('computeOutputFields', (): void => {
    it('去重，且把多个折叠算子共用的行类别字段只算一次', (): void => {
      expect(
        computeOutputFields([
          {
            op: 'groupSubtotal',
            groupBy: 'type',
            measures: ['jan'],
            rowKind: { field: 'kind', value: 'subtotal' },
          },
          {
            op: 'grandTotal',
            measures: ['jan'],
            rowKind: { field: 'kind', value: 'total' },
            label: { field: 'type', value: '合计' },
          },
          { op: 'delta', minuend: 'a', subtrahend: 'b', output: 'gap' },
        ]),
      ).toEqual(['kind', 'gap']);
    });

    it('折叠算子可判定', (): void => {
      expect(
        isFoldingOperator({
          op: 'grandTotal',
          measures: [],
          rowKind: { field: 'kind', value: 'total' },
          label: { field: 'type', value: '合计' },
        }),
      ).toBe(true);
      expect(isFoldingOperator({ op: 'delta', minuend: 'a', subtrahend: 'b', output: 'gap' })).toBe(
        false,
      );
    });
  });

  describe('计算阶段校验', (): void => {
    it('折叠 + 行类别字段的数据源通过校验', (): void => {
      expect(validate(page(foldingSource()))).toEqual([]);
    });

    it('被折叠的度量必须显式声明 collapsible', (): void => {
      const errors = validate(
        page(
          foldingSource({
            fields: {
              ...forecastFields,
              jan: { type: 'number', role: 'measure', nullable: true },
            },
          }),
        ),
      );

      expect(errors.map((error): string => error.message)).toContain(
        '折叠算子只能作用于显式声明 collapsible 的度量字段:jan',
      );
    });

    it('算子引用未声明字段被拒绝', (): void => {
      const errors = validate(
        page(
          foldingSource({
            compute: [
              {
                op: 'groupSubtotal',
                groupBy: 'typo',
                measures: ['jan'],
                rowKind: { field: 'row-kind', value: 'subtotal' },
              },
            ],
          }),
        ),
      );

      expect(errors.map((error): string => error.message)).toContain('算子引用了未声明的字段:typo');
    });

    it('行类别字段必须是可空的 string 维度', (): void => {
      const errors = validate(
        page(
          foldingSource({
            fields: {
              ...forecastFields,
              'row-kind': { type: 'number', role: 'measure', nullable: false },
            },
          }),
        ),
      );

      expect(errors.map((error): string => error.message)).toEqual(
        expect.arrayContaining([
          '字段 row-kind 的 role 为 measure，此处要求 dimension',
          '行类别字段 row-kind 必须是 string 类型',
          '行类别字段 row-kind 在明细行上没有取值，必须允许为空',
        ]),
      );
    });

    it('产出字段不得出现在数据行中', (): void => {
      const errors = validate(
        page(
          foldingSource({
            source: {
              type: 'inline',
              rows: [{ 'business-type': '类型A', jan: 100, 'row-kind': null }],
            },
          }),
        ),
      );

      expect(errors.map((error): string => error.message)).toContain(
        '算子产出字段 row-kind 不得出现在数据行中，它由计算阶段产出',
      );
    });

    it('产出字段缺席结果字段契约被拒绝', (): void => {
      const { 'row-kind': _omitted, ...withoutRowKind } = forecastFields;
      const errors = validate(page(foldingSource({ fields: withoutRowKind })));

      expect(errors.map((error): string => error.message)).toContain(
        '算子引用了未声明的字段:row-kind',
      );
    });

    it('ratio/delta 的输入必须是数值度量，产出不得重名', (): void => {
      const errors = validate(
        page({
          fields: {
            'business-type': { type: 'string', role: 'dimension' },
            done: { type: 'number', role: 'measure' },
            plan: { type: 'number', role: 'measure' },
            rate: { type: 'number', role: 'measure', nullable: true },
          },
          compute: [
            {
              op: 'ratio',
              numerator: 'done',
              denominator: 'plan',
              output: 'rate',
              onZeroDenominator: 'null',
            },
            {
              op: 'ratio',
              numerator: 'done',
              denominator: 'business-type',
              output: 'rate',
              onZeroDenominator: 'zero',
            },
          ],
          source: { type: 'inline', rows: [{ 'business-type': 'A', done: 1, plan: 2 }] },
        }),
      );

      expect(errors.map((error): string => error.message)).toEqual(
        expect.arrayContaining([
          '字段 business-type 的 role 为 dimension，此处要求 measure',
          '字段 business-type 的类型 string 不能参与数值算子',
          '算子产出字段重复:rate',
        ]),
      );
    });

    it('pivot 的同一类别取值不得映射到两个目标列', (): void => {
      const errors = validate(
        page({
          fields: {
            activity: { type: 'string', role: 'dimension' },
            count: { type: 'number', role: 'measure' },
            a: { type: 'number', role: 'measure', nullable: true },
            b: { type: 'number', role: 'measure', nullable: true },
          },
          compute: [
            {
              op: 'pivot',
              categoryField: 'activity',
              valueField: 'count',
              columns: [
                { output: 'a', categories: ['专题交流'] },
                { output: 'b', categories: ['专题交流'] },
              ],
            },
          ],
          source: { type: 'inline', rows: [{ activity: '专题交流', count: 2 }] },
        }),
      );

      expect(errors.map((error): string => error.message)).toContain(
        '类别取值已映射到其它目标列:专题交流',
      );
    });
  });

  describe('汇总全空策略协议', (): void => {
    it('6.12接受闭集策略，旧版本拒绝显式策略但保持旧算子可读', (): void => {
      const source = foldingSource();
      const withPolicy = {
        ...source,
        compute: source.compute.map((op): typeof op & { allMissing: string } => ({
          ...op,
          allMissing: 'zero',
        })),
      };
      expect(validate({ ...page(withPolicy), schemaVersion: '6.12' })).toEqual([]);
      expect(validate({ ...page(withPolicy), schemaVersion: '6.11' }).length).toBeGreaterThan(0);
      expect(validate({ ...page(source), schemaVersion: '6.11' })).toEqual([]);
      expect(
        validate({
          ...page({
            ...source,
            compute: source.compute.map((op): typeof op & { allMissing: string } => ({
              ...op,
              allMissing: 'guess',
            })),
          }),
          schemaVersion: '6.12',
        }).length,
      ).toBeGreaterThan(0);
    });
  });
});

describe('compute-dependencies', (): void => {
  interface ComputeSource {
    fields: Record<string, Record<string, unknown>>;
    compute?: Array<Record<string, unknown>>;
    source: {
      type: string;
      rows?: Array<Record<string, unknown>>;
      resultScope?: string;
      query?: { language: string; body: { dsl_list: Array<Record<string, unknown>> } };
    };
  }
  type ComputePage = RawPageFixture<
    Record<string, ComputeSource>,
    {
      components: Array<{ data: { main: string }; props: { columns: unknown[] } }>;
    }
  >;
  const fixture = (): ComputePage =>
    JSON.parse(
      readFileSync(
        new URL('../fixtures/contract-valid/cross-source-page.json', import.meta.url),
        'utf8',
      ),
    );

  describe('6.12 跨源计算协议', (): void => {
    it('完整样例可校验，6.11 仍可读但不得行使新能力', (): void => {
      const page = fixture();
      expect(validate(page)).toEqual([]);
      page.schemaVersion = '6.11';
      expect(validate(page).some((error): boolean => error.message.includes('6.12'))).toBe(true);
      delete page.dataSources.customers.compute;
      requiredFixture(page.dataSources.customers.source.rows, 'rows').forEach(
        (row: Record<string, unknown>): null => (row.revenue = null),
      );
      expect(validate(page)).toEqual([]);
    });
    it.each([
      [
        '未知源',
        (page: ReturnType<typeof fixture>): string =>
          (requiredFixture(page.dataSources.customers.compute, 'compute')[0].source = 'missing'),
      ],
      [
        '自循环',
        (page: ReturnType<typeof fixture>): string =>
          (requiredFixture(page.dataSources.customers.compute, 'compute')[0].source = 'customers'),
      ],
      [
        '不可折叠',
        (page: ReturnType<typeof fixture>): boolean =>
          delete page.dataSources.revenue.fields.amount.collapsible,
      ],
      [
        '不同单位',
        (page: ReturnType<typeof fixture>): string =>
          (page.dataSources.revenue.fields.amount.unit = '美元'),
      ],
      [
        '非空产出',
        (page: ReturnType<typeof fixture>): boolean =>
          (page.dataSources.customers.fields.revenue.nullable = false),
      ],
      [
        '类型不同',
        (page: ReturnType<typeof fixture>): string =>
          (page.dataSources.revenue.fields.partyNumber.type = 'number'),
      ],
      [
        '重复产出',
        (page: ReturnType<typeof fixture>): number =>
          requiredFixture(page.dataSources.customers.compute, 'compute').push(
            requiredFixture(page.dataSources.customers.compute, 'compute')[0],
          ),
      ],
      [
        '输入伪造产出',
        (page: ReturnType<typeof fixture>): number =>
          (requiredFixture(page.dataSources.customers.source.rows, 'rows')[0].revenue = 100),
      ],
    ])('拒绝%s', (_, change): void => {
      const page = fixture();
      change(page);
      expect(validate(page).length).toBeGreaterThan(0);
    });
    it('跨源链不可提前读取后续产出', (): void => {
      const page = fixture();
      page.dataSources.customers.fields.gap = { type: 'number', role: 'measure' };
      requiredFixture(page.dataSources.customers.compute, 'compute').unshift({
        op: 'delta',
        minuend: 'revenue',
        subtrahend: 'revenue',
        output: 'gap',
      });
      expect(validate(page).some((error): boolean => error.message.includes('尚不可用'))).toBe(
        true,
      );
    });
  });

  it('查询依赖必须声明完整结果且不允许显式分页窗口', (): void => {
    const page = fixture();
    page.dataSources.revenue.fields.partyNumber.queryField = 'partyNumber';
    page.dataSources.revenue.fields.amount.queryField = 'amount';
    page.dataSources.revenue.source = {
      type: 'query',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['partyNumber'],
              output_metrics: ['amount'],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
      },
    };
    expect(validate(page).some((error): boolean => error.message.includes('完整行集'))).toBe(true);
    page.dataSources.revenue.source.resultScope = 'complete';
    expect(validate(page)).toEqual([]);
    requiredFixture(page.dataSources.revenue.source.query, 'query').body.dsl_list[0].order = {
      limit: 10,
      offset: 0,
    };
    expect(validate(page).some((error): boolean => error.message.includes('完整行集'))).toBe(true);
  });

  it('字段合计与 CAGR 为6.12增量，缺失允许为空、单位一致且算子有序', (): void => {
    const page = fixture();
    page.dataSources = {
      values: {
        fields: {
          a: { type: 'number', role: 'measure', unit: '元' },
          b: { type: 'number', role: 'measure', unit: '元' },
          n: { type: 'number', role: 'measure' },
          total: { type: 'number', role: 'measure', unit: '元' },
          rate: { type: 'number', role: 'measure' },
        },
        source: { type: 'inline', rows: [{ a: 100, b: 200, n: 6 }] },
        compute: [
          { op: 'sumFields', fields: ['a', 'b'], output: 'total', onMissing: 'null' },
          {
            op: 'cagr',
            beginning: 'a',
            ending: 'b',
            periods: 'n',
            output: 'rate',
            scale: 100,
          },
        ],
      },
    };
    page.sections[0].components[0].data.main = 'values';
    page.sections[0].components[0].props.columns = [{ field: 'total' }, { field: 'rate' }];
    expect(validate(page)).toEqual([]);
    page.dataSources.values.fields.rate.nullable = false;
    expect(validate(page).some((error): boolean => error.message.includes('允许为空'))).toBe(true);
  });

  it('distinct 为 6.152 增量，要求完整源及有效去重键并拒绝旧版本', (): void => {
    const validDoc = fixture();
    validDoc.schemaVersion = '6.152';
    validDoc.dataSources = {
      dept: {
        fields: {
          'region-dept': { type: 'string', role: 'dimension', queryField: '地区部' },
          rule: { type: 'string', role: 'dimension', queryField: '地区部是否销售管理规定' },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  query_type: 'object',
                  object_type: 'Test_Obj',
                  output_fields: ['地区部', '地区部是否销售管理规定'],
                  filter: { fields: [] },
                  order: {},
                },
              ],
            },
          },
        },
        compute: [{ op: 'distinct', keys: ['region-dept'] }],
      },
    };
    validDoc.sections[0].components[0].data.main = 'dept';
    validDoc.sections[0].components[0].props.columns = [
      { field: 'region-dept' },
      { field: 'rule' },
    ];
    expect(validate(validDoc)).toEqual([]);

    const legacyDoc = structuredClone(validDoc);
    legacyDoc.schemaVersion = '6.151';
    expect(validate(legacyDoc).some((error): boolean => error.message.includes('6.152'))).toBe(
      true,
    );

    const dupKeyDoc = structuredClone(validDoc);
    dupKeyDoc.dataSources.dept.compute = [{ op: 'distinct', keys: ['region-dept', 'region-dept'] }];
    expect(
      validate(dupKeyDoc).some((error): boolean =>
        error.path.startsWith('/dataSources/dept/compute/0/keys'),
      ),
    ).toBe(true);

    const unknownKeyDoc = structuredClone(validDoc);
    unknownKeyDoc.dataSources.dept.compute = [{ op: 'distinct', keys: ['missing'] }];
    expect(
      validate(unknownKeyDoc).some((error): boolean => error.message.includes('未声明的字段')),
    ).toBe(true);

    const pagedDoc = structuredClone(validDoc);
    delete pagedDoc.dataSources.dept.source.resultScope;
    expect(validate(pagedDoc).some((error): boolean => error.message.includes('完整行集'))).toBe(
      true,
    );
  });
});
