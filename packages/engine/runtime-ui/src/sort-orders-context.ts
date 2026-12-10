import type { SortOrders } from '@metriccanvas/data-execution/runtime';

export const SORT_ORDERS_CONTEXT = Symbol('metriccanvas.sortOrders');
export type SortOrdersReader = () => SortOrders | undefined;
