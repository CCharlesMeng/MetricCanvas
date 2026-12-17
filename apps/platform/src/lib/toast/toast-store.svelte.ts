export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onclick: () => void;
}

export interface ToastOptions {
  type?: ToastType;
  duration?: number;
  action?: ToastAction;
}

export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  action?: ToastAction;
  revision: number;
}

const MAX_TOASTS = 3;
const DEFAULT_DURATIONS: Record<ToastType, number> = {
  info: 3000,
  success: 3000,
  warning: 4500,
  error: 4500,
};

interface TimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}

export interface PlatformToast {
  readonly items: readonly ToastItem[];
  show: (message: string, options?: ToastOptions) => number;
  info: (message: string, options?: Omit<ToastOptions, 'type'>) => number;
  success: (message: string, options?: Omit<ToastOptions, 'type'>) => number;
  warning: (message: string, options?: Omit<ToastOptions, 'type'>) => number;
  error: (message: string, options?: Omit<ToastOptions, 'type'>) => number;
  pause: (id: number) => void;
  resume: (id: number) => void;
  dismiss: (id: number) => void;
  clear: () => void;
}

function clearTimer(entry: TimerEntry | undefined): void {
  if (entry?.timer !== null && entry?.timer !== undefined) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

export function createPlatformToast(): PlatformToast {
  let items = $state<ToastItem[]>([]);
  let nextId = 1;
  const timers = new Map<number, TimerEntry>();

  function dismiss(id: number): void {
    clearTimer(timers.get(id));
    timers.delete(id);
    items = items.filter((item): boolean => item.id !== id);
  }

  function schedule(id: number, duration: number): void {
    clearTimer(timers.get(id));
    if (duration <= 0) {
      timers.delete(id);
      return;
    }
    const timer = setTimeout((): void => dismiss(id), duration);
    timers.set(id, { timer, remaining: duration, startedAt: Date.now() });
  }

  function trimOverflow(): void {
    while (items.length > MAX_TOASTS) {
      const oldest = items[0];
      if (!oldest) {
        break;
      }
      clearTimer(timers.get(oldest.id));
      timers.delete(oldest.id);
      items = items.slice(1);
    }
  }

  function show(message: string, options: ToastOptions = {}): number {
    const type: ToastType = options.type ?? 'info';
    const duration = options.duration ?? DEFAULT_DURATIONS[type];
    const existing = items.find((item): boolean => item.type === type && item.message === message);
    if (existing) {
      items = items.map((item): ToastItem =>
        item.id === existing.id
          ? { ...item, action: options.action ?? item.action, revision: item.revision + 1 }
          : item,
      );
      schedule(existing.id, duration);
      return existing.id;
    }
    const id = nextId++;
    items = [...items, { id, type, message, action: options.action, revision: 1 }];
    trimOverflow();
    schedule(id, duration);
    return id;
  }

  function pause(id: number): void {
    const entry = timers.get(id);
    if (!entry || entry.timer === null) {
      return;
    }
    clearTimer(entry);
    entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
  }

  function resume(id: number): void {
    const entry = timers.get(id);
    if (!entry || entry.timer !== null) {
      return;
    }
    if (entry.remaining <= 0) {
      dismiss(id);
      return;
    }
    schedule(id, entry.remaining);
  }

  function clear(): void {
    for (const entry of timers.values()) {
      clearTimer(entry);
    }
    timers.clear();
    items = [];
  }

  return {
    get items(): readonly ToastItem[] {
      return items;
    },
    show,
    info: (message, options): number => show(message, { ...options, type: 'info' }),
    success: (message, options): number => show(message, { ...options, type: 'success' }),
    warning: (message, options): number => show(message, { ...options, type: 'warning' }),
    error: (message, options): number => show(message, { ...options, type: 'error' }),
    pause,
    resume,
    dismiss,
    clear,
  };
}
