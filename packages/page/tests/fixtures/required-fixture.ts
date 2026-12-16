/** Fail at the missing fixture field before a mutation can exercise the wrong validation path. */
export function requiredFixture<T>(value: T, field: string): NonNullable<T> {
  if (value === undefined || value === null) {
    throw new Error(`Missing fixture entry: ${field}`);
  }
  return value;
}
