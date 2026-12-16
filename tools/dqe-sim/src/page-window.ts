import { isRecord } from '../fixtures/input-shape.mjs';

interface PageWindow {
  offset: number;
  limit: number;
}

export function isWindowInteger(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum;
}

function integer(value: unknown, minimum: number): number | undefined {
  const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return isWindowInteger(parsed, minimum) ? parsed : undefined;
}

/** Only for fixtures that accept numeric strings and default to the full result. */
export function fixtureWindow(order: unknown, defaultLimit: number): PageWindow | undefined {
  if (!isRecord(order)) {
    return undefined;
  }
  const offset = integer(order.offset ?? 0, 0);
  if (offset === undefined) {
    return undefined;
  }
  if (order.limit == null) {
    return { offset, limit: defaultLimit };
  }
  const limit = integer(order.limit, 1);
  return limit === undefined ? undefined : { offset, limit };
}
