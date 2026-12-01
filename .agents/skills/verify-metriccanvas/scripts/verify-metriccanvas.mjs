#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { driveSession } from './drive.mjs';
import { cleanupSession, doctorSession, launchSession } from './session-ops.mjs';

const USAGE = `Usage:
  node .agents/skills/verify-metriccanvas/scripts/verify-metriccanvas.mjs <command> [options]

Commands:
  launch  [--surface playground|platform|embed] [--run-id <id>] [--timeout-ms <ms>] [--repo-root <dir>]
  doctor  --run-id <id> [--repo-root <dir>]
  drive   --run-id <id> --page <page-id> [--wait-ms <ms>] [--allow-errors] [--repo-root <dir>]
  cleanup --run-id <id> [--repo-root <dir>]
`;

function parsePositiveInt(raw, flagName) {
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid integer for ${flagName}: ${raw}`);
  }
  return parsed;
}

function requireOption(value, flagName) {
  if (!value) {
    throw new Error(`Missing required option ${flagName}`);
  }
  return value;
}

function parseCommandArgs(rest) {
  return parseArgs({
    args: rest,
    strict: true,
    options: {
      surface: { type: 'string' },
      'run-id': { type: 'string' },
      page: { type: 'string' },
      'wait-ms': { type: 'string' },
      'timeout-ms': { type: 'string' },
      'allow-errors': { type: 'boolean', default: false },
      'repo-root': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }).values;
}

async function dispatchCommand(command, values) {
  if (command === 'launch') {
    const result = await launchSession({
      surface: values.surface ?? 'playground',
      runId: values['run-id'],
      timeoutMs: parsePositiveInt(values['timeout-ms'], '--timeout-ms'),
      repoRoot: values['repo-root'],
    });
    return { exitCode: 0, payload: result };
  }
  if (command === 'doctor') {
    const result = await doctorSession({
      runId: requireOption(values['run-id'], '--run-id'),
      repoRoot: values['repo-root'],
    });
    return { exitCode: result.ok ? 0 : 1, payload: result };
  }
  if (command === 'drive') {
    const result = await driveSession({
      runId: requireOption(values['run-id'], '--run-id'),
      pageId: requireOption(values.page, '--page'),
      waitMs: parsePositiveInt(values['wait-ms'], '--wait-ms'),
      allowErrors: values['allow-errors'],
      repoRoot: values['repo-root'],
    });
    const ok = result.ok || Boolean(values['allow-errors']);
    return { exitCode: ok ? 0 : 1, payload: result };
  }
  if (command === 'cleanup') {
    const result = await cleanupSession({
      runId: requireOption(values['run-id'], '--run-id'),
      repoRoot: values['repo-root'],
    });
    return { exitCode: result.ok ? 0 : 1, payload: result };
  }
  return null;
}

export async function runCli(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (!command || command === '-h' || command === '--help') {
    console.log(USAGE.trimEnd());
    return 0;
  }
  let values;
  try {
    values = parseCommandArgs(rest);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE.trimEnd());
    return 2;
  }
  if (values.help) {
    console.log(USAGE.trimEnd());
    return 0;
  }
  try {
    const outcome = await dispatchCommand(command, values);
    if (!outcome) {
      console.error(`Unknown command: ${command}`);
      console.error(USAGE.trimEnd());
      return 2;
    }
    console.log(JSON.stringify(outcome.payload, null, 2));
    return outcome.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
