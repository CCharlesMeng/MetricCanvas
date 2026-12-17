export type PlatformDiagnosticLevel = 'debug' | 'warn' | 'error';

export type PlatformDiagnosticSink = (
  level: PlatformDiagnosticLevel,
  tag: string,
  ...details: unknown[]
) => void;

type HostDiagnosticWriter = (...args: unknown[]) => unknown;

let activeSink: PlatformDiagnosticSink | null = null;

function resolveHostDiagnosticWriter(
  level: PlatformDiagnosticLevel,
): { host: object; writer: HostDiagnosticWriter } | null {
  const host: unknown = Reflect.get(globalThis, 'console');
  if (typeof host !== 'object' || host === null) {
    return null;
  }
  const writer: unknown = Reflect.get(host, level);
  if (typeof writer !== 'function') {
    return null;
  }
  return { host, writer: writer as HostDiagnosticWriter };
}

/**
 * Override or clear the platform diagnostic sink.
 * Passing `null` restores the default host diagnostic channel.
 */
export function setPlatformDiagnosticSink(sink: PlatformDiagnosticSink | null): void {
  activeSink = sink;
}

export function emitPlatformDiagnostic(
  level: PlatformDiagnosticLevel,
  tag: string,
  ...details: unknown[]
): void {
  if (activeSink) {
    activeSink(level, tag, ...details);
    return;
  }
  const channel = resolveHostDiagnosticWriter(level);
  if (!channel) {
    return;
  }
  Reflect.apply(channel.writer, channel.host, [tag, ...details]);
}
