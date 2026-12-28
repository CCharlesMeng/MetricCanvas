/**
 * Layer 1 deterministic smoke & regression runner for `mc-relay-dashboard-*.tar.gz`.
 * Zero LLM cost, ~3s per pack: verifies release integrity, card byte budgets, core operator chain,
 * and negative probes (zero-initial, unconsumed header filter, missing dynamic candidates).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { extractTarGz } from '../relay-tar';
import { RELAY_EVAL_CASES } from './cases';
import { requireValue } from './require-value';

function firstHeaderProps(doc: Record<string, unknown>, label: string): Record<string, unknown> {
  const sections = doc.sections as Array<Record<string, unknown>>;
  const firstSection = requireValue(`${label} first section`, sections[0]);
  const components = firstSection.components as Array<Record<string, unknown>>;
  const header = requireValue(`${label} header component`, components[0]);
  return header.props as Record<string, unknown>;
}

export interface ScriptedProbeResult {
  name: string;
  passed: boolean;
  durationMs: number;
  detail: string;
}

export interface ScriptedPackReport {
  packLabel: string;
  packPath: string;
  releaseId: string;
  selfTestSummary: string;
  maxCardBytes: number;
  cardsOver20KB: string[];
  probes: ScriptedProbeResult[];
  allPassed: boolean;
  totalDurationMs: number;
}

const MCP_CARD_LIMIT_BYTES = 20 * 1024;

function runCli(
  cliPath: string,
  args: string[],
  inputObj?: Record<string, unknown>,
): {
  status: number;
  parsed: Record<string, unknown>;
  durationMs: number;
} {
  const start = Date.now();
  const payload =
    inputObj === undefined
      ? undefined
      : JSON.stringify({
          format: 'metriccanvas-mc-request/1',
          requestId: `scripted-${start}`,
          input: inputObj,
        });
  const proc = spawnSync(process.execPath, [cliPath, ...args], {
    input: payload,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const durationMs = Date.now() - start;
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse((proc.stdout || '').trim() || '{}') as Record<string, unknown>;
  } catch {
    parsed = { status: 'error', rawStdout: proc.stdout, rawStderr: proc.stderr };
  }
  return { status: proc.status ?? 1, parsed, durationMs };
}

function scanCardSizes(contentDir: string): { maxBytes: number; overLimit: string[] } {
  let maxBytes = 0;
  const overLimit: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith('.md')) {
        const size = statSync(abs).size;
        if (size > maxBytes) {
          maxBytes = size;
        }
        if (size > MCP_CARD_LIMIT_BYTES) {
          overLimit.push(`${relative(contentDir, abs)} (${size}B)`);
        }
      }
    }
  };
  walk(contentDir);
  return { maxBytes, overLimit };
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function extractWarningCodes(parsed: Record<string, unknown>): string[] {
  const data = (parsed.data ?? {}) as Record<string, unknown>;
  const warnings = asArray(data.warnings);
  const codes: string[] = [];
  for (const w of warnings) {
    if (w && typeof w === 'object' && typeof (w as Record<string, unknown>).code === 'string') {
      codes.push((w as Record<string, unknown>).code as string);
    }
  }
  return codes;
}

function extractErrorCodes(parsed: Record<string, unknown>): string[] {
  const data = (parsed.data ?? {}) as Record<string, unknown>;
  const errors = asArray(data.errors);
  const diagnostics = asArray(parsed.diagnostics);
  const codes: string[] = [];
  for (const item of [...errors, ...diagnostics]) {
    if (
      item &&
      typeof item === 'object' &&
      typeof (item as Record<string, unknown>).code === 'string'
    ) {
      codes.push((item as Record<string, unknown>).code as string);
    }
  }
  return codes;
}

function runLayoutLintProbe(
  cliPath: string,
  seedPage: Record<string, unknown>,
): ScriptedProbeResult {
  const layoutProbeDoc = structuredClone(seedPage) as Record<string, unknown>;
  const lpFilters = layoutProbeDoc.filters as Array<Record<string, unknown>>;
  lpFilters.push(
    {
      id: 'dim-a',
      label: '维度A',
      type: 'dimension',
      dimension: 'dim_a',
      display: 'select',
      options: [{ value: 'a', label: 'A' }],
    },
    {
      id: 'dim-b',
      label: '维度B',
      type: 'dimension',
      dimension: 'dim_b',
      display: 'select',
      options: [{ value: 'b', label: 'B' }],
    },
  );
  const lpSecs = layoutProbeDoc.sections as Array<Record<string, unknown>>;
  const lpHdr = firstHeaderProps(layoutProbeDoc, 'layoutProbeDoc');
  lpHdr.filterIds = ['period', 'dim-a', 'dim-b'];
  lpHdr.filterRows = [{ title: '筛选', filterIds: ['period', 'dim-a', 'dim-b'] }];
  lpSecs.push({
    id: 'bare-chart-sec',
    container: 'plain',
    components: [{ id: 'bare-bar', type: 'barChart', data: { main: 'office-detail' }, props: {} }],
  });
  const lpRes = runCli(cliPath, ['invoke', 'page.lint'], { document: layoutProbeDoc });
  const lpWarns = extractWarningCodes(lpRes.parsed);

  const badOrderDoc = structuredClone(seedPage) as Record<string, unknown>;
  (badOrderDoc.filters as Array<Record<string, unknown>>).push({
    id: 'key-only',
    label: '仅看重点国代',
    type: 'boolean',
    default: false,
  });
  const boHdr = firstHeaderProps(badOrderDoc, 'badOrderDoc');
  boHdr.filterIds = ['period', 'key-only'];
  const boRes = runCli(cliPath, ['invoke', 'page.lint'], { document: badOrderDoc });
  const boWarns = extractWarningCodes(boRes.parsed);
  return {
    name: 'page.lint header wrap, filter order, ambiguous selects & bare chart',
    passed:
      lpWarns.includes('IOC_HEADER_FILTER_ROWS_EMPTY_PRIMARY') &&
      lpWarns.includes('IOC_HEADER_AMBIGUOUS_SELECT_LABELS') &&
      lpWarns.includes('PLAIN_SECTION_BARE_CHART') &&
      boWarns.includes('IOC_HEADER_FILTER_ORDER_MISMATCH'),
    durationMs: lpRes.durationMs + boRes.durationMs,
    detail: `layout=${lpWarns.join(',') || 'none'} order=${boWarns.join(',') || 'none'}`,
  };
}

function findFieldByQueryName(
  doc: Record<string, unknown>,
  queryField: string,
): Record<string, unknown> | undefined {
  const sources = (doc.dataSources ?? {}) as Record<string, Record<string, unknown>>;
  for (const ds of Object.values(sources)) {
    const fields = (ds.fields ?? {}) as Record<string, Record<string, unknown>>;
    for (const field of Object.values(fields)) {
      if (field.queryField === queryField) {
        return field;
      }
    }
  }
  return undefined;
}

function isMoneyField(currency: 'CNY' | 'USD', field?: Record<string, unknown>): boolean {
  return field?.type === 'money' && field.currency === currency;
}

function isPlainNumberField(field?: Record<string, unknown>): boolean {
  return field?.type === 'number';
}

function runMoneySemanticsProbe(cliPath: string): ScriptedProbeResult {
  const cnyRes = runCli(cliPath, ['invoke', 'page.scaffold'], {
    archetype: 'overview',
    pageId: 'money-default-cny',
    title: '金额默认人民币探针',
    slots: {
      kpiStrip: [
        { type: 'metricCard', title: '签约金额', metric: '签约金额', yoyMetric: '签约金额同比' },
        { type: 'metricCard', title: '签约笔数', metric: '签约笔数' },
      ],
      tables: [
        {
          type: 'table',
          title: '区域明细',
          dims: ['地区部'],
          metrics: ['签约金额', '合同金额(万元)'],
        },
      ],
    },
  });
  const usdRes = runCli(cliPath, ['invoke', 'page.scaffold'], {
    archetype: 'overview',
    pageId: 'money-explicit-usd',
    title: '金额显式美元探针',
    currency: 'USD',
    slots: {
      kpiStrip: [{ type: 'metricCard', title: '合同金额', metric: '合同金额' }],
    },
  });
  const dsRes = runCli(cliPath, ['invoke', 'dataSource.build'], {
    dataSourceId: 'money-probe',
    dsl: {
      output_dims: ['区域'],
      output_metrics: ['签约金额', '合同金额(万元)'],
      filter: { dims: [], metrics: [] },
    },
  });
  const cnyDoc = ((cnyRes.parsed.data as Record<string, unknown> | undefined)?.document ??
    {}) as Record<string, unknown>;
  const usdDoc = ((usdRes.parsed.data as Record<string, unknown> | undefined)?.document ??
    {}) as Record<string, unknown>;
  const dsSources = ((dsRes.parsed.data as Record<string, unknown> | undefined)?.sources ??
    {}) as Record<string, Record<string, unknown>>;
  const cnyAmt = findFieldByQueryName(cnyDoc, '签约金额');
  const preScaled = findFieldByQueryName(cnyDoc, '合同金额(万元)');
  const usdAmt = findFieldByQueryName(usdDoc, '合同金额');
  const dsFields = Object.values(
    (dsSources['money-probe']?.fields ?? {}) as Record<string, Record<string, unknown>>,
  );
  const dsAmt = dsFields.find((f): boolean => f.queryField === '签约金额');
  const dsPreScaled = dsFields.find((f): boolean => f.queryField === '合同金额(万元)');
  const checks = [
    cnyRes.parsed.status === 'ok',
    usdRes.parsed.status === 'ok',
    dsRes.parsed.status === 'ok',
    isMoneyField('CNY', cnyAmt),
    isPlainNumberField(findFieldByQueryName(cnyDoc, '签约金额同比')),
    isPlainNumberField(findFieldByQueryName(cnyDoc, '签约笔数')),
    isPlainNumberField(preScaled),
    isMoneyField('USD', usdAmt),
    isMoneyField('CNY', dsAmt),
    isPlainNumberField(dsPreScaled),
  ];
  return {
    name: 'page.scaffold & dataSource.build page-currency money semantics',
    passed: checks.every(Boolean),
    durationMs: cnyRes.durationMs + usdRes.durationMs + dsRes.durationMs,
    detail: `cny=${String(cnyAmt?.type)}/${String(cnyAmt?.currency)} usd=${String(usdAmt?.type)}/${String(usdAmt?.currency)} prescaled=${String(preScaled?.type)} ds=${String(dsAmt?.type)}/${String(dsAmt?.currency)}`,
  };
}

function runOperatorProbes(cliPath: string): ScriptedProbeResult[] {
  const probes: ScriptedProbeResult[] = [];
  const editCase = requireValue('RELAY_EVAL_CASES[1]', RELAY_EVAL_CASES[1]);
  const seedPage = structuredClone(
    requireValue('RELAY_EVAL_CASES[1].seedPage', editCase.seedPage),
  ) as Record<string, unknown>;

  const idxRes = runCli(cliPath, ['invoke', 'content.read'], { topic: 'specs', key: 'index' });
  probes.push({
    name: 'content.read index fallback',
    passed: idxRes.parsed.status === 'ok',
    durationMs: idxRes.durationMs,
    detail: `status=${String(idxRes.parsed.status)}`,
  });

  const buildRes = runCli(cliPath, ['invoke', 'dataSource.build'], {
    dataSourceId: 'region-options',
    dsl: {
      output_dims: ['区域'],
      output_metrics: ['签约金额'],
      filter: { dims: [], metrics: [] },
    },
  });
  const builtSources = ((buildRes.parsed.data as Record<string, unknown> | undefined)?.sources ??
    {}) as Record<string, Record<string, unknown>>;
  const builtDs = builtSources['region-options'] ?? {};
  const builtSource = (builtDs.source ?? {}) as Record<string, unknown>;
  probes.push({
    name: 'dataSource.build zero-initial',
    passed:
      buildRes.parsed.status === 'ok' &&
      builtSource.type === 'query' &&
      builtSource.initial === undefined,
    durationMs: buildRes.durationMs,
    detail: `status=${String(buildRes.parsed.status)} hasInitial=${String(builtSource.initial !== undefined)}`,
  });

  const bindRes = runCli(cliPath, ['invoke', 'page.bind'], {
    document: seedPage,
    sources: builtSources,
  });
  const boundDoc = (bindRes.parsed.data as Record<string, unknown> | undefined)?.document;
  const valBound = runCli(cliPath, ['invoke', 'page.validate'], { document: boundDoc });
  const boundErrors = extractErrorCodes(valBound.parsed);
  probes.push({
    name: 'page.bind + page.validate roundtrip',
    passed:
      bindRes.parsed.status === 'ok' && valBound.parsed.status === 'ok' && boundErrors.length === 0,
    durationMs: bindRes.durationMs + valBound.durationMs,
    detail: `bind=${String(bindRes.parsed.status)} validateErrors=${boundErrors.length}`,
  });

  const initialProbeDoc = structuredClone(seedPage) as Record<string, unknown>;
  const dsMap = initialProbeDoc.dataSources as Record<string, Record<string, unknown>>;
  const kpiSummary = requireValue('kpi-summary dataSource', dsMap['kpi-summary']);
  (kpiSummary.source as Record<string, unknown>).initial = [{ 'signed-amount': 100 }];
  const initRes = runCli(cliPath, ['invoke', 'page.validate'], { document: initialProbeDoc });
  const initCodes = extractErrorCodes(initRes.parsed);
  probes.push({
    name: 'reject source.initial in dashboard',
    passed: initRes.parsed.status !== 'ok' || initCodes.length > 0,
    durationMs: initRes.durationMs,
    detail: `status=${String(initRes.parsed.status)} codes=${initCodes.join(',') || 'none'}`,
  });

  const deadFilterDoc = structuredClone(seedPage) as Record<string, unknown>;
  (deadFilterDoc.filters as unknown[]).push({
    id: 'ghost-dim',
    label: '幽灵维度',
    type: 'dimension',
    dimension: 'ghost_dim',
  });
  const headerProps = firstHeaderProps(deadFilterDoc, 'deadFilterDoc');
  headerProps.filterIds = ['period', 'ghost-dim'];
  const ghostRes = runCli(cliPath, ['invoke', 'page.lint'], { document: deadFilterDoc });
  const ghostWarns = extractWarningCodes(ghostRes.parsed);
  probes.push({
    name: 'page.lint unconsumed & candidate-less header filter',
    passed:
      ghostWarns.includes('IOC_HEADER_FILTER_NO_CONSUMER') &&
      ghostWarns.includes('IOC_HEADER_DIMENSION_NO_CANDIDATES'),
    durationMs: ghostRes.durationMs,
    detail: `warnings=${ghostWarns.join(',') || 'none'}`,
  });

  probes.push(runLayoutLintProbe(cliPath, seedPage));
  probes.push(runMoneySemanticsProbe(cliPath));

  return probes;
}

export function runScriptedEval(packLabel: string, packPath: string): ScriptedPackReport {
  const started = Date.now();
  const workDir = join(
    tmpdir(),
    `mc-relay-scripted-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  mkdirSync(workDir, { recursive: true });
  try {
    extractTarGz(readFileSync(packPath), workDir);
    const cliPath = join(workDir, 'mc-tools/cli.mjs');
    const cr = runCli(cliPath, ['check-release']);
    const st = runCli(cliPath, ['self-test']);
    const checks = asArray(st.parsed.checks);
    const passedChecks = checks.filter((c): boolean =>
      Boolean(c && typeof c === 'object' && (c as Record<string, unknown>).passed),
    ).length;
    const { maxBytes, overLimit } = scanCardSizes(join(workDir, 'mc-content'));
    const probes = runOperatorProbes(cliPath);
    const releaseOk = cr.parsed.status === 'ok';
    const selfTestOk = st.parsed.status === 'ok';
    const allPassed =
      releaseOk && selfTestOk && overLimit.length === 0 && probes.every((p): boolean => p.passed);
    return {
      packLabel,
      packPath,
      releaseId: String(cr.parsed.releaseId ?? 'unknown'),
      selfTestSummary: `${passedChecks}/${checks.length} passed`,
      maxCardBytes: maxBytes,
      cardsOver20KB: overLimit,
      probes,
      allPassed,
      totalDurationMs: Date.now() - started,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
