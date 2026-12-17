export type PlatformDiagnosticLevel = 'debug' | 'warn' | 'error';

export type PlatformDiagnosticSink = (
  level: PlatformDiagnosticLevel,
  tag: string,
  ...details: unknown[]
) => void;

let activeSink: PlatformDiagnosticSink | null = null;

function writeToHostConsole(
  level: PlatformDiagnosticLevel,
  tag: string,
  details: readonly unknown[],
): void {
  if (typeof console === 'undefined') {
    return;
  }
  switch (level) {
    case 'debug':
      console.debug(tag, ...details);
      return;
    case 'warn':
      console.warn(tag, ...details);
      return;
    case 'error':
      console.error(tag, ...details);
      return;
    default:
      return;
  }
}

function invokeDiagnosticSafely(action: () => void): void {
  try {
    action();
  } catch {
    // Diagnostic delivery is best-effort and must never abort committed business state or observer loops.
    return;
  }
}

/**
 * Override or clear the platform diagnostic sink.
 * Passing `null` restores the default host diagnostic channel.
 */
export function setPlatformDiagnosticSink(sink: PlatformDiagnosticSink | null): void {
  activeSink = sink;
}

/**
 * Emits a best-effort platform diagnostic record.
 * Hosts may redirect output via `setPlatformDiagnosticSink`; when unset, this single centralized
 * channel writes transparently to the host console (tracked under G.AOD.03 rather than obscured).
 * Exceptions thrown by custom sinks or host console channels are isolated so callers never fail.
 */
export function emitPlatformDiagnostic(
  level: PlatformDiagnosticLevel,
  tag: string,
  ...details: unknown[]
): void {
  if (activeSink) {
    const sink = activeSink;
    invokeDiagnosticSafely((): void => {
      sink(level, tag, ...details);
    });
    return;
  }
  invokeDiagnosticSafely((): void => {
    writeToHostConsole(level, tag, details);
  });
}
