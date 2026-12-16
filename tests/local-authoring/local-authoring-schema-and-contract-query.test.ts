import { readFileSync } from 'node:fs';
import { assert, describe, expect, it } from 'vitest';
import { requiredFixture } from '../fixtures/required-fixture';
import { decodeKnowledge } from '../../tools/scripts/local-authoring/local-authoring-knowledge-core';
import { type QueryKnowledge } from '../../tools/scripts/local-authoring/local-authoring-query-types';
import {
  findSchema,
  showSchema,
} from '../../tools/scripts/local-authoring/local-authoring-schema-query';
import {
  buildRuleBindings,
  rulesForOwners,
  findRules,
  showRule,
  componentSchemaOwner,
} from '../../tools/scripts/local-authoring/local-authoring-query-rules';
import {
  buildContractBindings,
  resolveDocumentContract,
  type ContractRegistration,
} from '../../tools/scripts/local-authoring/local-authoring-contract-query';
import {
  jsonBytes,
  queryPage,
} from '../../tools/scripts/local-authoring/local-authoring-query-budget';
import {
  buildPassageIndex,
  findSemantic,
  showSemantic,
} from '../../tools/scripts/local-authoring/local-authoring-semantic-query';
import { queryKnowledge } from '../../tools/scripts/local-authoring/local-authoring-query';

describe('local-authoring-schema-query', (): void => {
  const formatPointer = '#/definitions/fieldBinding/anyOf/1/properties/format';
  const formatId = `schema:${formatPointer}`;

  function model(): QueryKnowledge {
    return {
      schemaVersion: '6.107',
      topics: {},
      schema: {
        definitions: {
          tableColumn: {
            type: 'object',
            required: ['field'],
            properties: {
              field: { $ref: '#/definitions/fieldBinding' },
              width: { type: 'number', minimum: 1 },
            },
          },
          fieldBinding: {
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                required: ['data', 'field'],
                additionalProperties: false,
                properties: {
                  data: { type: 'string' },
                  field: { type: 'string' },
                  format: {
                    anyOf: [
                      { type: 'string', enum: ['text', 'date'] },
                      {
                        type: 'object',
                        required: ['type', 'pattern'],
                        additionalProperties: false,
                        properties: {
                          type: { const: 'time' },
                          pattern: { type: 'string', minLength: 1 },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
          exportOptions: { type: 'object', properties: { format: { enum: ['xlsx'] } } },
          recursive: {
            type: 'object',
            properties: { self: { $ref: '#/definitions/recursive' }, format: { type: 'string' } },
          },
        },
      },
      modules: {
        fields: {
          file: 'fields.md',
          title: '字段格式',
          rules: [],
          examples: [
            'references/page-metadata/examples/table-time-format.json',
            'references/page-metadata/examples/unrelated.json',
          ],
          semantics: [
            '# Fields',
            '## Time format\nUse {"type":"time"} at the field binding.',
            '## Money\nKeep original amounts.',
          ],
        },
      },
      nodes: [
        {
          pointer: '#/definitions/tableColumn',
          path: '@tableColumn',
          module: 'table',
          required: 'type',
        },
        {
          pointer: formatPointer,
          path: '@fieldBinding.format',
          module: 'fields',
          required: 'optional',
          note: '显示格式',
        },
        {
          pointer: `${formatPointer}/anyOf/1`,
          path: '@fieldBinding.format.time',
          module: 'fields',
          required: 'branch',
        },
        {
          pointer: '#/definitions/exportOptions/properties/format',
          path: '@exportOptions.format',
          module: 'table',
          required: 'optional',
        },
      ],
    };
  }

  describe('按对象读取 Schema 契约', (): void => {
    it('沿 field 引用和联合分支找到格式，保留真实使用位置与必填配套项', (): void => {
      const result = findSchema(model(), { owner: 'tableColumn', query: 'format' });
      expect(result.items).toEqual([
        expect.objectContaining({
          id: formatId,
          owner: 'tableColumn',
          path: 'tableColumn.field.format',
          parentRequired: ['data', 'field'],
          branches: ['schema:#/definitions/fieldBinding/anyOf/1'],
        }),
      ]);
      expect(JSON.stringify(result)).not.toContain('exportOptions');
    });

    it('中文任务词能匹配字段说明，同名导出属性仍由 owner 隔离', (): void => {
      expect(findSchema(model(), { owner: 'tableColumn', query: '单元格展示格式' }).items).toEqual([
        expect.objectContaining({ id: formatId }),
      ]);
      expect(findSchema(model(), { owner: 'exportOptions', query: 'format' }).items).toEqual([
        expect.objectContaining({ path: 'exportOptions.format' }),
      ]);
    });

    it('无 owner 搜索保留两个不同身份，不合并相同 key', (): void => {
      const result = findSchema(model(), { query: 'format' });
      expect(result.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: formatId }),
          expect.objectContaining({ id: 'schema:#/definitions/exportOptions/properties/format' }),
        ]),
      );
    });

    it('shape 先返回联合分支目录，选择 time 后只返回该分支的准确结构', (): void => {
      const document = model();
      const before = JSON.stringify(document);
      const directory = showSchema(document, {
        id: formatId,
        owner: 'tableColumn',
        select: 'shape',
      });
      expect(directory).toMatchObject({
        owner: 'tableColumn',
        required: [],
        parentRequired: ['data', 'field'],
      });
      expect(directory.items).toEqual([
        expect.objectContaining({ id: `${formatId}/anyOf/0`, kind: 'branch' }),
        expect.objectContaining({ id: `${formatId}/anyOf/1`, kind: 'branch' }),
      ]);
      const selected = showSchema(document, {
        id: formatId,
        owner: 'tableColumn',
        select: 'shape',
        branch: `${formatId}/anyOf/1`,
      });
      expect(selected).toMatchObject({
        required: ['type', 'pattern'],
        constraints: { additionalProperties: false },
      });
      expect(selected.items).toEqual([
        expect.objectContaining({ name: 'type', const: 'time', required: true }),
        expect.objectContaining({ name: 'pattern', minLength: 1, required: true }),
      ]);
      expect(JSON.stringify(document)).toBe(before);
    });

    it('placement 保留选择对象，不能让不相关 owner 使用该节点', (): void => {
      expect(
        showSchema(model(), { id: formatId, owner: 'tableColumn', select: 'placement' }),
      ).toMatchObject({
        owner: 'tableColumn',
        path: 'tableColumn.field.format',
        parentRequired: ['data', 'field'],
      });
      expect((): ReturnType<typeof showSchema> =>
        showSchema(model(), { id: formatId, owner: 'exportOptions', select: 'placement' }),
      ).toThrow('not reachable');
      expect(showSchema(model(), { id: formatId, select: 'placement' }).scope).toContain(
        'definition location',
      );
    });

    it('shape 原样保留 type、零值 const/default 和标量边界', (): void => {
      const document = model();
      assert.isDefined(document.schema.definitions);
      document.schema.definitions.bounded = {
        type: 'number',
        const: 0,
        default: 0,
        minimum: 0,
        maximum: 1,
      };
      expect(
        showSchema(document, { id: 'schema:#/definitions/bounded', select: 'shape' }).constraints,
      ).toEqual({
        type: 'number',
        const: 0,
        default: 0,
        minimum: 0,
        maximum: 1,
      });
    });

    it('allOf 共同约束单独保留，不能与某一分支的 required 混为一组', (): void => {
      const document = model();
      assert.isDefined(document.schema.definitions);
      document.schema.definitions.composed = {
        type: 'object',
        required: ['shared'],
        allOf: [
          { required: ['left'], properties: { left: { type: 'string' } } },
          { required: ['right'], properties: { right: { type: 'number' } } },
        ],
      };
      const id = 'schema:#/definitions/composed';
      expect(showSchema(document, { id, owner: 'composed', select: 'shape' })).toMatchObject({
        required: ['shared'],
        items: [
          expect.objectContaining({ id: `${id}/allOf/0`, operator: 'allOf' }),
          expect.objectContaining({ id: `${id}/allOf/1`, operator: 'allOf' }),
        ],
      });
      expect(
        showSchema(document, { id, owner: 'composed', select: 'shape', branch: `${id}/allOf/0` }),
      ).toMatchObject({
        required: ['left'],
        enclosing: [
          { id, operator: 'allOf', required: ['shared'], constraints: { type: 'object' } },
        ],
      });
    });

    it('oneOf 分支不合并兄弟约束，后续直接读取子节点仍保留共同 required', (): void => {
      const document = model();
      assert.isDefined(document.schema.definitions);
      document.schema.definitions.choice = {
        type: 'object',
        required: ['common'],
        oneOf: [{ required: ['left'] }, { required: ['right'] }],
      };
      const id = 'schema:#/definitions/choice';
      const branch = `${id}/oneOf/0`;
      const selected = showSchema(document, { id: branch, owner: 'choice', select: 'shape' });
      expect(selected).toMatchObject({
        required: ['left'],
        enclosing: [{ id, operator: 'oneOf', required: ['common'] }],
      });
      expect(JSON.stringify(selected)).not.toContain('right');
    });

    it('不支持的位置或消费参数显式拒绝，不假装已按参数过滤', (): void => {
      expect((): ReturnType<typeof showSchema> => showSchema(model(), { id: formatId, at: '/field', select: 'shape' })).toThrow(
        'does not accept --at',
      );
      expect((): ReturnType<typeof showSchema> => showSchema(model(), { id: formatId, query: 'format' })).toThrow(
        'does not accept --query',
      );
      expect((): ReturnType<typeof findSchema> => findSchema(model(), { owner: 'tableColumn', at: '/field' })).toThrow(
        'does not accept --at',
      );
      expect((): ReturnType<typeof findSchema> => findSchema(model(), { owner: 'tableColumn', branch: formatId })).toThrow(
        'does not accept --branch',
      );
    });

    it('rules 和 example 只返回可继续读取的相关引用', (): void => {
      const options = { id: formatId, branch: `${formatId}/anyOf/1` };
      expect(showSchema(model(), { ...options, select: 'rules' }).items).toEqual([
        { id: 'semantic:fields:1', title: 'Time format' },
      ]);
      expect(showSchema(model(), { ...options, select: 'example' }).items).toEqual([
        { id: 'example:table-time-format' },
      ]);
      expect(JSON.stringify(showSchema(model(), { ...options, select: 'rules' }))).not.toContain(
        'Keep original amounts',
      );
    });

    it('注册的使用与定义规则在 card、placement、shape 中出现，没有 owner 时不贴使用规则', (): void => {
      const document = model();
      assert.isDefined(document.schema.definitions);
      document.schema.definitions.box = {
        type: 'object',
        properties: { entry: { $ref: '#/definitions/value' } },
      };
      document.schema.definitions.value = { type: 'string' };
      document.modules.fields.rules = [
        {
          id: 'container-rule',
          description: '容器中的引用必须保持稳定',
          valid: ['valid-box'],
          invalid: ['invalid-box'],
        },
        { id: 'value-rule', description: '值应保留原始类型', valid: [], invalid: [] },
        { id: 'unregistered-rule', description: '无关模块规则不能自动附带' },
      ];
      document.ruleBindings = buildRuleBindings(document, {
        'container-rule': { owners: ['box'] },
        'value-rule': { owners: ['value'] },
      });
      const id = 'schema:#/definitions/value';
      for (const select of ['card', 'placement', 'shape']) {
        expect(showSchema(document, { id, owner: 'box', select }).contextRules).toEqual([
          { id: 'rule:container-rule', description: '容器中的引用必须保持稳定' },
          { id: 'rule:value-rule', description: '值应保留原始类型' },
        ]);
        expect(showSchema(document, { id, select }).contextRules).toEqual([
          { id: 'rule:value-rule', description: '值应保留原始类型' },
        ]);
      }
      expect(showSchema(document, { id, owner: 'box', select: 'rules' }).items).toEqual([
        { id: 'rule:container-rule', description: '容器中的引用必须保持稳定' },
        { id: 'rule:value-rule', description: '值应保留原始类型' },
      ]);
    });

    it('没有注册不回退附带模块规则，rules 仍保留相关 semantic 引用', (): void => {
      const document = model();
      document.modules.fields.rules = [{ id: 'not-linked', description: '不应因为同模块就附带' }];
      expect(
        showSchema(document, { id: formatId, owner: 'tableColumn', select: 'card' }).contextRules,
      ).toEqual([]);
      document.ruleBindings = [
        {
          id: 'binding-context',
          description: '绑定中的输入保持一致',
          owners: ['fieldBinding'],
          valid: [],
          invalid: [],
        },
      ];
      expect(
        showSchema(document, {
          id: formatId,
          owner: 'fieldBinding',
          select: 'rules',
          branch: `${formatId}/anyOf/1`,
        }).items,
      ).toEqual([
        { id: 'rule:binding-context', description: '绑定中的输入保持一致' },
        { id: 'semantic:fields:1', title: 'Time format' },
      ]);
    });

    it('递归引用终止，未知身份、非法指针和非子分支明确失败', (): void => {
      expect(findSchema(model(), { owner: 'recursive', query: 'format' }).items).toEqual([
        expect.objectContaining({ path: 'recursive.format' }),
      ]);
      expect((): ReturnType<typeof findSchema> => findSchema(model(), { owner: 'missing', query: 'format' })).toThrow(
        'Unknown schema owner',
      );
      expect((): ReturnType<typeof showSchema> => showSchema(model(), { id: 'schema:#/definitions/missing' })).toThrow(
        'Unknown schema pointer',
      );
      expect((): ReturnType<typeof showSchema> => showSchema(model(), { id: 'schema:#/definitions/__proto__' })).toThrow(
        'Unknown schema pointer',
      );
      expect((): ReturnType<typeof showSchema> =>
        showSchema(model(), { id: formatId, branch: 'schema:#/definitions/exportOptions' }),
      ).toThrow('Unknown branch');
    });

    it('真实生成知识可定位表格格式，并读取 time 分支所需的父字段', (): void => {
      const document = decodeKnowledge(
        readFileSync(
          'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/model.json',
          'utf8',
        ),
      );
      const result = findSchema(document, { owner: 'tableColumn', query: 'format' });
      expect(result.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ owner: 'tableColumn', path: 'tableColumn.field.format' }),
        ]),
      );
      const id = 'schema:#/definitions/staticFieldBinding/anyOf/1/properties/format';
      expect(showSchema(document, { id, owner: 'tableColumn', select: 'placement' })).toMatchObject(
        { path: 'tableColumn.field.format', parentRequired: ['field'] },
      );
    });
  });
});

describe('local-authoring-contract-query', (): void => {
  const source: QueryKnowledge = decodeKnowledge(
    readFileSync(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/model.json',
      'utf8',
    ),
  );
  const registrations: Record<string, ContractRegistration> = JSON.parse(
    readFileSync('docs/page-metadata/reference-map.json', 'utf8'),
  ).authoringContracts;
  const model: QueryKnowledge = {
    ...source,
    contracts: buildContractBindings(source, registrations),
  };
  function page(field: unknown = { data: 'main', field: 'amount' }): {
    schemaVersion?: string;
    sections: Array<{
      components: Array<{
        type: string;
        id: string;
        props: Record<string, unknown>;
        layout?: { span: number };
        data?: Record<string, string>;
      }>;
    }>;
    dataSources: {
      sample: { source: { type: string; rows: Array<{ amount: number; hidden: string }> } };
    };
  } {
    return {
      sections: [
        {
          components: [
            {
              type: 'table',
              id: 'duplicate',
              layout: { span: 12 },
              data: { main: 'sample' },
              props: {
                columns: [{ field, title: 'Amount' }],
                toolbar: { export: { format: 'xlsx' } },
              },
            },
          ],
        },
      ],
      dataSources: {
        sample: {
          source: { type: 'inline', rows: [{ amount: 12.56, hidden: 'PRIVATE_UNRELATED' }] },
        },
      },
    };
  }
  const fieldAt = '/sections/0/components/0/props/columns/0/field';
  function resolve(document: unknown = page(), aspect = 'numeric-format', at = fieldAt): ReturnType<typeof resolveDocumentContract> {
    return resolveDocumentContract(model, { at, aspect }, document);
  }
  function semanticText(result: ReturnType<typeof resolve>, id: string): string {
    return (result.items as Array<Record<string, unknown>>)
      .filter((item): boolean => item.kind === 'semantic' && item.source === id)
      .map((item): unknown => item.text)
      .join('');
  }

  describe('目标字段关联的结构和行为契约', (): void => {
    function contractByAspect(
      knowledge: QueryKnowledge,
      aspect: string,
    ): NonNullable<QueryKnowledge['contracts']>[number] {
      return requiredFixture(
        knowledge.contracts?.find((item): boolean => item.aspect === aspect),
        aspect,
      );
    }

    it('直接关联绑定位置，不先找例子，返回完整原文而不读取数据行', (): void => {
      const document = page();
      const before = JSON.stringify(document);
      const result = resolve(document);
      expect(result).toMatchObject({
        kind: 'contract',
        status: 'resolved',
        coverage: 'registered',
        complete: true,
        acceptance: 'not-assessed',
        unresolved: [],
      });
      const entry = contractByAspect(model, 'numeric-format');
      for (const semantic of entry.semantics) {
        expect(semanticText(result, semantic.id)).toBe(
          model.modules[semantic.module].semantics[semantic.section],
        );
      }
      expect(JSON.stringify(result)).not.toContain('PRIVATE_UNRELATED');
      expect(JSON.stringify(result)).toContain('6.106');
      expect(JSON.stringify(result)).toContain('number-5');
      expect(JSON.stringify(document)).toBe(before);
      expect(result.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'structure' })]),
      );
    });

    it('普通精度保留产品边界，创作工具与符号方向留在各自章节', (): void => {
      const result = resolve();
      const entry = contractByAspect(model, 'numeric-format');
      const text = entry.semantics.map((part): string => semanticText(result, part.id)).join('\n');
      expect(text).toContain('组件绑定的显式format优先');
      expect(text).toContain('0.42不自动变42%');
      expect(text).toContain('6.106 及更早版本不能声明新预设');
      expect(text).toContain('其他显式业务 `missingText` 保留');
      expect(text).toContain('XLSX 保留数值单元格的原始值及数值类型');
      expect(text).toContain('基础 `number-0/1/2/3/4/5`');
      expect(text).toContain('编辑数值后继续生效');
      expect(text).not.toContain('PRESENTATION_FORMAT_ADJUSTED');
      expect(text).not.toContain('PRESENTATION_PRECISION_LIMIT');
      expect(text).not.toContain('colorRule');
      expect(text).not.toContain('变化箭头');
    });

    it('signed一次关联共同规则和符号方向，无需先消费numeric', (): void => {
      const result = resolve(page(), 'signed-number');
      const entry = contractByAspect(model, 'signed-number');
      const text = entry.semantics.map((part): string => semanticText(result, part.id)).join('\n');
      expect(text).toContain('组件绑定的显式format优先');
      expect(text).toContain('missingText');
      expect(text).toContain('6.107');
      expect(text).toContain('舍入后零为普通文字且无箭头');
      expect(text).toContain('number-2-signed');
      expect(text).toContain('6.18');
      expect(text).toContain('默认最多三位小数');
      expect(text).not.toContain('PRESENTATION_FORMAT_ADJUSTED');
      for (const part of entry.semantics) {
        expect(semanticText(result, part.id)).toBe(
          model.modules[part.module].semantics[part.section],
        );
      }
    });

    it('紧凑枚举保留全部合法值，不以缩短输出删除格式', (): void => {
      const result = resolve();
      const items = result.items as Array<{
        kind: string;
        id: string;
        enum?: unknown[];
        items?: unknown[];
      }>;
      const structure = requiredFixture(items.find((item): false | unknown[] | undefined => item.kind === 'structure' && item.enum), 'items entry');
      const original = showSchema(model, { id: structure.id, select: 'shape' }).items as Array<{
        kind: string;
        value?: unknown;
      }>;
      expect(structure.enum).toEqual(
        original.filter((item): boolean => item.kind === 'enum').map((item): unknown => item.value),
      );
      expect(structure.items).toEqual(original.filter((item): boolean => item.kind !== 'enum'));
    });

    it('旧6.106页面读取高精度规则保留版本下限，不等于能力已通过验收', (): void => {
      const document = page({ data: 'main', field: 'amount', format: 'number-5' });
      document.schemaVersion = '6.106';
      const before = JSON.stringify(document);
      const result = resolve(document);
      const entry = contractByAspect(model, 'numeric-format');
      const text = entry.semantics.map((part): string => semanticText(result, part.id)).join('\n');
      expect(text).toContain('6.106 及更早版本不能声明新预设');
      expect(text).toContain('6.107');
      expect(result.acceptance).toBe('not-assessed');
      expect(JSON.stringify(document)).toBe(before);
    });

    it('字符串绑定和未声明format的对象绑定均可查，不要求提前修改页面', (): void => {
      expect(resolve(page('amount')).status).toBe('resolved');
      expect(resolve(page(), 'numeric-format', `${fieldAt}/format`).status).toBe('resolved');
      expect(resolve(page(), 'time-format').status).toBe('resolved');
    });

    it('不把导出format、列标题或导航职责当作数值格式', (): void => {
      const base = '/sections/0/components/0/props';
      for (const at of [
        `${base}/toolbar/export/format`,
        `${base}/columns/0/title`,
        `${base}/columns/0`,
      ]) {
        expect(resolve(page(), 'numeric-format', at)).toMatchObject({
          status: 'unregistered',
          coverage: 'partial',
          complete: false,
          items: [],
        });
      }
      expect(resolve(page(), 'display-unit', `${base}/columns/0/title`).status).toBe(
        'unregistered',
      );
    });

    it('位置未解析和缺登记分别给出缺口，未知aspect不回退宽搜', (): void => {
      expect((): ReturnType<typeof resolve> => resolve(page(), 'not-registered')).toThrow('available:');
      expect(
        resolve(page(), 'numeric-format', '/sections/0/components/0/props/columns/0/format'),
      ).toMatchObject({ status: 'not-found', complete: false });
      const document = page();
      document.sections[0].components[0].type = 'unknown';
      expect(resolve(document)).toMatchObject({ status: 'needs-context', complete: false });
      expect((): ReturnType<typeof resolveDocumentContract> => resolveDocumentContract(model, { aspect: 'numeric-format' }, page())).toThrow(
        '--at',
      );
    });

    it('重复组件id按实际位置选择，并保持无关载荷增长不影响输出', (): void => {
      const document = page();
      document.sections[0].components.push({
        type: 'text',
        id: 'duplicate',
        props: { text: 'Other' },
      });
      const original = JSON.stringify(resolve(document));
      document.dataSources.sample.source.rows[0].hidden = 'PRIVATE_UNRELATED'.repeat(5000);
      expect(JSON.stringify(resolve(document))).toBe(original);
      expect(resolve(document, 'numeric-format', '/sections/0/components/1').status).toBe(
        'unregistered',
      );
    });

    it('带符号精度与时间规则各自关联，明确未评估运行效果', (): void => {
      const signed = JSON.stringify(resolve(page(), 'signed-number'));
      expect(signed).toContain('number-5-signed');
      expect(signed).toContain('6.107');
      const time = JSON.stringify(resolve(page(), 'time-format'));
      expect(time).toContain('UTC+8');
      expect(time).toContain('Excel');
      expect(time).not.toContain('百分比创作与覆盖边界');
      const unit = resolve(page(), 'display-unit', '/sections/0/components/0/props/columns/0');
      expect(unit).toMatchObject({
        status: 'resolved',
        coverage: 'partial',
        acceptance: 'not-assessed',
      });
      expect(unit.unresolved).not.toEqual([]);
    });

    it('条件字段仅给具体静态case位置，不宣称普通格式规则已覆盖选择关系', (): void => {
      const document = page({
        byFilter: {
          filterId: 'currency',
          cases: {
            RMB: { data: 'main', field: 'cny' },
            USD: { data: 'main', field: 'usd' },
          },
        },
      });
      const result = resolve(document);
      expect(result).toMatchObject({
        status: 'needs-context',
        coverage: 'partial',
        complete: false,
      });
      expect(result.items).toEqual([
        expect.objectContaining({ kind: 'binding', documentAt: `${fieldAt}/byFilter/cases/RMB` }),
        expect.objectContaining({ kind: 'binding', documentAt: `${fieldAt}/byFilter/cases/USD` }),
      ]);
      expect(resolve(document, 'numeric-format', `${fieldAt}/byFilter/cases/USD`).status).toBe(
        'resolved',
      );
      const malformed = page({ field: 'amount', byFilter: { filterId: 'currency', cases: {} } });
      expect(resolve(malformed).complete).toBe(false);
    });

    it('指标卡与图表真实绑定位置复用契约，常量格式保留未登记', (): void => {
      const document = page();
      document.sections[0].components.push({
        type: 'metricCard',
        id: 'card',
        props: {
          rows: [{ label: 'Amount', valueField: 'amount' }],
        },
      });
      document.sections[0].components.push({
        type: 'barChart',
        id: 'chart',
        props: {
          categoryField: 'category',
          series: [
            { field: 'amount', label: 'Amount' },
            { value: 10, format: 'number' },
          ],
        },
      });
      expect(
        resolve(document, 'numeric-format', '/sections/0/components/1/props/rows/0/valueField')
          .status,
      ).toBe('resolved');
      expect(
        resolve(document, 'numeric-format', '/sections/0/components/2/props/series/0/field').status,
      ).toBe('resolved');
      expect(
        resolve(document, 'numeric-format', '/sections/0/components/2/props/series/1/format'),
      ).toMatchObject({ status: 'unregistered', coverage: 'partial', complete: false });
    });

    it('登记标题、owner、结构和示例漂移均使生成失败', (): void => {
      const original = registrations['numeric-format'];
      expect((): ReturnType<typeof buildContractBindings> =>
        buildContractBindings(source, { broken: { ...original, owners: ['missing'] } }),
      ).toThrow('owner');
      expect((): ReturnType<typeof buildContractBindings> =>
        buildContractBindings(source, {
          broken: { ...original, structures: ['#/definitions/missing'] },
        }),
      ).toThrow('schema');
      expect((): ReturnType<typeof buildContractBindings> =>
        buildContractBindings(source, { broken: { ...original, examples: ['example:missing'] } }),
      ).toThrow('example');
      expect((): ReturnType<typeof buildContractBindings> =>
        buildContractBindings(source, {
          broken: {
            ...original,
            semantics: [{ module: 'field-bindings-and-formats', headings: ['renamed'] }],
          },
        }),
      ).toThrow('heading');
      expect((): ReturnType<typeof buildContractBindings> =>
        buildContractBindings(source, {
          broken: { ...original, semantics: [{ module: 'missing', headings: [] }] },
        }),
      ).toThrow('module');
    });

    it('已生成正文身份漂移不能静默继续读取', (): void => {
      const changed = structuredClone(model);
      const selected = contractByAspect(changed, 'numeric-format').semantics[0];
      changed.modules[selected.module].semantics[selected.section] += '\nchanged';
      expect((): ReturnType<typeof resolveDocumentContract> =>
        resolveDocumentContract(changed, { at: fieldAt, aspect: 'numeric-format' }, page()),
      ).toThrow('Stale contract source');
    });
  });
});

describe('local-authoring-query-rules', (): void => {
  function fixture(): QueryKnowledge {
    return {
      schemaVersion: '6.107',
      schema: {
        definitions: { box: { properties: { type: { const: 'box' } } }, value: { type: 'object' } },
      },
      nodes: [],
      topics: {},
      modules: {
        boxes: {
          file: 'boxes.md',
          title: 'Boxes',
          semantics: [],
          examples: [],
          rules: [
            {
              id: 'binding-unique',
              description: 'Bindings are unique within their owning box',
              valid: ['box-example'],
              invalid: ['box-duplicate'],
            },
          ],
        },
      },
    };
  }

  describe('precise product rule associations', (): void => {
    it('resolves component owners through the component slot despite duplicate discriminator values', (): void => {
      const model = fixture();
      model.schema.definitions = {
        legend: { properties: { type: { const: 'box' } } },
        box: { properties: { type: { const: 'box' } } },
        section: {
          properties: { components: { items: { oneOf: [{ $ref: '#/definitions/box' }] } } },
        },
      };
      expect(componentSchemaOwner(model, 'box')).toBe('box');
      expect(componentSchemaOwner(model, 'missing')).toBeUndefined();
      expect(componentSchemaOwner(fixture(), 'box')).toBeUndefined();
    });
    it('derives wording and witnesses from product rules and attaches only registered owners', (): void => {
      const model = fixture();
      model.ruleBindings = buildRuleBindings(model, {
        'binding-unique': { owners: ['box', 'value'] },
      });
      expect(rulesForOwners(model, ['box'])).toEqual([
        { id: 'rule:binding-unique', description: 'Bindings are unique within their owning box' },
      ]);
      expect(rulesForOwners(model, ['other'])).toEqual([]);
      expect(findRules(model, { owner: 'box', query: 'unique' }).items).toHaveLength(1);
      expect(showRule(model, { id: 'rule:binding-unique' })).toMatchObject({
        complete: true,
        owners: ['box', 'value'],
      });
      expect(
        showRule(model, { id: 'rule:binding-unique', select: 'counterexample' }).items,
      ).toEqual([
        {
          id: 'box-duplicate',
          purpose:
            'invalid contract witness; not distributed in local Skill, validate with scripts/cli.mjs validate',
        },
      ]);
    });

    it('fails unknown rule and owner references at generation and keeps old knowledge readable', (): void => {
      expect((): ReturnType<typeof buildRuleBindings> => buildRuleBindings(fixture(), { missing: { owners: ['box'] } })).toThrow(
        'Unknown authoring rule',
      );
      expect((): ReturnType<typeof buildRuleBindings> =>
        buildRuleBindings(fixture(), { 'binding-unique': { owners: ['missing'] } }),
      ).toThrow('Unknown owner');
      expect(rulesForOwners(fixture(), ['box'])).toEqual([]);
      expect((): ReturnType<typeof showRule> => showRule(fixture(), { id: 'rule:missing' })).toThrow('Unknown rule');
    });
  });
});

describe('local-authoring-query-budget', (): void => {
  describe('small incremental knowledge responses', (): void => {
    it('pages all items within the wire budget and binds cursors to request and content', (): void => {
      const items = Array.from({ length: 20 }, (_, index): { id: string; title: string } => ({
        id: String(index),
        title: '知识'.repeat(40),
      }));
      const request = { kind: 'schema' as const, query: 'format', limit: 30 };
      const result = { kind: 'schema', items };
      const actual: unknown[] = [];
      let cursor: string | undefined;
      do {
        const page = queryPage(result, { ...request, cursor }, 'find');
        expect(jsonBytes(page)).toBeLessThanOrEqual(1024);
        actual.push(...(page.items as unknown[]));
        cursor = page.next as string | undefined;
      } while (cursor);
      expect(actual).toEqual(items);
      const first = queryPage(result, request, 'find');
      const reordered = queryPage(
        result,
        { cursor: String(first.next), limit: 30, query: 'format', kind: 'schema' },
        'find',
      );
      expect(reordered.offset).toBe((first.items as unknown[]).length);
      expect((): ReturnType<typeof queryPage> =>
        queryPage(result, { ...request, query: 'changed', cursor: String(first.next) }, 'find'),
      ).toThrow('Stale');
      expect((): ReturnType<typeof queryPage> =>
        queryPage(
          { ...result, items: items.slice(1) },
          { ...request, cursor: String(first.next) },
          'find',
        ),
      ).toThrow('Stale');
      const versioned = queryPage(result, request, 'find', 'knowledge-v1');
      expect((): ReturnType<typeof queryPage> =>
        queryPage(result, { ...request, cursor: String(versioned.next) }, 'find', 'knowledge-v2'),
      ).toThrow('Stale');
    });

    it('does not pretend an oversized atom was emitted or return an infinite same-position cursor', (): void => {
      const item = { id: 'huge', pointer: '/long', text: '大'.repeat(2000) };
      const response = queryPage({ id: 'example:big', items: [item] }, {}, 'show');
      expect(response.status).toBe('needs-expand');
      expect(response.complete).toBe(false);
      expect(response.next).toBeUndefined();
      expect(response.target).toEqual({ id: 'huge', pointer: '/long' });
      expect(JSON.stringify(response)).not.toContain(item.text);
      expect(jsonBytes(response)).toBeLessThanOrEqual(2048);
    });

    it('rejects a previous knowledge edition cursor even when this selected result stayed unchanged', (): void => {
      const model: QueryKnowledge = {
        schemaVersion: '6.107',
        schema: {},
        topics: {},
        nodes: [],
        modules: {},
        ruleBindings: [
          {
            id: 'one',
            description: 'First rule',
            owners: ['table'],
            valid: [],
            invalid: [],
          },
          {
            id: 'two',
            description: 'Second rule',
            owners: ['table'],
            valid: [],
            invalid: [],
          },
        ],
      };
      const options = { kind: 'rule' as const, limit: 1 };
      const load = (): never => {
        throw new Error('Rules must not load an example');
      };
      const first = queryKnowledge(model, 'find', options, load);
      model.schemaVersion = '6.108';
      expect((): ReturnType<typeof queryKnowledge> =>
        queryKnowledge(model, 'find', { ...options, cursor: String(first.next) }, load),
      ).toThrow('Stale');
    });

    it('retains incomplete dependency and refinement states even on an empty or final page', (): void => {
      const empty = queryPage({ status: 'needs-expand', items: [] }, {}, 'show');
      expect(empty.complete).toBe(false);
      const dependencies = queryPage(
        { complete: false, items: [{ id: 'runtime-source' }] },
        {},
        'show',
      );
      expect(dependencies.complete).toBe(false);
      expect(dependencies.next).toBeUndefined();
    });

    it('gives precise child positions for explicitly selected large payload objects', (): void => {
      const result = {
        id: 'example:big',
        at: '/dataSources/main/source/query',
        value: { body: { rows: '保留'.repeat(2000) }, language: 'dqe' },
      };
      const page = queryPage(result, {}, 'show');
      expect(page.status).toBe('needs-expand');
      expect(page.complete).toBe(false);
      expect(page.items).toEqual([
        {
          at: '/dataSources/main/source/query/body',
          type: 'object',
          bytes: jsonBytes(result.value.body),
        },
        { at: '/dataSources/main/source/query/language', type: 'string', bytes: jsonBytes('dqe') },
      ]);
      expect(JSON.stringify(page)).not.toContain(result.value.body.rows);
      expect(jsonBytes(page)).toBeLessThanOrEqual(2048);
    });

    it('can discover new semantics outside an old curated topic and reconstruct every original character', (): void => {
      const text = [
        '## 时间格式与 UTC+8\n\n',
        '转换😀保留输入。'.repeat(700),
        '\n\n```json\n{"pattern":"HH:mm:ss"}\n```',
      ].join('');
      const model: QueryKnowledge = {
        schemaVersion: '6.107',
        schema: {},
        topics: {},
        nodes: [],
        modules: {
          formats: {
            file: 'formats.md',
            title: 'Formats',
            semantics: [text],
            rules: [],
            examples: [],
          },
        },
      };
      model.passages = buildPassageIndex(model);
      const found = findSemantic(model, { query: 'UTC+8' });
      expect((found.items as unknown[]).length).toBeGreaterThan(0);
      expect((found.items as Array<{ preview: string }>)[0].preview.length).toBeGreaterThan(0);
      const result = showSemantic(model, { id: 'semantic:formats:0', select: 'text' });
      const parts: Array<{ text: string }> = [];
      let cursor: string | undefined;
      do {
        const page = queryPage(
          result,
          { id: 'semantic:formats:0', select: 'text', cursor },
          'show',
        );
        expect(jsonBytes(page)).toBeLessThanOrEqual(2048);
        parts.push(...(page.items as Array<{ text: string }>));
        cursor = page.next as string | undefined;
      } while (cursor);
      expect(parts.map((part): string => part.text).join('')).toBe(text);
      expect(
        model.passages.some((passage): boolean =>
          text.slice(passage.start, passage.end).includes('```json\n'),
        ),
      ).toBe(true);
    });

    it('fails invalid cursors and unknown semantic resources explicitly', (): void => {
      expect((): ReturnType<typeof queryPage> => queryPage({ items: [] }, { cursor: 'malformed' }, 'find')).toThrow('cursor');
      const model: QueryKnowledge = {
        schemaVersion: '6',
        schema: {},
        topics: {},
        nodes: [],
        modules: {},
      };
      expect((): ReturnType<typeof showSemantic> => showSemantic(model, { id: 'semantic:missing:0' })).toThrow('Unknown semantic');
      expect((): ReturnType<typeof showSemantic> => showSemantic(model, { id: 'semantic:missing:0', at: '/ignored' })).toThrow(
        'accepts',
      );
    });

    it('discovers 6.151 dataSource.rowFilter via semantic, schema, example, and governed cards', (): void => {
      const skillRoot = 'metriccanvas-authoring/skill/metriccanvas-local-authoring';
      const live = decodeKnowledge(
        readFileSync(`${skillRoot}/references/authoring-knowledge/model.json`, 'utf8'),
      ) as QueryKnowledge;

      const semRowFilter = findSemantic(live, { query: '行过滤' }).items as Array<{
        owner: string;
        title: string;
      }>;
      expect(
        semRowFilter.some((item): boolean => item.owner === 'data-sources' && item.title.includes('行过滤')),
      ).toBe(true);
      const semRegionWhitelist = findSemantic(live, { query: '地区部 白名单' }).items as Array<{
        owner: string;
      }>;
      expect(semRegionWhitelist.some((item): boolean => item.owner === 'data-sources')).toBe(true);

      const schemaMatches = findSchema(live, { query: '地区部 白名单' }).items as Array<{
        id: string;
      }>;
      expect(
        schemaMatches.slice(0, 2).some((item): boolean => item.id.includes('/properties/rowFilter')),
      ).toBe(true);

      const exampleMatches = queryKnowledge(
        live,
        'find',
        { kind: 'example', query: 'rowFilter' },
        (): Record<string, never> => ({}),
      ).items as Array<{ id: string }>;
      expect(exampleMatches.some((item): boolean => item.id === 'example:data-source-row-filter')).toBe(
        true,
      );
      const exampleRegionMatches = queryKnowledge(
        live,
        'find',
        { kind: 'example', query: '地区部 行过滤' },
        (): Record<string, never> => ({}),
      ).items as Array<{ id: string }>;
      expect(
        exampleRegionMatches.some((item): boolean => item.id === 'example:data-source-row-filter'),
      ).toBe(true);

      for (const rel of [
        'references/governed/components/table.md',
        'references/governed/components/iocHeader.md',
        'references/governed/patterns/ioc-contract-overview.md',
        'references/governed/patterns/ioc-governance-topic-board.md',
      ]) {
        expect(readFileSync(`${skillRoot}/${rel}`, 'utf8')).toContain('rowFilter');
      }
    });
  });
});
