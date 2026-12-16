import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import type { DqeSimItemResult } from './execute';
import { fixtureWindow } from './page-window';
import { sortDqeRows } from './sort';

type Row = Record<string, string>;

/**
 * 本地 DQE 仿真数据：对齐真实宽表 Business-Manual_Auth_Standard_Info 的全量字段结构（无 维度组合 字段）。
 * 同一地区部下有多条代表处记录，不查 代表处 时模拟宽表多行返回，由前端 compute.distinct 兜底去重。
 */
const WIDE_ROWS: Row[] = [
  {
    地区部: '中国地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '上海代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '否',
    是否转授权: '是',
    是否有任命: '否',
  },
  {
    地区部: '中国地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '北京代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '中国地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '广东代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '否',
    是否转授权: '是',
    是否有任命: '否',
  },
  {
    地区部: '中国地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '深圳办事处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '中国地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '浙江代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '否',
    是否转授权: '否',
    是否有任命: '否',
  },
  {
    地区部: '欧洲地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '法国代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '欧洲地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '德国代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '欧洲地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '意大利代表处',
    地总是否向代表处授权: '否',
    是否销售管理规定: '否',
    是否转授权: '否',
    是否有任命: '是',
  },
  {
    地区部: '华东地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '杭州代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '否',
    是否有任命: '是',
  },
  {
    地区部: '华东地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '南京代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '亚太地区部',
    地区部是否销售管理规定: '是',
    地区部是否转授权: '是',
    地区部是否有任命: '是',
    代表处: '新加坡代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '是',
    是否转授权: '是',
    是否有任命: '是',
  },
  {
    地区部: '海湾多国管理部',
    地区部是否销售管理规定: '否',
    地区部是否转授权: '是',
    地区部是否有任命: '否',
    代表处: '阿联酋代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '否',
    是否转授权: '是',
    是否有任命: '否',
  },
  {
    地区部: '沙特代表处',
    地区部是否销售管理规定: '否',
    地区部是否转授权: '是',
    地区部是否有任命: '否',
    代表处: '沙特代表处',
    地总是否向代表处授权: '是',
    是否销售管理规定: '否',
    是否转授权: '是',
    是否有任命: '否',
  },
];

const TIME_FIELDS = new Set(['周期类型', '账期']);

function matchesField(row: Row, predicate: unknown): boolean {
  if (!isRecord(predicate) || !isInputArray(predicate.value_list)) {
    return false;
  }
  const name = String(predicate.field_name ?? '');
  if (TIME_FIELDS.has(name)) {
    return true;
  }
  if (!Object.hasOwn(row, name)) {
    return false;
  }
  const values = predicate.value_list.map(String);
  const operator = String(predicate.operator ?? '=');
  const matched = operator === '!=' ? !values.includes(row[name]) : values.includes(row[name]);
  return predicate.is_exclude === true ? !matched : matched;
}

export function executeAuthorizationNorms(
  input: unknown,
): (DqeSimItemResult & { columns?: null }) | undefined {
  if (
    !isRecord(input) ||
    input.query_type !== 'object' ||
    input.object_type !== 'Business-Manual_Auth_Standard_Info'
  ) {
    return undefined;
  }
  const outputFields = isInputArray(input.output_fields) ? input.output_fields.map(String) : [];
  const filter = isRecord(input.filter) ? input.filter : {};
  const predicates = isInputArray(filter.fields) ? filter.fields : [];
  const filtered = WIDE_ROWS.filter((row): boolean =>
    predicates.every((predicate): boolean => matchesField(row, predicate)),
  );
  const order = isRecord(input.order) ? input.order : {};
  const sorted = sortDqeRows(filtered, order, outputFields) ?? filtered;
  const page = fixtureWindow(order, Math.max(1, sorted.length));
  if (!page) {
    return {
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      data: [],
      total_count: 0,
      columns: null,
      dqe: {
        columns: [],
        orders: [],
        limit: -1,
        offset: -1,
        sql: null,
      },
    };
  }
  const { offset, limit } = page;
  const data = sorted
    .slice(offset, offset + limit)
    .map((row): { [k: string]: string } =>
      Object.fromEntries(outputFields.map((field): [string, string] => [field, row[field] ?? ''])),
    );
  return {
    code: 'SUCCESS',
    columns: null,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
    data,
    total_count: sorted.length,
  };
}
