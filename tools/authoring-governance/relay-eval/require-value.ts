export function requireValue<T>(label: string, value?: T | null): T {
  if (value === null || value === undefined) {
    throw new Error(`Missing required value: ${label}`);
  }
  return value;
}
