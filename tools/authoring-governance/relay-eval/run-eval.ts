#!/usr/bin/env node
/**
 * Local quality & efficiency benchmark CLI for `mc-relay-dashboard-*.tar.gz`.
 *
 * Examples:
 *   pnpm relay:eval --mode scripted --pack 1.0.4=../../artifacts/relay-handoff-1.0.4/mc-relay-dashboard-1.0.4.tar.gz
 *   pnpm relay:eval --mode live --model gemini-4-hydrogen-medium \
 *     --pack 1.0.3=../../artifacts/relay-handoff-1.0.3/mc-relay-dashboard-1.0.3.tar.gz \
 *     --pack 1.0.4=../../artifacts/relay-handoff-1.0.4/mc-relay-dashboard-1.0.4.tar.gz
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DASHBOARD_FULL_BENCHMARK } from './benchmark-suite';
import {
  type EvalTierFilter,
  filterCasesByTier,
  RELAY_EVAL_CASES,
  type RelayEvalCase,
} from './cases';
import { CHECKPOINT_EVAL_SUITE } from './checkpoint-suite';
import { IOC_REAL_BENCHMARK } from './ioc-real-suite';
import { type PackTarget, runLiveEval } from './live-runner';
import { replayFile } from './replay';
import { requireValue } from './require-value';
import { renderComparisonReport } from './score';
import { runScriptedEval, type ScriptedPackReport } from './scripted-runner';

export type EvalSuiteName = 'core' | 'full' | 'ioc-real' | 'checkpoint';

export interface CliArgs {
  mode: 'scripted' | 'live' | 'both';
  suite: EvalSuiteName;
  tier: EvalTierFilter;
  model: string;
  packs: PackTarget[];
  caseIds?: string[];
  repeats: number;
  ablateDocs: string[];
  concurrency: number;
  timeoutSec: number;
  outputDir: string;
  archive: boolean;
}

function parsePackArg(raw: string): PackTarget {
  const eq = raw.indexOf('=');
  if (eq > 0) {
    return {
      label: raw.slice(0, eq).trim(),
      path: resolve(raw.slice(eq + 1).trim()),
    };
  }
  const packPath = resolve(raw.trim());
  const packLabel = basename(packPath).replace(/\.tar\.gz$/, '');
  return { label: packLabel, path: packPath };
}

const VALID_SUITES = new Set<string>(['core', 'full', 'ioc-real', 'checkpoint']);
const VALID_TIERS = new Set<string>(['regression', 'capability', 'holdout', 'all']);

function isEvalSuiteName(value: string): value is EvalSuiteName {
  return VALID_SUITES.has(value);
}

function isEvalTierFilter(value: string): value is EvalTierFilter {
  return VALID_TIERS.has(value);
}

const VALUE_FLAG_HANDLERS: Record<string, (state: CliArgs, value: string) => void> = {
  '--mode': (state, value): void => {
    if (value !== 'scripted' && value !== 'live' && value !== 'both') {
      throw new Error(`Invalid --mode "${value}"; expected scripted | live | both`);
    }
    state.mode = value;
  },
  '--suite': (state, value): void => {
    if (!isEvalSuiteName(value)) {
      throw new Error(`Invalid --suite "${value}"; expected core | full | ioc-real | checkpoint`);
    }
    state.suite = value;
  },
  '--tier': (state, value): void => {
    if (!isEvalTierFilter(value)) {
      throw new Error(
        `Invalid --tier "${value}"; expected regression | capability | holdout | all`,
      );
    }
    state.tier = value;
  },
  '--repeats': (state, value): void => {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error(`Invalid --repeats "${value}"; expected integer >= 1`);
    }
    state.repeats = parsed;
  },
  '--ablate-doc': (state, value): void => {
    const items = value
      .split(',')
      .map((s): string => s.trim())
      .filter(Boolean);
    state.ablateDocs.push(...items);
  },
  '--model': (state, value): void => {
    state.model = value;
  },
  '--pack': (state, value): void => {
    state.packs.push(parsePackArg(value));
  },
  '--cases': (state, value): void => {
    state.caseIds = value
      .split(',')
      .map((s): string => s.trim())
      .filter(Boolean);
  },
  '--concurrency': (state, value): void => {
    state.concurrency = Number.parseInt(value, 10) || 3;
  },
  '--timeout-sec': (state, value): void => {
    state.timeoutSec = Number.parseInt(value, 10) || 300;
  },
  '--output': (state, value): void => {
    state.outputDir = resolve(value);
  },
};

function applyCliFlag(state: CliArgs, flag: string, value?: string): boolean {
  if (flag === '--archive') {
    state.archive = true;
    return false;
  }
  const handler = value ? VALUE_FLAG_HANDLERS[flag] : undefined;
  if (!handler || !value) {
    return false;
  }
  handler(state, value);
  return true;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const state: CliArgs = {
    mode: 'scripted',
    suite: 'full',
    tier: 'all',
    model: 'gemini-4-hydrogen-medium',
    packs: [],
    repeats: 1,
    ablateDocs: [],
    concurrency: 3,
    timeoutSec: 300,
    outputDir: resolve(`.scratch/relay-eval/${stamp}`),
    archive: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (applyCliFlag(state, requireValue(`CLI flag at index ${i}`, argv[i]), argv[i + 1])) {
      i += 1;
    }
  }
  if (state.packs.length === 0) {
    throw new Error('At least one --pack <label>=<path-to-tar.gz> is required');
  }
  for (const p of state.packs) {
    if (!existsSync(p.path)) {
      throw new Error(`Pack archive not found: ${p.path}`);
    }
  }
  return state;
}

function renderScriptedMarkdown(reports: ScriptedPackReport[]): string {
  const lines = [
    '## Layer 1：确定性链路与体积回归（0 模型成本）',
    '',
    '| Pack | Self-Test | 最大卡片(KB) | 超 20KB 卡片 | 探针通过 | 耗时(ms) |',
    '|---|---|---:|---:|---|---:|',
  ];
  for (const r of reports) {
    const passed = r.probes.filter((p): boolean => p.passed).length;
    const summaryCells = [
      `\`${r.packLabel}\``,
      r.selfTestSummary,
      (r.maxCardBytes / 1024).toFixed(1),
      String(r.cardsOver20KB.length),
      `${passed}/${r.probes.length}`,
      String(r.totalDurationMs),
    ];
    lines.push(`| ${summaryCells.join(' | ')} |`);
  }
  for (const r of reports) {
    lines.push('', `### \`${r.packLabel}\` 探针明细`);
    for (const p of r.probes) {
      lines.push(`- ${p.passed ? 'PASS' : 'FAIL'} \`${p.name}\` (${p.durationMs}ms) — ${p.detail}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function getSuitePool(suite: EvalSuiteName): readonly RelayEvalCase[] {
  if (suite === 'checkpoint') {
    return CHECKPOINT_EVAL_SUITE;
  }
  if (suite === 'ioc-real') {
    return IOC_REAL_BENCHMARK;
  }
  if (suite === 'full') {
    return DASHBOARD_FULL_BENCHMARK;
  }
  return RELAY_EVAL_CASES;
}

export function resolveSuiteCases(
  suite: EvalSuiteName,
  caseIds?: string[],
  tier: EvalTierFilter = 'all',
): RelayEvalCase[] {
  const pool = filterCasesByTier(getSuitePool(suite), tier);
  if (!caseIds || caseIds.length === 0) {
    return pool;
  }
  const wanted = new Set(caseIds);
  const selected = pool.filter((c): boolean => wanted.has(c.id));
  if (selected.length !== wanted.size) {
    const found = new Set(selected.map((c): string => c.id));
    const missing = [...wanted].filter((id): boolean => !found.has(id));
    throw new Error(
      `Unknown eval case id(s) in suite "${suite}" (tier "${tier}"): ${missing.join(', ')}`,
    );
  }
  return selected;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const gate = argv.includes('--gate');
  const replayIndex = argv.indexOf('--replay');
  if (replayIndex >= 0) {
    replayFile(requireValue('replay file path', argv[replayIndex + 1]), gate);
    return;
  }
  const args = parseCliArgs(argv);
  const runId = basename(args.outputDir);
  mkdirSync(args.outputDir, { recursive: true });

  const scriptedReports: ScriptedPackReport[] = [];
  if (args.mode === 'scripted' || args.mode === 'both') {
    for (const p of args.packs) {
      const rep = runScriptedEval(p.label, p.path);
      scriptedReports.push(rep);
    }
    writeFileSync(
      join(args.outputDir, 'scripted-report.json'),
      `${JSON.stringify(scriptedReports, null, 2)}\n`,
    );
    writeFileSync(
      join(args.outputDir, 'scripted-report.md'),
      renderScriptedMarkdown(scriptedReports),
    );
    process.stdout.write(`${renderScriptedMarkdown(scriptedReports)}\n`);
  }

  const probeFailure = scriptedReports.some(
    (p): boolean => !p.allPassed || !p.probes.length || p.probes.some((c): boolean => !c.passed),
  );
  if (gate) {
    process.exitCode = probeFailure ? 1 : 2;
  }
  if (args.mode === 'live' || args.mode === 'both') {
    const cases = resolveSuiteCases(args.suite, args.caseIds, args.tier);
    const liveSummaries = await runLiveEval({
      runId,
      outputDir: args.outputDir,
      model: args.model,
      packs: args.packs,
      cases,
      concurrency: args.concurrency,
      timeoutSec: args.timeoutSec,
      archiveConversations: args.archive,
      repeats: args.repeats,
      ablateDocs: args.ablateDocs,
    });
    if (
      gate &&
      (probeFailure || liveSummaries.some((p): boolean => p.evaluation?.exitCode === 1))
    ) {
      process.exitCode = 1;
    }
    const reportMd = renderComparisonReport({ runId, model: args.model, packs: liveSummaries });
    writeFileSync(
      join(args.outputDir, 'live-report.json'),
      `${JSON.stringify({ runId, model: args.model, tier: args.tier, repeats: args.repeats, ablateDocs: args.ablateDocs, packs: liveSummaries }, null, 2)}\n`,
    );
    writeFileSync(join(args.outputDir, 'live-report.md'), reportMd);
    process.stdout.write(`${reportMd}\n`);
  }
}

const isEntryPoint =
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  main().catch((err: unknown): never => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
