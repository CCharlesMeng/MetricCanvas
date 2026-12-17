export type DebugWarningSink = (message: string, ...details: unknown[]) => void;

export interface DebugWarningRecord {
  readonly message: string;
  readonly details: readonly unknown[];
}

type RuntimeImportMeta = ImportMeta & {
  env?: { DEV?: boolean; VITE_METRICCANVAS_DEBUG_WARNINGS?: string };
};

// Direct Node and non-Vite consumers have no import.meta.env.
function detectDefaultWarningsEnabled(): boolean {
  const env = (import.meta as RuntimeImportMeta).env;
  return env?.DEV === true || env?.VITE_METRICCANVAS_DEBUG_WARNINGS === 'true';
}

export const runtimeWarningsEnabled = detectDefaultWarningsEnabled();

const MAX_BUFFERED_WARNINGS = 200;
const bufferedWarnings: DebugWarningRecord[] = [];
let customSink: DebugWarningSink | null = null;
let hasCustomSink = false;

function recordDefaultWarning(message: string, details: readonly unknown[]): void {
  bufferedWarnings.push({ message, details });
  if (bufferedWarnings.length > MAX_BUFFERED_WARNINGS) {
    bufferedWarnings.shift();
  }
  if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    globalThis.dispatchEvent(
      new CustomEvent('metriccanvas:debug-warning', { detail: { message, details } }),
    );
  }
}

export function readBufferedDebugWarnings(): readonly DebugWarningRecord[] {
  return [...bufferedWarnings];
}

export function clearBufferedDebugWarnings(): void {
  bufferedWarnings.length = 0;
}

export function setDebugWarningSink(sink: DebugWarningSink | null): void {
  customSink = sink;
  hasCustomSink = true;
}

export function resetDebugWarningSink(): void {
  customSink = null;
  hasCustomSink = false;
}

export function debugWarn(message: string, ...details: unknown[]): void {
  if (hasCustomSink) {
    customSink?.(message, ...details);
    return;
  }
  if (runtimeWarningsEnabled) {
    recordDefaultWarning(message, details);
  }
}
