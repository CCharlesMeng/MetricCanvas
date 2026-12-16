/** Yield one ordinary macrotask so timers, paint and user input are never starved. */
export function yieldMainTask(): Promise<void> {
  return new Promise<void>((resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, 0));
}

/** Time-budgeted main-thread work; yielding always schedules an ordinary task so timers/paint never starve. */
export function reportScheduler(
  signal: AbortSignal,
  budgetMs = 6,
): () => Promise<void> | undefined {
  let deadline = performance.now() + budgetMs;
  return (): Promise<void> | undefined => {
    signal.throwIfAborted();
    const now = performance.now();
    if (now < deadline) {
      return undefined;
    }
    return yieldMainTask().then((): void => {
      signal.throwIfAborted();
      deadline = performance.now() + budgetMs;
    });
  };
}
