/** A missing fixture must stop the test before a mutation or a request can use the wrong input. */
export function requiredFixture<T>(value: T, field: string): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error(`Missing fixture entry: ${field}`);
  }
  return value;
}

/** Empty fixture arrays infer never[]. Give the cloned test request its mutable dimensions. */
export interface DimensionQuery {
  filter: { dims: Array<{ dim_name: string; dim_value_list: string[] }> };
}
