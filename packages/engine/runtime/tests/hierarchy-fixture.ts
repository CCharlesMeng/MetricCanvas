import { createDqeGateway } from '@metriccanvas/data-execution/dqe';
import { parsePage, type Page } from '@metriccanvas/page';
import {
  flattenPageComponents,
  type JsonObject,
  type JsonValue,
  type TableComponent,
} from '@metriccanvas/page/internal';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../../../../tools/dqe-sim/src/server';
import { type FilterValue, type FilterValues, initialFilterValues } from '../src/filter-state';
import type {
  FilterCandidate,
  FilterCandidatesRequest,
  FilterCandidatesResult,
  RuntimeDataGateway,
} from '../src';

import hierarchyDocument from '../../../page/fixtures/contract-valid/table-hierarchy-selection.json';

export function hierarchyFixture(): {
  document: typeof hierarchyDocument;
  page: Page;
  table: TableComponent;
  filters: Map<string, FilterValue>;
} {
  const document = structuredClone(hierarchyDocument);
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const page = parsed.page;
  const table = flattenPageComponents(page).find(
    (component): component is TableComponent => component.type === 'table',
  );
  if (!table) {
    throw Error('fixture table');
  }
  return { document, page, table, filters: initialFilterValues(page.filters ?? []) };
}
export function choose(
  filters: FilterValues,
  value?: string,
  level = 'office',
): Map<string, FilterValue> {
  const next = new Map(filters);
  if (!value) {
    next.delete('region');
  } else {
    next.set('region', {
      type: 'dimension',
      dimension: level === 'office' ? 'h_office' : 'h_region',
      level,
      values: [value],
    });
  }
  return next;
}
export async function hierarchySim(): Promise<{
  gateway: RuntimeDataGateway;
  close: () => Promise<void>;
}> {
  const server = createDqeSimServer({ logger: false });
  await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw Error('server');
  }
  const base = createDqeGateway({
    endpoint: `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`,
    encodeSearch(item, search): JsonObject {
      const filter = item.filter as { dims: JsonValue[] };
      return {
        ...item,
        filter: {
          ...filter,
          dims: [
            ...filter.dims,
            {
              dim_name: search.queryFields[0],
              operator: 'contains',
              dim_value_list: [search.query],
            },
          ],
        },
      };
    },
  });
  const gateway: RuntimeDataGateway = {
    ...base,
    async fetchFilterCandidates(
      request: FilterCandidatesRequest,
      options: { signal: AbortSignal },
    ): Promise<FilterCandidatesResult> {
      const result = await base.fetchDimensionValues(request.dimension, {
        signal: options.signal,
        constraints: request.constraints.dimensions,
      });
      return result.kind === 'values'
        ? {
            kind: 'values' as const,
            candidates: result.candidates.map(
              (c): FilterCandidate => ({ ...c, level: request.level }),
            ),
          }
        : result;
    },
  };
  return {
    gateway,
    async close(): Promise<void> {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject): typeof server =>
        server.close((e): void => (e ? reject(e) : resolve())),
      );
    },
  };
}
