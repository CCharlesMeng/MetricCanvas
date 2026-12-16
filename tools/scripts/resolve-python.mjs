import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const VENV_RELATIVE_PATHS = [
  'metriccanvas-authoring/tool/.venv/bin/python',
  'metriccanvas-authoring/tool/.venv/Scripts/python.exe',
];

export function parseWorktreeRoots(porcelainOutput) {
  const roots = [];
  for (const line of porcelainOutput.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) {
      const worktreePath = line.slice('worktree '.length).trim();
      if (worktreePath) {
        roots.push(worktreePath);
      }
    }
  }
  return roots;
}

function listGitWorktreeRoots(cwd) {
  try {
    const output = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return parseWorktreeRoots(output);
  } catch {
    return [];
  }
}

export function resolveMetricCanvasPython(repositoryRoot = defaultRepoRoot, options = {}) {
  const env = options.env ?? process.env;
  const configured = env.METRICCANVAS_PYTHON?.trim();
  if (configured) {
    return configured;
  }

  const checkExists = options.existsSync ?? existsSync;
  const getWorktrees = options.listWorktrees ?? listGitWorktreeRoots;
  const candidateRoots = [...new Set([resolve(repositoryRoot), ...getWorktrees(repositoryRoot)])];

  for (const rootDir of candidateRoots) {
    for (const relPath of VENV_RELATIVE_PATHS) {
      const candidate = resolve(rootDir, relPath);
      if (checkExists(candidate)) {
        return candidate;
      }
    }
  }
  return 'python3';
}
