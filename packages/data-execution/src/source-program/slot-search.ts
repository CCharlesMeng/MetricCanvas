import { linkAbortSignals } from '../abort-signals';
import {
  canonicalizeJson,
  dqeDefaultSort,
  flattenPageComponents,
  hasQueryFieldMapping,
  type DataSnapshot,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { evaluateTableView } from '../table/table-view';
import { rawSnapshot } from '../snapshots';
import { assertCompleteRowLimit } from './range-policy';
import {
  collectSearchRows,
  searchPlan,
  type SlotSearchRead,
  type SearchRows,
} from './slot-search-read';
import {
  searchFailure,
  searchKey,
  SLOT_SEARCH_MAX_ROWS,
  SLOT_SEARCH_TIMEOUT_MS,
} from './slot-search-batches';
export type { SlotSearchRead } from './slot-search-read';

export function mainTableSearch(search: TableQueryView['search']): TableQueryView['search'] {
  return search?.data && search.data !== 'main' ? undefined : search;
}

function defaultSort(input: SlotSearchRead): TableQueryView['sort'] {
  const rules = dqeDefaultSort(input.query.body.dsl_list[0]);
  return rules.map((rule): TableQueryView['sort'][number] => {
    const field = Object.entries(input.query.fieldMappings).find(
      ([, definition]): boolean =>
        hasQueryFieldMapping(definition) && definition.queryField === rule.queryField,
    )?.[0];
    if (!field) {
      return searchFailure('跨槽搜索默认排序缺少字段映射');
    }
    return { field, direction: rule.direction };
  });
}

export interface TableSlotSearchReader {
  clear: () => void;
  owns: (
    input: Pick<SlotSearchRead, 'page'>,
    id: string,
    views?: ReadonlyMap<string, TableQueryView>,
  ) => boolean;
  read: (input: SlotSearchRead) => Promise<SearchRows | undefined>;
}

/** Only a complete successful materialization is cached. No pending or failed read can seed another view. */
export function createTableSlotSearchReader(): TableSlotSearchReader {
  const cache = new Map<string, { key: string; value: SearchRows }>();
  const scopes = new Map<string, { value: string; users: number }>();
  let generation = 0;
  let serial = 0;
  return {
    clear(): void {
      generation++;
      cache.clear();
    },
    owns(input, id, views): boolean {
      return flattenPageComponents(input.page).some(
        (node): boolean =>
          node.type === 'table' &&
          Object.values(node.data).includes(id) &&
          !!views?.get(node.data.main)?.search?.data &&
          !!views.get(node.data.main)?.search?.query.trim(),
      );
    },
    async read(input): Promise<SearchRows | undefined> {
      const plan = searchPlan(input);
      if (!plan) {
        return undefined;
      }
      const key = canonicalizeJson([
        input.query,
        plan.lookup,
        input.displayInputs ?? null,
        input.filterRevision ?? null,
      ]);
      input.signal?.throwIfAborted();
      const hit = cache.get(input.sourceId);
      if (hit?.key === key) {
        return hit.value;
      }
      const revision = generation;
      const timeout = AbortSignal.timeout(SLOT_SEARCH_TIMEOUT_MS);
      const operationKey = `${generation}:${key}`;
      const operation = scopes.get(operationKey) ?? {
        value: `${input.scope}:slot-search:${++serial}`,
        users: 0,
      };
      scopes.set(operationKey, operation);
      operation.users++;
      const scope = operation.value;
      const { signal, dispose } = linkAbortSignals([timeout, input.signal]);
      try {
        const budget = {
          rows: 0,
          bytes: 0,
          signal,
          maxRows: input.completeReadMaxRows ?? SLOT_SEARCH_MAX_ROWS,
          ...(input.ordinaryQueryBatchSize !== undefined
            ? { batchSize: input.ordinaryQueryBatchSize }
            : {}),
        };
        const value = await collectSearchRows({ ...input, signal, scope }, plan, budget);
        signal.throwIfAborted();
        if (generation === revision && budget.rows <= SLOT_SEARCH_MAX_ROWS) {
          cache.set(input.sourceId, { key, value });
        }
        return value;
      } catch (cause) {
        input.signal?.throwIfAborted();
        if (timeout.aborted) {
          return searchFailure('跨槽搜索超过 180 秒，请缩小范围或重试', 'DQE_TIMEOUT');
        }
        throw cause;
      } finally {
        dispose();
        operation.users--;
        if (operation.users === 0) {
          scopes.delete(operationKey);
          input.runner.forgetScope(scope);
        }
      }
    },
  };
}

export function selectSearchRows(
  input: SlotSearchRead,
  data: SearchRows,
  complete: boolean,
): { snapshots: Map<string, DataSnapshot>; pageIndex: number } {
  const sort = input.view.sort.length > 0 ? input.view.sort : defaultSort(input);
  const result = evaluateTableView(data.rows, { ...input.view, sort, search: undefined }, complete);
  if (complete) {
    assertCompleteRowLimit(result.totalCount, input.completeReadMaxRows);
  }
  const keys = new Set(result.rows.map((row): string | number => searchKey(row[data.plan.binding.key])));
  const snapshots = new Map<string, DataSnapshot>([
    [input.sourceId, rawSnapshot(result.rows, result.totalCount)],
  ]);
  for (const [id, rows] of data.slots) {
    const selected = rows.filter((row): boolean => keys.has(searchKey(row[data.plan.binding.key])));
    snapshots.set(id, rawSnapshot(selected, selected.length));
  }
  return { snapshots, pageIndex: result.pageIndex };
}
