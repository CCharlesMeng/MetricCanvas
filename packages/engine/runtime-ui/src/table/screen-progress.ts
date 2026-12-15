import {
  fieldBindingLeaves,
  fieldName,
  tableColumnLeaves,
  tablePinnedSlots,
  type Component,
  type TableComponent,
} from '@metriccanvas/page/internal';
import type { ScreenProgress } from '@metriccanvas/data-execution/runtime';
import type { NamedDataSlots, TableViewState } from '../../../widgets/src/internal';

/** Defer local row membership/order when any condition still depends on pending values. */
export function usableTableProgress(
  component: TableComponent,
  progress: ScreenProgress | undefined,
  view: TableViewState | undefined,
): ScreenProgress | undefined {
  if (!progress) {
    return undefined;
  }
  const pending = new Set(progress.pendingFields);
  if (pending.size && component.props.rowVisibleWhen) {
    return undefined;
  }
  if (view?.sort.some((rule): boolean => pending.has(rule.field))) {
    return undefined;
  }
  if (Object.keys(view?.headerFilters ?? {}).some((field): boolean => pending.has(field))) {
    return undefined;
  }
  if (view?.search?.fields.some((field): boolean => pending.has(field))) {
    return undefined;
  }
  if (pending.size && view?.searchQuery && !view.search) {
    return undefined;
  }
  return progress;
}

/** Ordinary multi-slot tables already have independent receipts; main owns their row order. */
export function progressiveSlotData(
  component: Component,
  data: NamedDataSlots,
  view: TableViewState | undefined,
): NamedDataSlots | undefined {
  if (component.type !== 'table' || !data.main) {
    return undefined;
  }
  if (data.main.progress) {
    return data;
  }
  if (data.main.sourceStatus !== 'ready' && data.main.sourceStatus !== 'empty') {
    return undefined;
  }
  const pinned = new Set(tablePinnedSlots(component.props));
  const waiting = Object.entries(data).filter(
    ([slot, value]): boolean =>
      slot !== 'main' &&
      !pinned.has(slot) &&
      (value?.sourceStatus === 'loading' || value?.sourceStatus === 'error'),
  );
  if (!waiting.length || component.props.rowVisibleWhen) {
    return undefined;
  }
  if (view?.searchQuery) {
    return undefined;
  }
  const waitingSlots = new Set(waiting.map(([slot]): string => slot));
  const operated = [
    ...(view?.sort.map((rule): string => rule.field) ?? []),
    ...Object.keys(view?.headerFilters ?? {}),
  ];
  if (operated.some((field): boolean => unresolvedSlotField(component, field, waitingSlots))) {
    return undefined;
  }
  return {
    ...data,
    main: {
      ...data.main,
      progress: { pendingFields: [] },
      sourceStatus: waiting.some(([, value]): boolean => value?.sourceStatus === 'loading')
        ? 'loading'
        : 'error',
    },
  };
}

function unresolvedSlotField(
  component: TableComponent,
  field: string,
  waiting: ReadonlySet<string>,
): boolean {
  const bindings = tableColumnLeaves(component.props.columns)
    .flatMap((column): ReturnType<typeof fieldBindingLeaves> => fieldBindingLeaves(column.field))
    .filter((binding): boolean => fieldName(binding) === field);
  return (
    !bindings.length ||
    bindings.some((binding): boolean => waiting.has(typeof binding === 'string' ? 'main' : binding.data))
  );
}
