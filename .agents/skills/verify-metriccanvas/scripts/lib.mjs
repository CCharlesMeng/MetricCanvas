import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_HOST = '127.0.0.1';
export const VERIFY_ROOT_REL = '.scratch/verify';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, '../../../..');

export function resolveRepoRoot(explicitRoot) {
  return resolve(explicitRoot ?? DEFAULT_REPO_ROOT);
}

export function sanitizeSegment(value) {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error(`Invalid path segment: ${JSON.stringify(value)}`);
  }
  return cleaned;
}

export function generateRunId(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    '-',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
  return `verify-${stamp}-${randomBytes(2).toString('hex')}`;
}

export function sessionDirFor(repoRoot, runId) {
  return resolve(resolveRepoRoot(repoRoot), VERIFY_ROOT_REL, sanitizeSegment(runId));
}

export function sessionFileFor(repoRoot, runId) {
  return resolve(sessionDirFor(repoRoot, runId), 'session.json');
}

export function writeSession(repoRoot, session) {
  const dir = sessionDirFor(repoRoot, session.runId);
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, 'session.json');
  writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
  return file;
}

export function readSession(repoRoot, runId) {
  const file = sessionFileFor(repoRoot, runId);
  if (!existsSync(file)) {
    throw new Error(`Session file not found: ${file}`);
  }
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Session file is not a JSON object: ${file}`);
  }
  if (typeof parsed.runId !== 'string' || typeof parsed.repoRoot !== 'string') {
    throw new Error(`Session file missing required runId/repoRoot: ${file}`);
  }
  return parsed;
}

export function extractSessionPids(session) {
  const raw = session?.pids;
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw) : [];
  return [...new Set(list.filter((pid) => Number.isInteger(pid) && pid > 1))];
}

function bindEphemeralServer(host) {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer();
    server.unref();
    server.once('error', rejectPromise);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => rejectPromise(new Error('Unable to read ephemeral TCP port')));
        return;
      }
      resolvePromise({ server, port: address.port });
    });
  });
}

function closeServer(server) {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise());
  });
}

export async function probeFreePort(host = DEFAULT_HOST) {
  const { server, port } = await bindEphemeralServer(host);
  await closeServer(server);
  return port;
}

export async function probeDistinctFreePorts(count, host = DEFAULT_HOST) {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`Expected positive integer port count, got ${count}`);
  }
  const held = [];
  try {
    for (let idx = 0; idx < count; idx += 1) {
      held.push(await bindEphemeralServer(host));
    }
    return held.map((item) => item.port);
  } finally {
    await Promise.all(held.map((item) => closeServer(item.server)));
  }
}

export function isPortOpen(port, host = DEFAULT_HOST, timeoutMs = 400) {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolvePromise(value);
    };
    const socket = createConnection({ port, host });
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function isZombieProcess(pid) {
  if (process.platform === 'win32') return false;
  try {
    const stat = execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return stat.startsWith('Z');
  } catch {
    return false;
  }
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return !isZombieProcess(pid);
  } catch (error) {
    return Boolean(error && typeof error === 'object' && error.code === 'EPERM');
  }
}

function parseProcessParentMap(output) {
  const childrenByParent = new Map();
  for (const line of output.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    const childPid = Number.parseInt(parts[0] ?? '', 10);
    const parentPid = Number.parseInt(parts[1] ?? '', 10);
    if (!Number.isInteger(childPid) || !Number.isInteger(parentPid)) continue;
    const list = childrenByParent.get(parentPid) ?? [];
    list.push(childPid);
    childrenByParent.set(parentPid, list);
  }
  return childrenByParent;
}

export function collectDescendantPids(rootPids) {
  if (process.platform === 'win32' || rootPids.length === 0) return [];
  try {
    const out = execFileSync('ps', ['-ax', '-o', 'pid=,ppid='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const childrenByParent = parseProcessParentMap(out);
    const visited = new Set(rootPids);
    const queue = [...rootPids];
    const descendants = [];
    while (queue.length > 0) {
      const current = queue.shift();
      for (const childPid of childrenByParent.get(current) ?? []) {
        if (visited.has(childPid) || childPid <= 1 || childPid === process.pid) continue;
        visited.add(childPid);
        descendants.push(childPid);
        queue.push(childPid);
      }
    }
    return descendants;
  } catch {
    return [];
  }
}

function trySignal(targetPid, signal, ignoreEperm) {
  try {
    process.kill(targetPid, signal);
    return true;
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : null;
    if (code === 'ESRCH' || (ignoreEperm && code === 'EPERM')) return false;
    throw error;
  }
}

export function terminatePid(pid, signal = 'SIGTERM') {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  let signaled = false;
  if (process.platform !== 'win32') {
    signaled = trySignal(-pid, signal, true) || signaled;
  }
  return trySignal(pid, signal, false) || signaled;
}

export function canonicalPath(targetPath) {
  const abs = resolve(targetPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function isPathWithinRoot(targetPath, rootPath) {
  if (!targetPath || !rootPath) return false;
  const target = canonicalPath(targetPath);
  const root = canonicalPath(rootPath);
  return target === root || target.startsWith(`${root}${sep}`);
}

export function findListeningPids(port) {
  if (!Number.isInteger(port) || port <= 0) return [];
  try {
    const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pids = out
      .split(/\r?\n/)
      .map((line) => Number.parseInt(line.trim(), 10))
      .filter((pid) => Number.isInteger(pid) && pid > 1);
    return [...new Set(pids)];
  } catch {
    return [];
  }
}

function parseLsofCwdOutput(output) {
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('n') && line.length > 1) {
      return line.slice(1);
    }
  }
  return null;
}

export function getProcessCwd(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  if (process.platform === 'linux') {
    try {
      return readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      // Fall through to lsof when /proc is unavailable.
    }
  }
  try {
    const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return parseLsofCwdOutput(out);
  } catch {
    return null;
  }
}

export async function probeHttpOk(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return { ok: response.status === 200, status: response.status, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, status: null, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export async function waitUntil(predicate, options = {}) {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const intervalMs = options.intervalMs ?? 150;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const result = await predicate();
    if (result) return true;
    await sleep(intervalMs);
  }
  return false;
}

export async function waitForHttpReady(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const intervalMs = options.intervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;
  let lastProbe = { ok: false, status: null, error: 'not attempted' };
  while (Date.now() <= deadline) {
    const abortReason = options.shouldAbort?.();
    if (abortReason) {
      throw new Error(`Startup aborted while waiting for ${url}: ${abortReason}`);
    }
    lastProbe = await probeHttpOk(url, Math.min(2000, timeoutMs));
    if (lastProbe.ok) return lastProbe;
    await sleep(intervalMs);
  }
  const detail = lastProbe.status !== null ? `HTTP ${lastProbe.status}` : lastProbe.error;
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${url} (${detail})`);
}
