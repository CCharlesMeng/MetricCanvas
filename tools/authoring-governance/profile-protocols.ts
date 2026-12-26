import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthoringProfile } from '../../packages/page/src/schema-profile';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';

interface Rule {
  id: string;
  errorCodes?: string[];
}

interface CatalogEntry {
  operations: string[];
  invariantIds?: string[];
  guidance?: string[];
}

const SCHEMA_GUIDANCE: Record<string, string> = {
  UNKNOWN_FIELD: '按 path 删除未声明属性，优先查看 allowedValues 和 fixOptions。',
  MISSING_REQUIRED_FIELD: '在对应节点补齐必填字段。',
  INVALID_ENUM: '从 allowedValues 中选取合法值。',
  INVALID_DISCRIMINATOR: '按组件或数据源类型选择正确分支。',
  TYPE_MISMATCH: '按 expected 校正值类型。',
  INVALID_ARRAY_LENGTH: '按数组长度上下限调整元素数量。',
  DUPLICATE_ARRAY_ITEM: '移除重复数组项。',
  OUT_OF_RANGE: '检查数值或字符串长度限制。',
  PATTERN_MISMATCH: '按指定格式修正字段值。',
  UNION_MISMATCH: '选择一个完整的合法分支，检查其必填项与互斥字段。',
};

const PRECONDITIONS: Record<string, string> = {
  GATEWAY_MULTI_FIELD_OR_SEARCH_REQUIRED: '后端分页多字段 OR 搜索需要网关 encodeSearch。',
  RECORD_JOIN_UNIQUE_KEY_VERIFICATION_REQUIRED:
    '对 pagedJoin.records 主表用真实数据验证 rowKey 逐行唯一。',
  DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED:
    '后端分页需要准确的 total_count 和稳定排序，抽查第二页及条件重置。',
};

function errorCatalog(
  dir: string,
  profile: AuthoringProfile,
  operations: Record<string, unknown>,
): string {
  const errors: Record<string, CatalogEntry> = Object.create(null);
  function entry(code: string): CatalogEntry {
    errors[code] ??= { operations: [] };
    return errors[code];
  }
  for (const [name, descriptor] of Object.entries(operations)) {
    for (const code of (descriptor as { errorCodes: string[] }).errorCodes) {
      entry(code).operations.push(name);
    }
  }
  const rules: { invariants: Rule[] } = JSON.parse(
    readFileSync(join(dir, 'invariants.json'), 'utf8'),
  );
  for (const rule of rules.invariants) {
    for (const code of rule.errorCodes ?? []) {
      const item = entry(code);
      item.invariantIds ??= [];
      item.invariantIds.push(rule.id);
    }
  }
  for (const [code, guide] of Object.entries(SCHEMA_GUIDANCE)) {
    entry(code).guidance = [guide];
  }
  for (const [code, guide] of Object.entries(PRECONDITIONS)) {
    entry(code).guidance = [guide];
    entry(code).operations.push('page.lint');
  }
  entry('QUERY_MAPPING_ERROR').guidance = [
    '普通查询检查 fields.<id>.queryField。分支映射值已确认时，按原名补齐该 case 的 DQE 输出。输出固定时按真实输出名或公式别名修正映射值。保留字段，不用字段 ID 替换指标名。',
  ];
  entry('QUERY_MODES_FIELD_MAPPING_MISMATCH').guidance = [
    '根字段只移除 queryField 属性，保留字段及类型。按分支补齐 fieldMappings，核对 output_dims、output_metrics 和公式别名。',
  ];
  return canonicalizeJson({
    format: 'metriccanvas-error-catalog/1',
    profile,
    invariantSource: 'protocols/invariants.json',
    errors,
  });
}

interface RequiredFields {
  required?: string[];
  anyOf?: RequiredFields[];
}

function componentRow(dir: string, file: string): string {
  const name = file.slice(0, -5);
  const slice: {
    definitions: Record<
      string,
      RequiredFields & {
        properties: { props: RequiredFields };
      }
    >;
  } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const component = slice.definitions[`${name}Component`];
  const props = component.properties.props;
  const requirements = (props.anyOf ?? [props])
    .map((item): string =>
      item.required && item.required.length > 0 ? item.required.join(', ') : '见组件规则',
    )
    .join(' 或 ');
  return `| ${name} | ${component.required?.includes('data') ? '必填' : '非必填'} | ${requirements} | schemas/components/${name} |`;
}

function componentPreconditions(content: string, profile: AuthoringProfile): string {
  const dir = join(content, 'schemas/components');
  const files = readdirSync(dir)
    .filter((file): boolean => file.endsWith('.json'))
    .sort();
  return [
    `# ${profile} 组件前置条件`,
    '',
    '组件须声明 id、type、layout、props。下表列出直接必填项和可选分支，嵌套约束及互斥条件以对应 Schema 为准。字段绑定使用页面字段 ID，数据源引用必须已声明。',
    '',
    '| 组件 | data | props 必填项 | Schema |',
    '| --- | --- | --- | --- |',
    ...files.map((file): string => componentRow(dir, file)),
    '',
    '## 部署前检查',
    '',
    '先运行 page.validate 和 page.lint。warnings 需要修正，runtimePreconditions 需要核实外部能力，静态通过不能替代以下检查。',
    '',
    ...Object.entries(PRECONDITIONS).map(([code, guide]): string => `- ${code} ${guide}`),
    '',
  ].join('\n');
}

export function writeProfileProtocols(
  content: string,
  profile: AuthoringProfile,
  operations: Record<string, unknown>,
): void {
  const dir = join(content, 'protocols');
  writeFileSync(join(dir, 'error-catalog.json'), errorCatalog(dir, profile, operations));
  writeFileSync(join(dir, 'component-preconditions.md'), componentPreconditions(content, profile));
}
