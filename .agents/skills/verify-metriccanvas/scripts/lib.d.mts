export const DEFAULT_HOST: string;
export const VERIFY_ROOT_REL: string;

export interface VerifySession {
  runId: string;
  repoRoot: string;
  surface: string;
  dqeUrl: string | null;
  appUrl: string;
  dqePort: number | null;
  appPort: number;
  pids: Record<string, number> | number[];
  startedAt: string;
  cleanedAt?: string;
}

export function resolveRepoRoot(explicitRoot?: string): string;
export function sanitizeSegment(value: string): string;
export function generateRunId(now?: Date): string;
export function sessionDirFor(repoRoot: string, runId: string): string;
export function sessionFileFor(repoRoot: string, runId: string): string;
export function writeSession(repoRoot: string, session: VerifySession): string;
export function readSession(repoRoot: string, runId: string): VerifySession;
export function extractSessionPids(session: VerifySession): number[];
export function probeFreePort(host?: string): Promise<number>;
export function probeDistinctFreePorts(count: number, host?: string): Promise<number[]>;
export function isPortOpen(port: number, host?: string, timeoutMs?: number): Promise<boolean>;
export function isProcessAlive(pid: number): boolean;
export function terminatePid(pid: number, signal?: NodeJS.Signals): boolean;
export function canonicalPath(targetPath: string): string;
export function isPathWithinRoot(targetPath: string, rootPath: string): boolean;
export function findListeningPids(port: number): number[];
export function getProcessCwd(pid: number): string | null;
export function probeHttpOk(
  url: string,
  timeoutMs?: number,
): Promise<{ ok: boolean; status: number | null; error: string | null }>;
export function sleep(ms: number): Promise<void>;
export function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  options?: { timeoutMs?: number; intervalMs?: number },
): Promise<boolean>;
export function waitForHttpReady(
  url: string,
  options?: { timeoutMs?: number; intervalMs?: number; shouldAbort?: () => string | null },
): Promise<{ ok: boolean; status: number | null; error: string | null }>;
