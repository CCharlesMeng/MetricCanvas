interface Message {
  id: number;
  kind: string;
}
type Request<T> = T extends { id: number } ? Omit<T, 'id'> : never;

interface ReportWorker<T, R> {
  dispose: () => void;
  request: (message: Request<T>, transfer?: Transferable[]) => Promise<R>;
}

interface PendingRequest<R> {
  id: number;
  resolve: (reply: R) => void;
  reject: (cause: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

function spawnReportWorker(
  signal: AbortSignal,
  source: string,
  label: string,
): { worker: Worker; url: string } {
  if (
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  ) {
    throw Error(`当前浏览器不支持后台${label}导出，请使用支持 Worker 和 OffscreenCanvas 的浏览器`);
  }
  signal.throwIfAborted();
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    return { worker: new Worker(url), url };
  } catch (cause) {
    URL.revokeObjectURL(url);
    throw cause;
  }
}

/** One task owns one worker. Only an acknowledged bitmap may be followed by another. */
export function createReportWorker<T extends Message, R extends Message & { message?: string }>(
  signal: AbortSignal,
  source: string,
  label: string,
): ReportWorker<T, R> {
  const { worker, url } = spawnReportWorker(signal, source, label);
  let nextId = 0;
  let disposed = false;
  let pending: PendingRequest<R> | undefined;
  const reject = (cause: unknown): void => {
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(cause);
      pending = undefined;
    }
  };
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    signal.removeEventListener('abort', aborted);
    reject(signal.reason ?? Error(`后台${label}任务已释放`));
    worker.terminate();
    URL.revokeObjectURL(url);
  };
  const aborted = (): void => dispose();
  signal.addEventListener('abort', aborted, { once: true });
  worker.onerror = (event): void => {
    event.preventDefault();
    reject(
      Error(
        `后台${label} Worker 无法运行，请检查浏览器 worker-src 策略：${event.message || 'Worker 启动失败'}`,
      ),
    );
    dispose();
  };
  worker.onmessageerror = (): void => {
    reject(Error(`后台${label} 消息无法解码`));
    dispose();
  };
  worker.onmessage = ({ data }: MessageEvent<R>): void => {
    if (!pending || data.id !== pending.id) {
      return;
    }
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    if (data.kind === 'error') {
      current.reject(Error(data.message ?? `后台${label}编码失败`));
    } else {
      current.resolve(data);
    }
  };
  return {
    request(message: Request<T>, transfer: Transferable[] = []): Promise<R> {
      signal.throwIfAborted();
      if (disposed) {
        throw Error(`后台${label} Worker 已释放`);
      }
      if (pending) {
        throw Error(`后台${label} 正在处理上一块图片`);
      }
      const id = ++nextId;
      return new Promise((resolve, rejectRequest): void => {
        const timer = setTimeout((): void => {
          reject(Error(`后台${label} 编码超过 60 秒未响应`));
          dispose();
        }, 60_000);
        pending = { id, resolve, reject: rejectRequest, timer };
        try {
          worker.postMessage({ ...message, id }, transfer);
        } catch (cause) {
          reject(cause);
          dispose();
        }
      });
    },
    dispose,
  };
}
