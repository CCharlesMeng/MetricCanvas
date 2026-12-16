/** Fail at a missing fixture prerequisite before a later operation hides its cause. */
export function requireFixtureValue<T>(value: T, name: string): NonNullable<T> {
  if (value === null || value === undefined) {
    throw Error(`缺少测试所需的${name}`);
  }
  return value;
}
