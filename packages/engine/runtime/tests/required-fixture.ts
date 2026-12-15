/** Fail before a missing test input can exercise a different code path. */
export function requiredFixture<T>(value: T, name: string): NonNullable<T> {
  if (value === undefined || value === null) {
    throw new Error(`Missing test fixture: ${name}`);
  }
  return value;
}
