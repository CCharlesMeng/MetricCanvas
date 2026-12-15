/** Time-budgeted main-thread work; yielding must schedule a task, not another microtask. */
export function reportScheduler(signal: AbortSignal, budgetMs = 6): () => Promise<void> | undefined {
  const ordinaryBudgetMs = budgetMs * 4;
  let deadline = performance.now() + budgetMs;
  let ordinaryDeadline = performance.now() + ordinaryBudgetMs;
  let yields = 0;
  return () => {
    signal.throwIfAborted();
    const now = performance.now();
    if (now < deadline) return;
    const scheduler = (globalThis as typeof globalThis & {scheduler?: {yield(): Promise<void>}}).scheduler;
    // Boosted scheduler continuations can starve ordinary timer/network tasks in a long chain.
    // Join the ordinary task queue both periodically and whenever wall-clock budget is exhausted.
    const useBoosted = Boolean(scheduler) && ++yields % 4 !== 0 && now < ordinaryDeadline;
    const next = useBoosted ? scheduler!.yield() : new Promise<void>(resolve => setTimeout(resolve, 0));
    return next.then(() => {
      signal.throwIfAborted();
      const resumed = performance.now();
      deadline = resumed + budgetMs;
      if (!useBoosted) {
        yields = 0;
        ordinaryDeadline = resumed + ordinaryBudgetMs;
      }
    });
  };
}
