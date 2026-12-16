import { setOwnEntry } from '@metriccanvas/page/internal';
import type { DataSnapshot, FieldValue } from '@metriccanvas/page/internal';

export type DisplayDictionary =
  | Readonly<Record<string, string>>
  | ((value: string | number) => string | undefined);

export type DisplayDictionaries = Readonly<Record<string, DisplayDictionary>>;

function normalizeDisplayText(mapped: unknown): string | undefined {
  return typeof mapped === 'string' ? mapped.trim() || undefined : undefined;
}

/** Look up a non-blank display label from a host-registered dictionary (static map or pure function). */
export function lookupDisplayDictionary(
  dictionaries: DisplayDictionaries | undefined,
  id: string,
  value: FieldValue | undefined,
): string | undefined {
  if (!dictionaries || !Object.hasOwn(dictionaries, id)) {
    return undefined;
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const entry = dictionaries[id];
  if (!entry) {
    return undefined;
  }
  if (typeof entry === 'function') {
    try {
      return normalizeDisplayText(entry(value));
    } catch {
      return undefined;
    }
  }
  const key = String(value);
  return Object.hasOwn(entry, key) ? normalizeDisplayText(entry[key]) : undefined;
}

/** Freeze static maps while retaining pure function entries for deferred export queries. */
export function cloneDisplayDictionaries(
  dictionaries: DisplayDictionaries | undefined,
): DisplayDictionaries | undefined {
  if (!dictionaries) {
    return undefined;
  }
  const result: Record<string, DisplayDictionary> = {};
  for (const [id, entry] of Object.entries(dictionaries)) {
    setOwnEntry(result, id, typeof entry === 'function' ? entry : { ...entry });
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function collectSnapshotValues(
  snapshots: ReadonlyMap<string, DataSnapshot>,
): Array<string | number> {
  const seen = new Set<string | number>();
  for (const snapshot of snapshots.values()) {
    if (snapshot.status !== 'ready') {
      continue;
    }
    for (const row of snapshot.rows) {
      for (const value of Object.values(row)) {
        if (typeof value === 'string' || typeof value === 'number') {
          seen.add(value);
        }
      }
    }
  }
  return [...seen];
}

/** Freeze all dictionary entries (evaluating functions against current snapshot values) into pure static data. */
export function freezeDisplayDictionaries(
  dictionaries: DisplayDictionaries | undefined,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): Readonly<Record<string, Readonly<Record<string, string>>>> | undefined {
  if (!dictionaries) {
    return undefined;
  }
  const entries = Object.entries(dictionaries);
  if (!entries.length) {
    return undefined;
  }
  const hasFunctions = entries.some(([, entry]): boolean => typeof entry === 'function');
  const values = hasFunctions ? collectSnapshotValues(snapshots) : [];
  const frozen: Record<string, Readonly<Record<string, string>>> = {};
  for (const [id, entry] of entries) {
    if (typeof entry !== 'function') {
      setOwnEntry(frozen, id, { ...entry });
      continue;
    }
    const evaluated: Record<string, string> = {};
    for (const value of values) {
      const mapped = lookupDisplayDictionary(dictionaries, id, value);
      if (mapped !== undefined) {
        setOwnEntry(evaluated, String(value), mapped);
      }
    }
    setOwnEntry(frozen, id, evaluated);
  }
  return frozen;
}
