import { preservedQueryError } from '@metriccanvas/data-execution/runtime';
import { ExportViewError } from '../../../runtime/src';
export interface ExportTaskState {
  busy: boolean;
  error?: string;
}

interface ExportController {
  run: <T>(id: string, task: (controller: AbortController) => Promise<T>) => Promise<T>;
  cancel: (id: string) => void;
  reset: () => void;
}

function isCancelledExport(controller: AbortController, cause: unknown): boolean {
  const reason: unknown = controller.signal.aborted ? controller.signal.reason : undefined;
  if (reason instanceof ExportViewError) {
    return reason.code === 'EXPORT_CANCELLED';
  }
  if (cause instanceof ExportViewError && cause.code === 'EXPORT_CANCELLED') {
    return true;
  }
  if (controller.signal.aborted && reason === undefined) {
    return true;
  }
  return (
    preservedQueryError(reason).code === 'DQE_CANCELLED' ||
    preservedQueryError(cause).code === 'DQE_CANCELLED'
  );
}

function exportFailureMessage(controller: AbortController, cause: unknown): string {
  if (controller.signal.aborted && controller.signal.reason instanceof Error) {
    return controller.signal.reason.message;
  }
  return cause instanceof Error ? cause.message : '导出失败';
}

/** Task lifecycle only. Capture and data/DOM/file adapters stay at their existing seams. */
export function createExportController(
  changed: (state: Record<string, ExportTaskState>) => void,
): ExportController {
  const tasks = new Map<string, AbortController>();
  let states: Record<string, ExportTaskState> = {};
  let generation = 0;
  return {
    async run<T>(id: string, task: (controller: AbortController) => Promise<T>): Promise<T> {
      if (tasks.has(id)) {
        throw new ExportViewError('EXPORT_BUSY', '该导出任务正在执行');
      }
      const controller = new AbortController();
      const token = generation;
      tasks.set(id, controller);
      states = { ...states, [id]: { busy: true } };
      changed(states);
      try {
        const result = await task(controller);
        if (token === generation) {
          states = { ...states, [id]: { busy: false } };
          changed(states);
        }
        return result;
      } catch (cause) {
        if (token === generation) {
          states = {
            ...states,
            [id]: isCancelledExport(controller, cause)
              ? { busy: false }
              : { busy: false, error: exportFailureMessage(controller, cause) },
          };
          changed(states);
        }
        throw cause;
      } finally {
        if (tasks.get(id) === controller) {
          tasks.delete(id);
        }
      }
    },
    cancel(id: string): void {
      tasks.get(id)?.abort(new ExportViewError('EXPORT_CANCELLED', '导出已取消'));
    },
    reset(): void {
      generation++;
      for (const controller of tasks.values()) {
        controller.abort(new ExportViewError('EXPORT_CANCELLED', '页面实例已更新'));
      }
      tasks.clear();
      states = {};
      changed(states);
    },
  };
}
