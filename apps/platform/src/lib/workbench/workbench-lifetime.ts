/** One owner for resources acquired during a single workbench mount. */
export interface WorkbenchLifetime {
  isDisposed: () => boolean;
  defer: (cleanup: () => void) => void;
}

export function installWorkbench(install: (lifetime: WorkbenchLifetime) => void): () => void {
  const cleanups: Array<() => void> = [];
  let disposed = false;
  const isDisposed = (): boolean => disposed;
  const defer = (cleanup: () => void): void => {
    cleanups.push(cleanup);
  };

  function close(errors: unknown[]): void {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    cleanups.length = 0;
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, '工作台会话释放失败');
    }
  }

  try {
    install({ isDisposed, defer });
  } catch (error) {
    close([error]);
  }
  return (): void => close([]);
}
