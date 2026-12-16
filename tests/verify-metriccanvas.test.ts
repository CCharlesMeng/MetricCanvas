/**
 * Guards verify-metriccanvas session lifecycle invariants: ephemeral port probing,
 * session.json persistence, doctor checkout/PID ownership enforcement, and exact-PID
 * cleanup that preserves captured evidence artifacts.
 */
import { type ChildProcess, spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_HOST,
  type VerifySession,
  isPortOpen,
  isProcessAlive,
  probeDistinctFreePorts,
  probeFreePort,
  readSession,
  sessionDirFor,
  terminatePid,
  waitForHttpReady,
  writeSession,
} from '../.agents/skills/verify-metriccanvas/scripts/lib.mjs';

interface DoctorReport { ok: boolean; failures: Array<{ name: string }> }

const CLI_SCRIPT = resolve(
  import.meta.dirname,
  '../.agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs',
);
const SANDBOX = mkdtempSync(join(tmpdir(), 'verify-metriccanvas-test-'));
const spawnedPids: number[] = [];

const TINY_SERVER_CODE = `
const http = require('node:http');
const port = Number(process.env.TEST_PORT);
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, path: req.url }));
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

async function spawnTestServer(
  cwd: string,
): Promise<{ pid: number; port: number; child: ChildProcess }> {
  const port = await probeFreePort(DEFAULT_HOST);
  const child = spawn(process.execPath, ['-e', TINY_SERVER_CODE], {
    cwd,
    env: { ...process.env, TEST_PORT: String(port) },
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  if (!child.pid) {
    throw new Error('Failed to spawn test HTTP server');
  }
  spawnedPids.push(child.pid);
  await waitForHttpReady(`http://${DEFAULT_HOST}:${port}/__health`, { timeoutMs: 8000 });
  return { pid: child.pid, port, child };
}

function runCli(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [CLI_SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 15_000,
  });
}

function makeFakeRepo(label: string): string {
  const dir = join(SANDBOX, label);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function createDeadPid(): number {
  const result = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { encoding: 'utf8' });
  return result.pid;
}

afterEach((): void => {
  while (spawnedPids.length > 0) {
    const pid = spawnedPids.pop();
    if (pid !== undefined && pid > 0 && isProcessAlive(pid)) {
      terminatePid(pid, 'SIGKILL');
    }
  }
});

afterAll((): void => {
  rmSync(SANDBOX, { recursive: true, force: true });
});

describe('verify-metriccanvas session primitives', (): void => {
  it('probes distinct free loopback ports that remain closed after probing', async (): Promise<void> => {
    const [first, second] = await probeDistinctFreePorts(2, DEFAULT_HOST);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(65_536);
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThan(65_536);
    expect(first).not.toBe(second);
    expect(await isPortOpen(first, DEFAULT_HOST)).toBe(false);
    expect(await isPortOpen(second, DEFAULT_HOST)).toBe(false);
  });

  it('writes and reads session.json cleanly and rejects missing or malformed sessions', (): void => {
    const repoRoot = makeFakeRepo('session-rw');
    const session: VerifySession = {
      runId: 'run-alpha',
      repoRoot,
      surface: 'playground',
      dqeUrl: 'http://127.0.0.1:41001',
      appUrl: 'http://127.0.0.1:41002',
      dqePort: 41001,
      appPort: 41002,
      pids: { dqeSim: 12345, app: 12346 },
      startedAt: '2026-12-01T00:00:00.000Z',
    };
    const file = writeSession(repoRoot, session);
    expect(existsSync(file)).toBe(true);
    expect(readSession(repoRoot, 'run-alpha')).toEqual(session);
    expect((): VerifySession => readSession(repoRoot, 'missing-run')).toThrow(/Session file not found/);

    const malformedDir = sessionDirFor(repoRoot, 'run-malformed');
    mkdirSync(malformedDir, { recursive: true });
    writeFileSync(join(malformedDir, 'session.json'), '{"surface":"playground"}\n', 'utf8');
    expect((): VerifySession => readSession(repoRoot, 'run-malformed')).toThrow(
      /missing required runId\/repoRoot/,
    );
  });
});

describe('verify-metriccanvas doctor ownership and health checks', (): void => {
  it('passes when recorded PIDs, port cwds, and HTTP probes all belong to the current checkout', async (): Promise<void> => {
    const repoRoot = makeFakeRepo('doctor-ok');
    const dqe = await spawnTestServer(repoRoot);
    const app = await spawnTestServer(repoRoot);
    writeSession(repoRoot, {
      runId: 'healthy-run',
      repoRoot,
      surface: 'playground',
      dqeUrl: `http://${DEFAULT_HOST}:${dqe.port}`,
      appUrl: `http://${DEFAULT_HOST}:${app.port}`,
      dqePort: dqe.port,
      appPort: app.port,
      pids: { dqeSim: dqe.pid, app: app.pid },
      startedAt: new Date().toISOString(),
    });

    const result = runCli(['doctor', '--run-id', 'healthy-run', '--repo-root', repoRoot]);
    expect(result.status, result.stderr).toBe(0);
    const payload: DoctorReport = JSON.parse(result.stdout);
    expect(payload.ok).toBe(true);
    expect(payload.failures).toEqual([]);
  });

  it('rejects a session pointing to a dead PID with non-zero exit code', async (): Promise<void> => {
    const repoRoot = makeFakeRepo('doctor-dead');
    const deadPid = createDeadPid();
    const unusedPort = await probeFreePort(DEFAULT_HOST);
    writeSession(repoRoot, {
      runId: 'dead-run',
      repoRoot,
      surface: 'playground',
      dqeUrl: null,
      appUrl: `http://${DEFAULT_HOST}:${unusedPort}`,
      dqePort: null,
      appPort: unusedPort,
      pids: { app: deadPid },
      startedAt: new Date().toISOString(),
    });

    const result = runCli(['doctor', '--run-id', 'dead-run', '--repo-root', repoRoot]);
    expect(result.status).toBe(1);
    const payload: DoctorReport = JSON.parse(result.stdout);
    expect(payload.ok).toBe(false);
    expect(payload.failures.some((item: { name: string }): boolean => item.name === `pid:${deadPid}`)).toBe(
      true,
    );
  });

  it('rejects a session forged for another checkout repoRoot', async (): Promise<void> => {
    const currentRepo = makeFakeRepo('doctor-current');
    const otherRepo = makeFakeRepo('doctor-other');
    const app = await spawnTestServer(currentRepo);
    writeSession(currentRepo, {
      runId: 'cross-checkout-run',
      repoRoot: otherRepo,
      surface: 'playground',
      dqeUrl: null,
      appUrl: `http://${DEFAULT_HOST}:${app.port}`,
      dqePort: null,
      appPort: app.port,
      pids: { app: app.pid },
      startedAt: new Date().toISOString(),
    });

    const result = runCli(['doctor', '--run-id', 'cross-checkout-run', '--repo-root', currentRepo]);
    expect(result.status).toBe(1);
    const payload: DoctorReport = JSON.parse(result.stdout);
    expect(payload.ok).toBe(false);
    expect(payload.failures.some((item: { name: string }): boolean => item.name === 'checkout:match')).toBe(
      true,
    );
  });

  it('rejects a live port whose listening process cwd belongs to a foreign checkout', async (): Promise<void> => {
    const currentRepo = makeFakeRepo('doctor-port-owner');
    const foreignCheckout = makeFakeRepo('doctor-foreign-worktree');
    const foreignServer = await spawnTestServer(foreignCheckout);
    writeSession(currentRepo, {
      runId: 'foreign-port-run',
      repoRoot: currentRepo,
      surface: 'playground',
      dqeUrl: null,
      appUrl: `http://${DEFAULT_HOST}:${foreignServer.port}`,
      dqePort: null,
      appPort: foreignServer.port,
      pids: { app: foreignServer.pid },
      startedAt: new Date().toISOString(),
    });

    const result = runCli(['doctor', '--run-id', 'foreign-port-run', '--repo-root', currentRepo]);
    expect(result.status).toBe(1);
    const payload: DoctorReport = JSON.parse(result.stdout);
    expect(payload.ok).toBe(false);
    expect(payload.failures.some((item: { name: string }): boolean => item.name === 'port:app')).toBe(true);
  });
});

describe('verify-metriccanvas cleanup isolation', (): void => {
  it('terminates only recorded PIDs, releases their ports, writes cleanedAt, and preserves evidence', async (): Promise<void> => {
    const repoRoot = makeFakeRepo('cleanup-iso');
    const target = await spawnTestServer(repoRoot);
    const bystander = await spawnTestServer(repoRoot);
    const runId = 'cleanup-run';
    writeSession(repoRoot, {
      runId,
      repoRoot,
      surface: 'playground',
      dqeUrl: null,
      appUrl: `http://${DEFAULT_HOST}:${target.port}`,
      dqePort: null,
      appPort: target.port,
      pids: { app: target.pid },
      startedAt: new Date().toISOString(),
    });
    const dir = sessionDirFor(repoRoot, runId);
    const evidenceFile = join(dir, 'evidence.json');
    const screenshotFile = join(dir, 'screenshot-demo.png');
    writeFileSync(evidenceFile, '{"ok":true,"consoleErrors":[]}\n', 'utf8');
    writeFileSync(screenshotFile, 'PNG-PLACEHOLDER', 'utf8');

    const result = runCli(['cleanup', '--run-id', runId, '--repo-root', repoRoot]);
    expect(result.status, result.stderr).toBe(0);
    const payload: { ok: boolean; portsReleased: boolean; terminatedPids: number[] } = JSON.parse(
      result.stdout,
    );
    expect(payload.ok).toBe(true);
    expect(payload.portsReleased).toBe(true);
    expect(payload.terminatedPids).toEqual([target.pid]);
    expect(isProcessAlive(target.pid)).toBe(false);
    expect(await isPortOpen(target.port, DEFAULT_HOST)).toBe(false);

    // Bystander process must stay completely untouched.
    expect(isProcessAlive(bystander.pid)).toBe(true);
    expect(await isPortOpen(bystander.port, DEFAULT_HOST)).toBe(true);

    // Evidence files and cleanedAt timestamp must remain intact.
    expect(readFileSync(evidenceFile, 'utf8')).toBe('{"ok":true,"consoleErrors":[]}\n');
    expect(readFileSync(screenshotFile, 'utf8')).toBe('PNG-PLACEHOLDER');
    expect(readSession(repoRoot, runId).cleanedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
