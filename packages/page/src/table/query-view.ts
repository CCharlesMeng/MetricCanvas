import { z } from 'zod';
import { fieldNameZ, idZ } from '../schema/primitives';
export const tableSortZ = z
  .object({ field: fieldNameZ, direction: z.enum(['asc', 'desc']) })
  .strict();
export const tableOrderedSortZ = z
  .object({
    field: fieldNameZ,
    order: idZ,
    direction: z.enum(['asc', 'desc']).optional(),
  })
  .strict();
export const tableDefaultSortRuleZ = z.union([tableSortZ, tableOrderedSortZ]);
export const tablePredicateZ = z.union([
  z
    .object({
      field: fieldNameZ,
      op: z.literal('in'),
      values: z.array(z.union([z.string(), z.number()])).min(1),
    })
    .strict(),
  z.object({ field: fieldNameZ, op: z.enum(['gte', 'lte']), value: z.number() }).strict(),
  z
    .object({
      field: fieldNameZ,
      op: z.literal('dateRange'),
      from: z.string().optional(),
      to: z.string().optional(),
    })
    .strict(),
  z.object({ field: fieldNameZ, op: z.literal('isNull') }).strict(),
]);
export const tableQueryViewZ = z
  .object({
    pageIndex: z.int().min(0),
    pageSize: z.int().min(1),
    sort: z.array(tableSortZ),
    predicates: z.array(tablePredicateZ),
    search: z
      .object({
        fields: z.array(fieldNameZ).min(1),
        query: z.string(),
        match: z.literal('equals').optional(),
      })
      .strict()
      .refine(
        (search): boolean => search.match !== 'equals' || search.fields.length === 1,
        '等值搜索只允许一个字段',
      )
      .optional(),
  })
  .strict();
export type TableSortRule = z.infer<typeof tableSortZ>;
export type TableOrderedSortRule = z.infer<typeof tableOrderedSortZ>;
export type TableDefaultSortRule = z.infer<typeof tableDefaultSortRuleZ>;
export function hasOrderedDefaultSort(rules: readonly TableDefaultSortRule[] | undefined): boolean {
  return Boolean(rules?.some((rule): boolean => 'order' in rule));
}
export type TablePredicate = z.infer<typeof tablePredicateZ>;
/** Slot routing is session state, never an additional page/initial-view declaration. */
export const tableSessionQueryViewZ = tableQueryViewZ.extend({
  search: tableQueryViewZ.shape.search.unwrap().extend({ data: idZ.optional() }).optional(),
});
export type TableQueryView = z.infer<typeof tableSessionQueryViewZ>;
export type TableHeaderFilters = Readonly<
  Record<
    string,
    | {
        mode: 'isNull';
      }
    | {
        mode: 'select';
        values: readonly (string | number)[];
      }
    | {
        mode: 'dateRange';
        from: string;
        to: string;
      }
    | {
        mode: 'numberRange';
        from?: number;
        to?: number;
      }
  >
>;
export function tablePredicates(filters: TableHeaderFilters): TablePredicate[] {
  return Object.entries(filters).flatMap(([field, filter]): TablePredicate[] => {
    if (filter.mode === 'isNull') {
      return [{ field, op: 'isNull' }];
    }
    if (filter.mode === 'select') {
      return filter.values.length > 0 ? [{ field, op: 'in', values: [...filter.values] }] : [];
    }
    if (filter.mode === 'dateRange') {
      if (!filter.from && !filter.to) {
        return [];
      }
      return [
        {
          field,
          op: 'dateRange',
          ...(filter.from ? { from: filter.from } : {}),
          ...(filter.to ? { to: filter.to } : {}),
        },
      ];
    }
    return [
      ...(filter.from === undefined ? [] : [{ field, op: 'gte' as const, value: filter.from }]),
      ...(filter.to === undefined ? [] : [{ field, op: 'lte' as const, value: filter.to }]),
    ];
  });
}
export function tableHeaders(predicates: readonly TablePredicate[]): TableHeaderFilters {
  const headers = new Map<string, TableHeaderFilters[string]>();
  for (const p of predicates) {
    if (p.op === 'isNull') {
      headers.set(p.field, { mode: 'isNull' });
    } else if (p.op === 'in') {
      headers.set(p.field, { mode: 'select', values: [...p.values] });
    } else if (p.op === 'dateRange') {
      headers.set(p.field, { mode: 'dateRange', from: p.from ?? '', to: p.to ?? '' });
    } else {
      const old = headers.get(p.field);
      headers.set(p.field, {
        ...(old?.mode === 'numberRange' ? old : { mode: 'numberRange' as const }),
        [p.op === 'gte' ? 'from' : 'to']: p.value,
      });
    }
  }
  return Object.fromEntries(headers);
}
