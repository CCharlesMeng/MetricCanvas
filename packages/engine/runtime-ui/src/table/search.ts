import { searchTableRows } from '@metriccanvas/data-execution/runtime';
import {
  tableSearchValue,
  type DataSource,
  type Row,
  type TableComponent,
  type TableQueryView,
} from '@metriccanvas/page/internal';

export { searchTableRows } from '@metriccanvas/data-execution/runtime';

/** Complete sources can be searched locally without changing another consumer's snapshot. */
export function remoteTableSearch(source?: DataSource): boolean {
  return (
    source?.source.type === 'pagedJoin' ||
    source?.source.type === 'pagedUnion' ||
    (source?.source.type === 'query' && source.source.resultScope !== 'complete')
  );
}
export function applyTableSearch(
  rows: readonly Row[],
  component: TableComponent,
  query?: string,
  committed?: NonNullable<TableQueryView['search']>,
): Row[] {
  const search = committed ?? tableSearchValue(component.props.toolbar?.search, query ?? '');
  return searchTableRows(rows, search?.fields ?? [], search?.query, search?.match);
}
