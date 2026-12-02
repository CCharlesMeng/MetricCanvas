export interface ResolvePythonOptions {
  env?: NodeJS.ProcessEnv;
  existsSync?: (path: string) => boolean;
  listWorktrees?: (cwd: string) => string[];
}

export function parseWorktreeRoots(porcelainOutput: string): string[];
export function resolveMetricCanvasPython(
  repositoryRoot?: string,
  options?: ResolvePythonOptions,
): string;
