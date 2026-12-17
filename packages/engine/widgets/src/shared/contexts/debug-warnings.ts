export type DebugWarningSink = (message: string, ...details: unknown[]) => void;

interface DebugWarningRecord {
  readonly message: string;
  readonly details: readonly unknown[];
}

const MAX_DIAGNOSTIC_BUFFER = 100;
const diagnosticBuffer: DebugWarningRecord[] = [];

type RuntimeImportMeta = ImportMeta & {
  env?: { DEV?: boolean; VITE_METRICCANVAS_DEBUG_WARNINGS?: string };
};

// Direct Node and non-Vite consumers have no import.meta.env.
function detectDefaultWarningsEnabled(): boolean {
  const env = (import.meta as RuntimeImportMeta).env;
  return env?.DEV === true || env?.VITE_METRICCANVAS_DEBUG_WARNINGS === 'true';
}

export const runtimeWarningsEnabled = detectDefaultWarningsEnabled();

let customSink: DebugWarningSink | null | undefined;

export function setDebugWarningSink(sink: DebugWarningSink | null): void {
  customSink = sink;
}

export function resetDebugWarningSink(): void {
  customSink = undefined;
}

export function debugWarn(message: string, ...details: unknown[]): void {
  if (customSink !== undefined) {
    customSink?.(message, ...details);
    return;
  }
  if (!runtimeWarningsEnabled) {
    return;
  }
  diagnosticBuffer.push({ message, details });
  if (diagnosticBuffer.length > MAX_DIAGNOSTIC_BUFFER) {
    diagnosticBuffer.shift();
  }
  if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    globalThis.dispatchEvent(
      new CustomEvent<DebugWarningRecord>('metriccanvas:debug-warning', {
        detail: { message, details },
      }),
    );
  }
}
