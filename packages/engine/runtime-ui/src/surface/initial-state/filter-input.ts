import type { TypedError } from '@metriccanvas/page';
import { filterURLKeys, usesIocRegion, type Page } from '@metriccanvas/page/internal';
import type { ExecutionBootstrap, FilterValue } from '../../../../runtime/src';
import { filterInputIssue } from '../../../../runtime/src/internal';

/** Strict URL errors are resolved before asynchronous default requests start. */
export function initialFilterInputIssue(
  page: Page,
  search: string,
  clock: Date,
): string | undefined {
  if (page.strictURLInputs !== true) {
    return undefined;
  }
  const privateIds = new Set(
    (page.detailViews ?? []).flatMap((view): string[] => view.filters ?? []),
  );
  const query = new URLSearchParams(search);
  const privateInput = (page.filters ?? []).some(
    (filter): boolean =>
      privateIds.has(filter.id) &&
      Object.values(filterURLKeys(filter, usesIocRegion(page))).some((key): boolean =>
        query.has(key),
      ),
  );
  return privateInput
    ? '详情私有筛选不能由页面URL写入'
    : filterInputIssue(search, page.filters ?? [], clock, usesIocRegion(page));
}

function singleOptionSelected(options: readonly string[], value?: FilterValue): boolean {
  return (
    value?.type === 'dimension' && value.values.length === 1 && options.includes(value.values[0])
  );
}

function isEmptyDimensionValue(value?: FilterValue): boolean {
  return value == null || (value.type === 'dimension' && value.values.length === 0);
}

function validLocalOptionValue(
  options: readonly string[],
  optional: boolean,
  value?: FilterValue,
): boolean {
  return (optional && isEmptyDimensionValue(value)) || singleOptionSelected(options, value);
}

export function localFilterInitializationIssue(
  optionsById: ReadonlyMap<string, readonly string[]>,
  values: Map<string, FilterValue>,
  bootstrap?: Pick<ExecutionBootstrap, 'filters'>,
  strict = false,
  optionalIds: ReadonlySet<string> = new Set(),
): TypedError | undefined {
  for (const [id, options] of optionsById) {
    const optional = optionalIds.has(id);
    const value = values.get(id);
    if (value != null && !validLocalOptionValue(options, optional, value)) {
      if (strict) {
        return {
          type: 'DATA_CONTEXT_ERROR',
          path: `/filters/${id}`,
          message: '目标筛选取值不在可用候选中',
        };
      }
      values.delete(id);
    }
    if (bootstrap != null && !validLocalOptionValue(options, optional, bootstrap.filters.get(id))) {
      return {
        type: 'DATA_CONTEXT_ERROR',
        path: '/filters',
        message: '执行快照中的筛选按钮组值不在候选项中',
      };
    }
  }
  return undefined;
}
