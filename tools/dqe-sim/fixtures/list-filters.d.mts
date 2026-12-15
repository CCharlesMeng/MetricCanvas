/** Apply the shared simulator and embedded fixture host metric predicates. */
export function filterFixtureMetrics<Row extends Record<string, unknown>>(
  rows: Row[],
  metrics: unknown,
  known: ReadonlySet<string>,
): { rows: Row[] } | { error: string };

/** Apply the same dimension predicates before ordering the list in either host. */
export function filterListDimensions<Row extends Record<string, unknown>>(
  fixture: { filterableDims: string[]; output_dims: string[]; rows: Row[] },
  dims: unknown[],
): { rows: Row[] } | { error: string };
