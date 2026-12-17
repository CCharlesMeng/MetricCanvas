/** Apply supplied metadata directly, or request a fresh provider read by pageId. */
export const APPLY_PAGE_EVENT = 'metriccanvas:apply-page';
function isValidPageIdString(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    return false;
  }
  return value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
}

function hasPreviewPayload(detail: unknown): detail is { previewJson: unknown } {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) {
    return false;
  }
  return Object.hasOwn(detail, 'previewJson');
}

export function pageIdOf(detail: unknown): string | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) {
    return null;
  }
  const value = detail as Record<string, unknown>;
  const id = value.pageId;
  return Object.keys(value).length === 1 && isValidPageIdString(id) ? id : null;
}

export function listenForApplyPage(options: {
  target: EventTarget;
  onapply: (pageId: string) => Promise<void>;
  onpreview: (previewJson: unknown) => void | Promise<void>;
  onerror: (message: string) => void;
  captureIdentity: () => string;
  shouldAccept?: (event: Event) => boolean;
}): () => void {
  const identity = options.captureIdentity();
  let disposed = false;
  const listener = (event: Event): void => {
    if (disposed || (options.shouldAccept && !options.shouldAccept(event))) {
      return;
    }
    if (identity !== options.captureIdentity()) {
      return;
    }
    const detail = (event as CustomEvent<unknown>).detail;
    const hasPreview = hasPreviewPayload(detail);
    const id = hasPreview ? null : pageIdOf(detail);
    if (!hasPreview && !id) {
      options.onerror('应用通知无效：需要 previewJson 或非空的 pageId。');
      return;
    }
    void Promise.resolve()
      .then((): ReturnType<typeof options.onpreview> => {
        if (disposed || identity !== options.captureIdentity()) {
          return undefined;
        }
        if (id !== null) {
          return options.onapply(id);
        }
        if (hasPreviewPayload(detail)) {
          return options.onpreview(detail.previewJson);
        }
        return undefined;
      })
      .catch((error: unknown): void => {
        if (!disposed && identity === options.captureIdentity()) {
          options.onerror(error instanceof Error ? error.message : String(error));
        }
      });
  };
  options.target.addEventListener(APPLY_PAGE_EVENT, listener);
  return (): void => {
    disposed = true;
    options.target.removeEventListener(APPLY_PAGE_EVENT, listener);
  };
}
