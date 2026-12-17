import { chartOptionScopes } from '../components/chart-option';
import { walkDocumentComponents } from '../components/component-walk';
import { defaultMainBindingPaths } from '../fields/field-binding-defaults';
import { collectFilterTextValueReferences } from '../filters/filter-text-value';
import { headerDeclarations } from '../ioc/header-binding';
import { nativePreparationPaths } from '../ioc/native-preparation-capability';
import { collectTextValueCompositions, collectTextValueReferences } from '../params/page-param';
import {
  INDEPENDENT_EXCLUSION_CANDIDATES_MINOR,
  UNRESTRICTED_FILTER_CLEAR_MINOR,
} from '../version-bounds';
import {
  arrayValue,
  componentPaths,
  dataSourcePaths,
  filterPaths,
  findPaths,
  has,
  namedFormatPaths,
  nonEmptyArray,
  props,
  record,
  type PageCapabilityDefinition,
} from './helpers';

function containsInlineParam(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsInlineParam);
  }
  const item = record(value);
  if (!item) {
    return false;
  }
  if (
    typeof item.param === 'string' &&
    Object.keys(item).every((key): boolean => ['param', 'part', 'window'].includes(key))
  ) {
    return true;
  }
  return Object.values(item).some(containsInlineParam);
}

function booleanCandidatePaths(document: unknown): string[] {
  const filters = record(document)?.filters;
  if (!Array.isArray(filters)) {
    return [];
  }
  const ids = new Set(
    filters.filter((f: unknown): boolean => record(f)?.type === 'boolean').map((f: unknown): unknown => record(f)?.id),
  );
  return filterPaths(
    document,
    (f): boolean =>
      f.type === 'dimension' &&
      (arrayValue(record(f.candidateContext)?.filterIds) ?? []).some((id): boolean => ids.has(id)),
  );
}

function isRelativeDefault(value: unknown): boolean {
  const candidate = record(value);
  return candidate !== undefined && typeof candidate.unit === 'string';
}

/** 只检查格式声明；原始数据行中的同名键不声明展示能力。 */
function millionFormatPaths(document: unknown): string[] {
  return namedFormatPaths(document, /^compact-million-[012]$/);
}

function periodFormatPaths(document: unknown): string[] {
  return namedFormatPaths(document, /^period$/);
}

function timeFormatPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    paths.push(
      ...findPaths(component.props, (node): boolean => record(node.format)?.type === 'time').map(
        (own): string => `${path}/props${own}/format`,
      ),
    );
  });
  return paths;
}

function groupedDictionaryPaths(fields: Record<string, unknown>, path: string): string[] {
  return Object.entries(fields).flatMap(([key, field]): string[] =>
    record(record(field)?.defaultFormat)?.type === 'dictionary'
      ? [`${path}/${key}/defaultFormat`]
      : [],
  );
}

function dictionaryFormatPaths(document: unknown): string[] {
  const paths: string[] = [];
  for (const sourcePath of dataSourcePaths(document, (): true => true)) {
    const sourceId = sourcePath.slice('/dataSources/'.length);
    const fields = record(record(record(document)?.dataSources)?.[sourceId])?.fields;
    const fieldsRecord = record(fields);
    if (!fieldsRecord) {
      continue;
    }
    for (const [key, entry] of Object.entries(fieldsRecord)) {
      const item = record(entry);
      if (!item) {
        continue;
      }
      if (record(item.defaultFormat)?.type === 'dictionary') {
        paths.push(`${sourcePath}/fields/${key}/defaultFormat`);
        continue;
      }
      if (key === 'dimensions' || key === 'measures') {
        paths.push(...groupedDictionaryPaths(item, `${sourcePath}/fields/${key}`));
      }
    }
  }
  walkDocumentComponents(document, (component, path): void => {
    paths.push(
      ...findPaths(component.props, (node): boolean => record(node.format)?.type === 'dictionary').map(
        (own): string => `${path}/props${own}/format`,
      ),
    );
  });
  return paths;
}

export const filterAndFormatCapabilities = {
  'dictionary-value-format': {
    minor: 145,
    legacyReadable: false,
    description: '字段默认格式与字段绑定可引用集成应用注册的展示字典',
    usedAt: dictionaryFormatPaths,
  },
  'finalization-name-list': {
    minor: 140,
    legacyReadable: false,
    description: '自然期间可按多个定稿名称选择当年最早的可用定稿月',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean =>
        Array.isArray(record(filter.default)?.finalizationName),
      ).map((path): string => `${path}/default/finalizationName`),
  },
  'number-ungrouped': {
    minor: 123,
    legacyReadable: false,
    description: '普通数值默认千分位，ungrouped 显式关闭且保留精度和符号',
    usedAt: (document): string[] => namedFormatPaths(document, /^number(?:-[0-5])?-ungrouped(?:-signed)?$/),
  },
  'native-ioc-filter-preparation': {
    minor: 120,
    legacyReadable: false,
    description: 'IOC 重点名单原生异步解析与定稿默认值非阻塞初始化',
    usedAt: nativePreparationPaths,
  },
  'field-binding-default-main': {
    minor: 116,
    legacyReadable: false,
    description: '对象字段绑定省略 data 时固定引用 main 数据槽',
    usedAt: defaultMainBindingPaths,
  },
  'number-integer': {
    minor: 113,
    legacyReadable: false,
    description: '普通数值四舍五入为整数，舍入零不显示负号',
    usedAt: (document): string[] => namedFormatPaths(document, /^number-0$/),
  },
  'number-precision-five': {
    minor: 107,
    legacyReadable: false,
    description: '普通数值及带符号数值支持最多三、四、五位小数',
    usedAt: (document): string[] => namedFormatPaths(document, /^number-[345](?:-signed)?$/),
  },
  'time-value-format': {
    minor: 102,
    legacyReadable: false,
    description: '时间格式串按固定UTC+8统一展示与导出',
    usedAt: timeFormatPaths,
  },
  'semantic-numeric-formats': {
    minor: 93,
    legacyReadable: false,
    description: '按指标语义自适应单位、精度与计费时长',
    usedAt: (document): string[] =>
      namedFormatPaths(
        document,
        /^(?:count-adaptive|resource-adaptive|bytes-adaptive|minutes-adaptive|messages-adaptive|billing-hours|percent-raw|percent-adaptive(?:-signed)?)$/,
      ),
  },
  'adaptive-money-trimmed': {
    minor: 88,
    legacyReadable: false,
    description: '金额去尾零、人民币双呈现与美元K/M自适应',
    usedAt: (document): string[] =>
      namedFormatPaths(document, /^(?:cny-adaptive-trimmed(?:-no-yuan)?|usd-adaptive-km)$/),
  },
  'yoy-p-format': {
    minor: 87,
    legacyReadable: false,
    description: '同比先保留两位再乘100并追加P的带符号格式',
    usedAt: (document): string[] => namedFormatPaths(document, /^yoy-p-signed$/),
  },
  'filter-source-candidates': {
    minor: 90,
    legacyReadable: false,
    description: '筛选候选读取页面数据源完整输出，支持树节点独立单多选',
    usedAt: (document): string[] => filterPaths(document, (f): boolean => has(f, 'candidates')),
  },
  'independent-exclusion-candidates': {
    minor: INDEPENDENT_EXCLUSION_CANDIDATES_MINOR,
    description: '可选动态排除条件保留选值，候选加载不阻断指标查询',
    usedAt: (): never[] => [],
  },
  'dimension-filter-url-opt-out': {
    minor: 131,
    legacyReadable: false,
    description: '维度筛选器可关闭本页 URL 输入和同步',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (filter): boolean => filter.type === 'dimension' && filter.urlParams === false,
      ).map((path): string => `${path}/urlParams`),
  },
  'conditional-dimension-default': {
    minor: 130,
    legacyReadable: false,
    description: '可选动态排除筛选按单选维度应用和重置默认值',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => has(filter, 'defaultWhen')).map(
        (path): string => `${path}/defaultWhen`,
      ),
  },
  'unrestricted-filter-clear': {
    minor: UNRESTRICTED_FILTER_CLEAR_MINOR,
    description: '可选平面维度与金额范围原本不限时，联动清空免确认',
    // The version selects the behavior. The existing declarations are valid at their original floors.
    usedAt: (): never[] => [],
  },
  'filter-source-candidate-levels': {
    minor: 122,
    legacyReadable: false,
    description: '内联树候选按声明层级绑定不同查询字段',
    usedAt: (document): string[] => filterPaths(document, (f): boolean => has(record(f.candidates), 'levelField')),
  },
  'boolean-filter-overrides': {
    minor: 84,
    legacyReadable: false,
    description: '布尔勾选覆盖指定维度筛选，保留原选择供取消后恢复',
    usedAt: (document): string[] =>
      filterPaths(document, (f): boolean => f.type === 'boolean' && has(f, 'overridesFilters')),
  },
  'percentage-point-format': {
    minor: 77,
    legacyReadable: false,
    description: '带符号的一位小数百分点格式',
    usedAt: (document): string[] => namedFormatPaths(document, /^points-1-signed$/),
  },
  'boolean-filter-enabled': {
    minor: 75,
    legacyReadable: false,
    description: '布尔筛选器复用统一条件控制编辑资格',
    usedAt: (document): string[] =>
      filterPaths(document, (f): boolean => f.type === 'boolean' && has(f, 'enabledWhen')),
  },
  'boolean-candidate-context': {
    minor: 75,
    legacyReadable: false,
    description: '布尔筛选值参与维度候选约束',
    usedAt: booleanCandidatePaths,
  },
  'currency-range-presets': {
    minor: 46,
    legacyReadable: false,
    description: '复用金额单位case的封闭币种预设',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          f.type === 'numberRange' &&
          Object.values(record(record(f.units)?.cases) ?? {}).some((unit): boolean =>
            has(record(unit), 'presets'),
          ),
      ),
  },
  'independent-filter-candidates': {
    minor: 46,
    legacyReadable: false,
    description: '显式无依赖候选复用FilterCandidatesGateway',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          f.type === 'dimension' &&
          Array.isArray(record(f.candidateContext)?.filterIds) &&
          (record(f.candidateContext)?.filterIds as unknown[]).length === 0,
      ),
  },
  'required-multiple-selection': {
    minor: 46,
    legacyReadable: false,
    description: '必选多选保留非空离散集合',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          f.type === 'dimension' &&
          record(f.selection)?.mode === 'multiple' &&
          record(f.selection)?.required === true,
      ),
  },
  'dimension-search-tree-policy': {
    minor: 43,
    description: '维度下拉可选搜索与普通树父子策略',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          f.type === 'dimension' &&
          (has(f, 'searchable') ||
            ['descendants', 'independent', 'leaf'].includes(String(f.treeSelection))),
      ),
  },
  'period-filter-modes': {
    minor: 41,
    description: '自然期间筛选可选模式与单年份选择',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (filter): boolean => filter.type === 'timeRange' && has(filter, 'periodModes'),
      ).map((path): string => `${path}/periodModes`),
  },
  'time-availability': {
    minor: 39,
    description: '可信期间事实与显式日期边界',
    usedAt: (document): string[] => [
      ...filterPaths(document, (f): boolean =>
        ['availability', 'max', 'blockedRanges'].some((key): boolean => has(f, key)),
      ),
      ...headerDeclarations(document)
        .filter((header): boolean =>
          (arrayValue(record(header.props.identity)?.facts) ?? []).some((value): boolean =>
            has(record(record(value)?.value), 'fact'),
          ),
        )
        .map((header): string => `${header.path}/identity/facts`),
    ],
  },
  'time-presets': {
    minor: 39,
    description: '时间快捷范围与候选月份窗口',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          (f.type === 'timeRange' && has(f, 'presets')) ||
          (f.type === 'dimension' && has(f, 'candidateWindow')),
      ),
  },
  'business-filter-selection': {
    minor: 37,
    description: '页级单多选、封闭枚举及显式结构树',
    usedAt: (document): string[] =>
      filterPaths(document, (f): boolean =>
        ['selection', 'options', 'treeSelection'].some((key): boolean => has(f, key)),
      ),
  },
  'business-filter-context': {
    minor: 37,
    description: '页级候选依赖与明确清理',
    usedAt: (document): string[] =>
      filterPaths(document, (f): boolean =>
        ['candidateContext', 'clearOnChangeOf'].some((key): boolean => has(f, key)),
      ),
  },
  'money-usd': {
    minor: 38,
    description: '显式美元金额及格式',
    usedAt: (document): string[] => [
      ...dataSourcePaths(
        document,
        (d): boolean => findPaths(d.fields, (v): boolean => v.type === 'money' && v.currency === 'USD').length > 0,
      ),
      ...namedFormatPaths(document, /^usd-adaptive$/),
      ...filterPaths(
        document,
        (f): boolean =>
          f.type === 'numberRange' && findPaths(f.units, (v): boolean => v.currency === 'USD').length > 0,
      ),
    ],
  },
  'amount-range': {
    minor: 38,
    description: '金额范围约束单位预设和metric选择',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean =>
          f.type === 'numberRange' &&
          (has(f, 'units') || has(f, 'constraints') || has(f, 'presets')),
      ),
  },
  'field-selection': {
    minor: 38,
    description: '静态货币字段选择',
    usedAt: (document): string[] => {
      const opaque = chartOptionScopes(document);
      return componentPaths(
        document,
        (c): boolean => findPaths(c.props, (v): boolean => has(v, 'byFilter'), opaque).length > 0,
      );
    },
  },
  'filter-hint': {
    minor: 37,
    description: '筛选说明文本',
    usedAt: (document): string[] => filterPaths(document, (f): boolean => has(f, 'hint')),
  },
  'finalization-default': {
    minor: 104,
    legacyReadable: false,
    description: '按定稿名称查询日级日期并初始化时间筛选，失败回退当前日期',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => has(record(filter.default), 'finalizationName')).map(
        (path): string => `${path}/default/finalizationName`,
      ),
  },
  'period-filter': {
    minor: 27,
    description: 'Dashboard 年季月与近一年期间筛选',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (filter): boolean =>
          filter.type === 'timeRange' &&
          (has(filter, 'display') ||
            has(filter, 'initialMode') ||
            !!(record(filter.default) && has(record(filter.default), 'mode'))),
      ),
  },
  'time-point-disable-future': {
    minor: 25,
    description: '时间点筛选禁止选择未来月份或日期',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (filter): boolean => filter.type === 'timePoint' && has(filter, 'disableFuture'),
      ),
  },
  'time-point-min': {
    minor: 24,
    description: '时间点筛选的包含式最早日期或月份下限',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => filter.type === 'timePoint' && has(filter, 'min')),
  },
  'text-value-composition': {
    minor: 23,
    description: '字面量、参数与已应用筛选值的显式文本片段组合',
    usedAt: (document): string[] => collectTextValueCompositions(document).map((usage): string => usage.path),
  },
  'signed-number-format-family': {
    minor: 18,
    description: '补齐两位小数及千分位的带符号普通数值格式',
    usedAt: (document): string[] => namedFormatPaths(document, /^number-(?:2|grouped)-signed$/),
  },
  'signed-number-formats': {
    minor: 17,
    description: '带符号普通数值格式，按展示精度统一零值方向',
    usedAt: (document): string[] => namedFormatPaths(document, /^number(?:-1)?-signed$/),
  },
  'filter-text-values': {
    minor: 15,
    description: '显式筛选文本引用及统一 period 日期格式',
    usedAt: (document): string[] => [
      ...new Set([
        ...collectFilterTextValueReferences(document).map((usage): string => usage.path),
        ...collectTextValueReferences(document)
          .filter((usage): boolean => usage.reference.format === 'period')
          .map((usage): string => `${usage.path}/format`),
        ...periodFormatPaths(document),
      ]),
    ],
  },
  'report-header-date-filters': {
    minor: 13,
    description: '报告页头日期筛选、月份范围、时间范围参数初值及时间点窗口',
    usedAt: (document): string[] => [
      ...componentPaths(document, (c): boolean => c.type === 'reportHeader' && has(props(c), 'filterIds')),
      ...filterPaths(
        document,
        (f): boolean =>
          f.precision === 'month' ||
          (f.type === 'timeRange' && has(f, 'initialParam')) ||
          has(f, 'required'),
      ),
      ...dataSourcePaths(document, (d): boolean =>
        Object.values(record(record(record(d.source)?.query)?.filterBindings) ?? {}).some(
          (b): boolean => record(b)?.target === 'time' && has(record(b), 'window'),
        ),
      ),
    ],
  },
  'initial-param-beyond-flat-dimensions': {
    minor: 11,
    description: '时间点筛选器与层级维度筛选器的参数初值',
    usedAt: (document): string[] =>
      filterPaths(
        document,
        (f): boolean => has(f, 'initialParam') && (f.type === 'timePoint' || Array.isArray(f.hierarchy)),
      ).map((path): string => `${path}/initialParam`),
  },
  'grouped-params': {
    minor: 6,
    description: '分组参数、多个独立时间区间与查询原位引用',
    usedAt: (document): string[] => (record(record(document)?.params) ? ['/params'] : []),
  },
  'million-formats': {
    minor: 5,
    description: '按百万呈现数值，支持0/1/2位小数',
    usedAt: millionFormatPaths,
  },
  'inline-page-params': {
    minor: 5,
    description: '页面参数 value、timeRange 与 DQE 取值位置的受控原位引用',
    usedAt: (document): string[] => {
      const raw = record(document);
      const params = Array.isArray(raw?.params) ? raw.params : [];
      const paths = params.flatMap((p: unknown, i): string[] =>
        record(p)?.type === 'timeRange' || has(record(p), 'value') ? [`/params/${i}`] : [],
      );
      return [
        ...paths,
        ...dataSourcePaths(document, (d): boolean =>
          containsInlineParam(record(record(d.source)?.query)?.body),
        ).map((p): string => `${p}/source/query/body`),
      ];
    },
  },
  'time-params': {
    minor: 3,
    description: '确定性日期/月参数与查询时间窗口绑定',
    usedAt: (document): string[] => {
      const raw = record(document);
      const params = Array.isArray(raw?.params) ? raw.params : [];
      return [
        ...params.flatMap((p: unknown, i): string[] => (record(p)?.type === 'time' ? [`/params/${i}`] : [])),
        ...dataSourcePaths(document, (d): boolean =>
          Object.values(record(record(record(d.source)?.query)?.paramBindings) ?? {}).some(
            (b): boolean => record(b)?.target === 'time',
          ),
        ).map((p): string => `${p}/source/query/paramBindings`),
      ];
    },
  },
  'dimension-params': {
    minor: 2,
    description: '维度参数、查询目标与筛选初值绑定',
    usedAt: (document): string[] => {
      const raw = record(document);
      const params = Array.isArray(raw?.params) ? raw.params : [];
      return [
        ...params.flatMap((p: unknown, i): string[] => (record(p)?.type === 'dimension' ? [`/params/${i}`] : [])),
        ...filterPaths(document, (f): boolean => has(f, 'initialParam')).map((p): string => `${p}/initialParam`),
        ...dataSourcePaths(document, (d): boolean =>
          has(record(record(d.source)?.query), 'paramBindings'),
        ).map((p): string => `${p}/source/query/paramBindings`),
      ];
    },
  },
  'page-params': {
    minor: 0,
    description: '顶层 params:页面参数声明(ADR-0047)',
    usedAt: (document): string[] => (nonEmptyArray(record(document)?.params) ? ['/params'] : []),
  },
  'text-value-reference': {
    minor: 0,
    description: '文本取值引用页面参数而不是写字面量(ADR-0047)',
    usedAt: (document): string[] => collectTextValueReferences(document).map((usage): string => usage.path),
  },
  'filter-boolean': {
    minor: 0,
    description: 'boolean 筛选器(ADR-0050)',
    usedAt: (document): string[] => filterPaths(document, (filter): boolean => filter.type === 'boolean'),
  },
  'filter-time-point': {
    minor: 0,
    description: 'timePoint 筛选器(ADR-0050)',
    usedAt: (document): string[] => filterPaths(document, (filter): boolean => filter.type === 'timePoint'),
  },
  'filter-number-range': {
    minor: 0,
    description: 'numberRange 筛选器(ADR-0050)',
    usedAt: (document): string[] => filterPaths(document, (filter): boolean => filter.type === 'numberRange'),
  },
  'filter-search': {
    minor: 0,
    description: 'search 筛选器(ADR-0050)',
    usedAt: (document): string[] => filterPaths(document, (filter): boolean => filter.type === 'search'),
  },
  'filter-hierarchy': {
    minor: 0,
    description: '层级维度筛选器(ADR-0050)',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => nonEmptyArray(filter.hierarchy)).map(
        (path): string => `${path}/hierarchy`,
      ),
  },
  'filter-depends-on': {
    minor: 0,
    description: '筛选器级联 dependsOn(ADR-0050)',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => typeof filter.dependsOn === 'string').map(
        (path): string => `${path}/dependsOn`,
      ),
  },
  'filter-relative-time': {
    minor: 0,
    description: '结构化相对时间表达(ADR-0035 / ADR-0050)',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => isRelativeDefault(filter.default)).map(
        (path): string => `${path}/default`,
      ),
  },
  'filter-empty-label': {
    minor: 0,
    description: '维度筛选器的空选展示文案',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => typeof filter.emptyLabel === 'string').map(
        (path): string => `${path}/emptyLabel`,
      ),
  },
  'filter-hierarchy-picker': {
    minor: 0,
    description: '层级维度筛选器的显式级别切换器形态',
    usedAt: (document): string[] =>
      filterPaths(document, (filter): boolean => typeof filter.hierarchyPicker === 'string').map(
        (path): string => `${path}/hierarchyPicker`,
      ),
  },
} satisfies Record<string, PageCapabilityDefinition>;
