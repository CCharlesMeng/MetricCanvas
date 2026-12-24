#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function buildSyncSteps(options = {}) {
  const steps = [];
  if (!options.skipMaterialize) {
    steps.push({
      id: 'authoring-materialize',
      label: 'Materialize authoring contracts and local-authoring Skill projections',
      command: process.execPath,
      args: ['--import', 'tsx', 'tools/scripts/export-authoring-contracts.ts'],
    });
  }
  if (!options.skipPublicApi) {
    steps.push({
      id: 'public-api',
      label: 'Sync public API surface snapshots',
      command: process.execPath,
      args: ['--import', 'tsx', 'tools/scripts/check-public-api.ts', '--update'],
    });
  }
  if (!options.skipDebt) {
    steps.push(
      {
        id: 'complexity-debt',
        label: 'Tighten complexity debt ledger one-way',
        command: process.execPath,
        args: ['tools/scripts/audit-code-complexity.mjs', '--write-debt'],
      },
      {
        id: 'test-health-debt',
        label: 'Tighten test health debt ledger one-way',
        command: process.execPath,
        args: ['tools/scripts/check-test-governance.mjs', '--write-debt'],
      },
    );
  }
  return steps;
}

export function runWorkspaceSync(options = {}) {
  const cwd = options.cwd ?? defaultRoot;
  const runCommand =
    options.runCommand ??
    ((command, args, runCwd, extraEnv) => {
      execFileSync(command, args, {
        cwd: runCwd,
        stdio: 'inherit',
        env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
      });
    });
  const steps = buildSyncSteps({ ...options, cwd });
  const completed = [];
  for (const step of steps) {
    process.stdout.write(`[sync] ${step.label}...\n`);
    runCommand(step.command, step.args, cwd, step.env);
    completed.push(step.id);
  }
  return { ok: true, completed };
}

function parseCliArgs(argv) {
  return {
    skipMaterialize: argv.includes('--skip-materialize'),
    skipPublicApi: argv.includes('--skip-public-api'),
    skipDebt: argv.includes('--skip-debt'),
  };
}

function main(argv = process.argv.slice(2)) {
  const result = runWorkspaceSync(parseCliArgs(argv));
  process.stdout.write(`[sync] Done (${result.completed.join(', ')}).\n`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
