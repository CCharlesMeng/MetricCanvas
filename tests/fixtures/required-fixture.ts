/** Check setup at the read site so a missing fixture cannot be mistaken for a product failure. */
export function requiredFixture<T>(value: T, field: string): NonNullable<T> {
  if (value === null || value === undefined) {
    throw new Error(`Missing test fixture: ${field}`);
  }
  return value;
}
