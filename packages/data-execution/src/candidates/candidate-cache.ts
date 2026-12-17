const MAX_RECEIPTS = 32;
export const MAX_CACHED_CANDIDATES = 32_768;

interface CandidateCache<T> {
  delete: (key: string) => void;
  keys: () => MapIterator<string>;
  get: (key: string) => T | undefined;
  set: (key: string, value: T) => void;
  clear: () => void;
}

/** @internal Historical candidate results, owned and disposed by one page session. */
export function createCandidateCache<T>(count: (result: T) => number): CandidateCache<T> {
  const entries = new Map<string, { value: T; count: number }>();
  let candidates = 0;

  function discard(key: string): void {
    const entry = entries.get(key);
    if (!entry) {
      return;
    }
    entries.delete(key);
    candidates -= entry.count;
  }

  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) {
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key: string, value: T): void {
      const size = count(value);
      discard(key);
      if (size > MAX_CACHED_CANDIDATES) {
        return;
      }
      entries.set(key, { value, count: size });
      candidates += size;
      while (entries.size > MAX_RECEIPTS || candidates > MAX_CACHED_CANDIDATES) {
        const oldest = entries.keys().next();
        if (oldest.done === true) {
          break;
        }
        discard(oldest.value);
      }
    },
    delete: discard,
    keys: (): MapIterator<string> => entries.keys(),
    clear(): void {
      entries.clear();
      candidates = 0;
    },
  };
}
