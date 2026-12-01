import { spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_HOST,
  canonicalPath,
  collectDescendantPids,
  extractSessionPids,
  findListeningPids,
  generateRunId,
  getProcessCwd,
  isPathWithinRoot,
  isPortOpen,
  isProcessAlive,
  probeDistinctFreePorts,
  probeHttpOk,
  readSession,
  resolveRepoRoot,
  sanitizeSegment,
  sessionDirFor,
  terminatePid,
  waitForHttpReady,
  waitUntil,
  writeSession,
} from './lib.mjs';

function resolveTsxInvocation(repoRoot) {
  const localTsx = resolve(repoRoot, 'node_modules/.bin/tsx');
  if (existsSync(localTsx)) {
    return { command: localTsx, prefixArgs: [] };
  }
  return { command: 'pnpm', prefixArgs: ['exec', 'tsx'] };
}

function buildSurfaceSpec(surface, repoRoot, appPort, dqePort) {
  const sharedEnv = {
    ...process.env,
    DQE_SIM_HOST: DEFAULT_HOST,
    DQE_SIM_PORT: String(dqePort),
  };
  if (surface === 'playground') {
    return {
      usesDqeSim: true,
      probePath: '/',
      command: 'pnpm',
      args: ['--filter', 'playground', 'dev', '--host', DEFAULT_HOST, '--port', String(appPort), '--strictPort'],
      cwd: repoRoot,
      env: { ...sharedEnv, PLAYGROUND_CLOUDIOC: 'false' },
    };
  }
  if (surface === 'platform') {
    return {
      usesDqeSim: true,
      probePath: '/',
      command: 'pnpm',
      args: [
        '--filter',
        'platform',
        'dev:local',
        '--',
        '--host',
        DEFAULT_HOST,
        '--port',
        String(appPort),
        '--strictPort',
      ],
      cwd: repoRoot,
      env: { ...sharedEnv, PLATFORM_CLOUDIOC: 'false' },
    };
  }
  if (surface === 'embed') {
    return {
      usesDqeSim: false,
      probePath: '/examples/navigation.html',
      command: process.execPath,
      args: [resolve(repoRoot, 'packages/embed/tests/serve.mjs')],
      cwd: repoRoot,
      env: { ...sharedEnv, MC_EMBED_EXAMPLE_PORT: String(appPort) },
    };
  }
  throw new Error(`Unsupported surface "${surface}". Expected: playground, platform, or embed.`);
}

function spawnDetached(command, args, { cwd, env, logFile }) {
  const logFd = openSync(logFile, 'a');
  try {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      shell: false,
    });
    const state = { exitReason: null };
    child.once('error', (error) => {
      state.exitReason = `spawn error: ${error.message}`;
    });
    child.once('exit', (code, signal) => {
      state.exitReason = `exited early (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;
    });
    child.unref();
    return { pid: child.pid, state };
  } finally {
    closeSync(logFd);
  }
}

async function stopPidsGracefully(pids, graceMs = 4000, killWaitMs = 2000) {
  const targets = [...new Set([...collectDescendantPids(pids), ...pids])];
  for (const pid of targets) {
    terminatePid(pid, 'SIGTERM');
  }
  const exitedCleanly = await waitUntil(
    () => targets.every((pid) => !isProcessAlive(pid)),
    { timeoutMs: graceMs, intervalMs: 100 },
  );
  if (!exitedCleanly) {
    for (const pid of targets) {
      if (isProcessAlive(pid)) terminatePid(pid, 'SIGKILL');
    }
    await waitUntil(
      () => targets.every((pid) => !isProcessAlive(pid)),
      { timeoutMs: killWaitMs, intervalMs: 100 },
    );
  }
  return pids.filter((pid) => isProcessAlive(pid));
}

export async function launchSession(options = {}) {
  const repoRoot = resolveRepoRoot(options.repoRoot);
  const surface = options.surface ?? 'playground';
  const runId = sanitizeSegment(options.runId ?? generateRunId());
  const timeoutMs = options.timeoutMs ?? 45_000;
  const sessionDir = sessionDirFor(repoRoot, runId);
  mkdirSync(sessionDir, { recursive: true });

  const [dqePort, appPort] = await probeDistinctFreePorts(2, DEFAULT_HOST);
  const spec = buildSurfaceSpec(surface, repoRoot, appPort, dqePort);
  const spawnedPids = [];
  const pids = {};

  try {
    let dqeProc = null;
    if (spec.usesDqeSim) {
      const tsx = resolveTsxInvocation(repoRoot);
      dqeProc = spawnDetached(tsx.command, [...tsx.prefixArgs, 'tools/dqe-sim/src/server.ts'], {
        cwd: repoRoot,
        env: spec.env,
        logFile: resolve(sessionDir, 'dqe-sim.log'),
      });
      pids.dqeSim = dqeProc.pid;
      spawnedPids.push(dqeProc.pid);
    }

    const appProc = spawnDetached(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      logFile: resolve(sessionDir, 'app.log'),
    });
    pids.app = appProc.pid;
    spawnedPids.push(appProc.pid);

    const dqeUrl = spec.usesDqeSim ? `http://${DEFAULT_HOST}:${dqePort}` : null;
    const appUrl = `http://${DEFAULT_HOST}:${appPort}`;

    if (dqeUrl && dqeProc) {
      await waitForHttpReady(`${dqeUrl}/__health`, {
        timeoutMs,
        shouldAbort: () => dqeProc.state.exitReason,
      });
    }
    await waitForHttpReady(`${appUrl}${spec.probePath}`, {
      timeoutMs,
      shouldAbort: () => appProc.state.exitReason,
    });

    const session = {
      runId,
      repoRoot: canonicalPath(repoRoot),
      surface,
      dqeUrl,
      appUrl,
      dqePort: spec.usesDqeSim ? dqePort : null,
      appPort,
      pids,
      startedAt: new Date().toISOString(),
    };
    const sessionFile = writeSession(repoRoot, session);
    return { ...session, sessionDir, sessionFile };
  } catch (error) {
    await stopPidsGracefully(spawnedPids, 2000, 1000);
    throw error;
  }
}

function checkPortOwnership(label, port, expectedRepoRoot) {
  const listeners = findListeningPids(port);
  if (listeners.length === 0) {
    return {
      name: `port:${label}`,
      ok: false,
      detail: `Port ${port} has no listening process`,
    };
  }
  const foreign = [];
  for (const listenerPid of listeners) {
    const cwd = getProcessCwd(listenerPid);
    if (!cwd || !isPathWithinRoot(cwd, expectedRepoRoot)) {
      foreign.push({ pid: listenerPid, cwd: cwd ?? '<unknown>' });
    }
  }
  if (foreign.length > 0) {
    const summary = foreign.map((item) => `pid=${item.pid} cwd=${item.cwd}`).join(', ');
    return {
      name: `port:${label}`,
      ok: false,
      detail: `Port ${port} listener outside current checkout (${summary})`,
    };
  }
  return {
    name: `port:${label}`,
    ok: true,
    detail: `Port ${port} owned by current checkout (pids=${listeners.join(',')})`,
  };
}

function checkSessionBasics(session, currentRepoRoot) {
  const checks = [];
  checks.push({
    name: 'session:active',
    ok: !session.cleanedAt,
    detail: session.cleanedAt
      ? `Session already cleaned at ${session.cleanedAt}`
      : 'Session is active',
  });
  const sessionRoot = canonicalPath(session.repoRoot);
  const currentRoot = canonicalPath(currentRepoRoot);
  checks.push({
    name: 'checkout:match',
    ok: sessionRoot === currentRoot,
    detail:
      sessionRoot === currentRoot
        ? `Checkout matches ${currentRoot}`
        : `Session repoRoot (${sessionRoot}) does not match current checkout (${currentRoot})`,
  });
  return checks;
}

function checkRecordedPids(session) {
  const pids = extractSessionPids(session);
  if (pids.length === 0) {
    return [{ name: 'pids:present', ok: false, detail: 'Session records no valid PIDs' }];
  }
  return pids.map((pid) => {
    const alive = isProcessAlive(pid);
    return {
      name: `pid:${pid}`,
      ok: alive,
      detail: alive ? `PID ${pid} is alive` : `PID ${pid} is not alive`,
    };
  });
}

async function checkHttpEndpoints(session) {
  const checks = [];
  if (session.dqeUrl) {
    const dqeProbe = await probeHttpOk(`${session.dqeUrl}/__health`);
    checks.push({
      name: 'http:dqeSim',
      ok: dqeProbe.ok,
      detail: dqeProbe.ok
        ? `${session.dqeUrl}/__health returned 200`
        : `${session.dqeUrl}/__health failed (${dqeProbe.status ?? dqeProbe.error})`,
    });
  }
  if (session.appUrl) {
    const probePath = session.surface === 'embed' ? '/examples/navigation.html' : '/';
    const appProbe = await probeHttpOk(`${session.appUrl}${probePath}`);
    checks.push({
      name: 'http:app',
      ok: appProbe.ok,
      detail: appProbe.ok
        ? `${session.appUrl}${probePath} returned 200`
        : `${session.appUrl}${probePath} failed (${appProbe.status ?? appProbe.error})`,
    });
  }
  return checks;
}

export async function doctorSession(options) {
  const repoRoot = resolveRepoRoot(options.repoRoot);
  const session = readSession(repoRoot, options.runId);
  const checks = [
    ...checkSessionBasics(session, repoRoot),
    ...checkRecordedPids(session),
  ];
  if (Number.isInteger(session.dqePort)) {
    checks.push(checkPortOwnership('dqeSim', session.dqePort, repoRoot));
  }
  if (Number.isInteger(session.appPort)) {
    checks.push(checkPortOwnership('app', session.appPort, repoRoot));
  }
  checks.push(...(await checkHttpEndpoints(session)));

  const failures = checks.filter((item) => !item.ok);
  return {
    ok: failures.length === 0,
    runId: session.runId,
    repoRoot: canonicalPath(repoRoot),
    surface: session.surface,
    checks,
    failures,
  };
}

export async function cleanupSession(options) {
  const repoRoot = resolveRepoRoot(options.repoRoot);
  const session = readSession(repoRoot, options.runId);
  const pids = extractSessionPids(session);
  const remainingPids = await stopPidsGracefully(
    pids,
    options.graceMs ?? 4000,
    options.killWaitMs ?? 2000,
  );
  const ports = [session.dqePort, session.appPort].filter(
    (port) => Number.isInteger(port) && port > 0,
  );
  const portsReleased = await waitUntil(
    async () => {
      const states = await Promise.all(ports.map((port) => isPortOpen(port, DEFAULT_HOST, 300)));
      return states.every((open) => !open);
    },
    { timeoutMs: options.portWaitMs ?? 3000, intervalMs: 120 },
  );
  const cleanedAt = new Date().toISOString();
  const updated = { ...session, cleanedAt };
  writeSession(repoRoot, updated);
  return {
    ok: remainingPids.length === 0 && portsReleased,
    runId: session.runId,
    terminatedPids: pids.filter((pid) => !remainingPids.includes(pid)),
    remainingPids,
    ports,
    portsReleased,
    cleanedAt,
  };
}
