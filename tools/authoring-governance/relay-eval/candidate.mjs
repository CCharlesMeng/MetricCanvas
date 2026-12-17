import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { efficiencyPage, opportunityPage } from './controls.mjs';
import { check, compareEvaluations, evaluate, relayRun } from './evidence.ts';
import { auditPack, digest, installed } from './installed.mjs';
import { controls, faults, gradeFacts } from './ioc-observations.ts';
import { IOC_REAL_BENCHMARK, IOC_REAL_SOURCE_PAGES } from './ioc-real-suite.ts';
import { runGoals, scriptedTurn } from './opportunity.ts';
import { runPackModel } from './pack-model.mjs';
import { computeEfficiencyMetrics, scoreCaseOutput } from './score.ts';

function freeze() {
  const matrix = JSON.parse(
    readFileSync(new URL('../../authoring-e2e/ab_cases.json', import.meta.url)),
  ).dashboardControls;
  const paths = Object.values(IOC_REAL_SOURCE_PAGES);
  return IOC_REAL_BENCHMARK.map((caseDef, i) => {
    if (matrix.pairs[i][0] !== caseDef.id) {
      throw new Error('Control drift');
    }
    const path = paths[i];
    const page = JSON.parse(readFileSync(path, 'utf8'));
    return {
      path,
      page,
      caseDef,
      seed: digest(JSON.stringify(page)),
      caseHash: digest(JSON.stringify(caseDef)),
    };
  });
}

function prepare(item, index, negative) {
  const page = structuredClone(item.page);
  if (index === 3) {
    return opportunityPage(page, negative);
  }
  if (index === 4) {
    return efficiencyPage(item, negative);
  }
  if (index === 0 && negative) {
    page.sections.pop();
  }
  if (index === 1 && negative) {
    page.sections.pop();
  }
  if (index === 2) {
    for (const f of page.filters) {
      if (f.type === 'dimension' && !f.hierarchy) {
        f.options = [{ label: '示例', value: 'sample' }];
      }
    }
    for (const ds of Object.values(page.dataSources)) {
      delete ds.source.initial;
    }
    if (!negative) {
      delete page.filters.find((f) => f.id === 'mtime').visible;
      page.sections[0].components[0].props.filterIds.splice(1, 0, 'mtime');
    }
  }
  return page;
}

function scoreOutput(pack, caseDef, pageDoc, label) {
  const start = performance.now();
  const validation = pack.invoke('page.validate', { document: pageDoc });
  const lint = pack.invoke('page.lint', { document: pageDoc });
  const errors = validation.data?.errors ?? validation.diagnostics;
  const warnings = lint.data?.warnings ?? lint.diagnostics;
  const codes = (items) => items.map((e) => e.code ?? e.type ?? 'unclassified');
  const efficiency = {
    ...computeEfficiencyMetrics([], (performance.now() - start) / 1000),
    totalToolCalls: 2,
  };
  return scoreCaseOutput({
    caseDef,
    pageDoc,
    packLabel: label,
    efficiency,
    validation: {
      valid: validation.status === 'ok',
      errorCount: errors.length,
      errorCodes: codes(errors),
      warningCount: warnings.length,
      warningCodes: codes(warnings),
    },
  });
}

function arm(pack, items, label, negative, output) {
  const releaseId = pack.identity.profiles.dashboard.releaseId;
  const batchId = label + (negative ? '-negative' : '-control');
  const runs = items.map((item, i) => {
    const page = prepare(item, i, negative);
    const path = join(output, `${batchId}-${item.caseDef.id}.json`);
    writeFileSync(path, JSON.stringify(page, null, 2), { flag: 'wx' });
    const result = scoreOutput(pack, item.caseDef, page, label);
    const reference = controls[i];
    const synthetic = negative ? { ...reference, ...faults[i] } : reference;
    const calibration = gradeFacts(item.caseDef.id, reference, synthetic, `synthetic/${batchId}`);
    const run = relayRun(result, 1);
    const unverified = gradeFacts(item.caseDef.id, reference, {}, '');
    return {
      ...run,
      checks: [
        ...run.checks,
        check('packLint', 'visual', result.quality.warningCount === 0, 'quality.warningCodes'),
        ...unverified,
      ],
      consumer: pack.identity.profiles.dashboard.executable,
      calibration,
      quality: result.quality,
      path,
      sha256: digest(readFileSync(path)),
    };
  });
  const plan = {
    batchId,
    source: 'installed-script',
    model: 'script',
    caseIds: items.map((i) => i.caseDef.id),
    releaseId,
    repeats: 3,
    contextHash: digest(JSON.stringify(items.map((i) => [i.caseHash, i.seed]))),
    softRequired: ['analysis', 'visual'],
  };
  return evaluate(plan, runs);
}

export async function candidate(before, after, output, baseline) {
  const items = freeze();
  if (baseline) {
    const frozen = JSON.parse(readFileSync(baseline));
    if (
      frozen.length !== items.length ||
      items.some((v, i) => v.caseHash !== frozen[i].caseHash || v.seed !== frozen[i].seed)
    ) {
      throw new Error('Frozen input drift');
    }
  }
  mkdirSync(output, { recursive: true });
  const result = {
    suite: 'ioc-real-v2',
    inputs: items.map(({ caseHash, seed, path }) => ({ caseHash, seed, path })),
    arms: [],
    naturalPrompts: items
      .slice(0, 4)
      .map((i) => i.caseDef.userPrompt.replace(/^高码页面创建，?/, '')),
    model: await Promise.all(items.map((i) => runPackModel(after, i.caseDef))),
    browser: 'external evidence required',
    relay: 'not-run',
    goals: {
      direct: runGoals(),
      repair: runGoals((s, p) => (p.includes('500') ? { minimum: 500 } : scriptedTurn(s, p))),
    },
  };
  for (const [label, pack, other] of [
    ['before', before, after],
    ['candidate', after, before],
  ]) {
    const audit = auditPack(pack, other);
    const control = arm(pack, items, label, false, output);
    const negative = arm(pack, items, label, true, output);
    result.arms.push({ label, audit, control, negative });
  }
  const [a, b] = result.arms;
  result.difference = compareEvaluations(a.control, b.control);
  result.negativeCaught =
    b.negative.runs.length === items.length &&
    b.negative.runs.every((r) => r.failed.some((id) => id !== 'packLint'));
  result.next = b.audit.ok
    ? 'Review fixture failures and collect independent model and interaction evidence'
    : 'Review entry failures';
  result.recommendation = isCandidateReadyForEvidence(a, b, result.negativeCaught)
    ? 'collect-evidence'
    : 'repair';
  writeFileSync(join(output, 'candidate.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
  return result;
}

function isCandidateReadyForEvidence(a, b, negativeCaught) {
  if (!b.audit.ok || !a.audit.ok) {
    return false;
  }
  return !b.control.failed && Boolean(negativeCaught);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [oldPack, oldInstall, newPack, newInstall, output, baseline] = process.argv.slice(2);
  const report = await candidate(
    installed(oldPack, oldInstall),
    installed(newPack, newInstall),
    output,
    baseline,
  );
  process.stdout.write(`${report.recommendation} ${JSON.stringify(report.difference)}\n`);
}
