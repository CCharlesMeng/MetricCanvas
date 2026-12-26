import { isBuiltin } from 'node:module';
import { layerOf, layerRelativePath } from './source-tree.mjs';

// The UI composes the layers. Rules below constrain the direction from their consumers.
const allowedLayers = new Map([
  ['authoring', ['authoring', 'page']],
  ['page', ['page']],
  ['ui', ['ui']],
  ['data-execution', ['data-execution', 'page']],
  ['runtime', ['runtime', 'data-execution', 'page']],
  ['data-gateway', ['data-gateway', 'runtime', 'data-execution', 'page']],
  ['widgets', ['widgets', 'ui', 'page', 'data-execution']],
  ['runtime-ui', ['runtime-ui', 'runtime', 'widgets', 'ui', 'data-execution', 'page']],
  [
    'application-runtime',
    ['application-runtime', 'data-gateway', 'runtime', 'data-execution', 'page'],
  ],
  [
    'metric-canvas',
    ['metric-canvas', 'runtime-ui', 'runtime', 'widgets', 'ui', 'data-execution', 'page'],
  ],
  [
    'embed',
    ['embed', 'runtime-ui', 'runtime', 'data-gateway', 'widgets', 'ui', 'data-execution', 'page'],
  ],
  [
    'platform',
    [
      'platform',
      'application-runtime',
      'metric-canvas',
      'runtime-ui',
      'runtime',
      'data-gateway',
      'widgets',
      'ui',
      'data-execution',
      'page',
    ],
  ],
  [
    'playground',
    [
      'playground',
      'application-runtime',
      'runtime-ui',
      'runtime',
      'data-gateway',
      'widgets',
      'ui',
      'data-execution',
      'page',
    ],
  ],
]);
const pureLogicLayers = new Set([
  'authoring',
  'page',
  'data-execution',
  'runtime',
  'data-gateway',
  'application-runtime',
]);
const declaredEntries = new Map([
  ['page', new Set(['index.ts', 'internal.ts'])],
  ['data-execution', new Set(['index.ts', 'runtime.ts', 'dqe/index.ts', 'dqe.ts', 'node.ts'])],
  ['ui', new Set(['index.ts'])],
  ['embed', new Set(['index.ts', 'types.ts'])],
  ['metric-canvas', new Set(['index.ts', 'types.ts'])],
  ['application-runtime', new Set(['runtime-config.ts'])],
  ['runtime', new Set(['index.ts', 'internal.ts'])],
  ['widgets', new Set(['index.ts', 'internal.ts', 'internal-skeleton.ts', 'internal-summary.ts'])],
  ['data-gateway', new Set(['index.ts'])],
  [
    'runtime-ui',
    new Set([
      'index.ts',
      'types.ts',
      'composition.ts',
      'inspector.ts',
      'browser-drill-return.ts',
      'ai-summary/adapters/yunbao-assistant.ts',
    ]),
  ],
]);
const publicEntriesForbiddingPageInternal = new Set([
  'packages/embed/src/index.ts',
  'packages/embed/src/types.ts',
  'packages/engine/runtime/src/index.ts',
  'packages/engine/widgets/src/index.ts',
  'packages/engine/runtime-ui/src/index.ts',
  'packages/engine/runtime-ui/src/types.ts',
  'packages/engine/runtime-ui/src/composition.ts',
  'packages/engine/runtime-ui/src/inspector.ts',
  'packages/engine/runtime-ui/src/browser-drill-return.ts',
  'packages/engine/runtime-ui/src/ai-summary/adapters/yunbao-assistant.ts',
  'packages/engine/data-gateway/src/index.ts',
]);
const pageInternalTargets = new Set([
  'packages/page/src/internal.ts',
  'npm:@metriccanvas/page/internal',
]);
const presentationPackages =
  /^npm:(?:svelte|echarts|exceljs|write-excel-file|html2canvas|jspdf)(?:\/|$)/;

function forbidden(origin, allowed, file) {
  if (file.startsWith('npm:@metriccanvas/')) {
    return true;
  }
  if (file.startsWith('npm:')) {
    return (
      (origin === 'page' && isBuiltin(file.slice(4))) ||
      (pureLogicLayers.has(origin) && presentationPackages.test(file))
    );
  }
  const targetLayer = layerOf(file);
  if (targetLayer === 'outside' && (origin === 'platform' || origin === 'playground')) {
    return false;
  }
  return !allowed.includes(targetLayer);
}

function addEdge(graph, from, to) {
  if (!graph.has(from)) {
    graph.set(from, new Set());
  }
  graph.get(from).add(to);
}

function reverse(graph) {
  const reversed = new Map();
  for (const [from, targets] of graph) {
    for (const to of targets) {
      addEdge(reversed, to, from);
    }
  }
  return reversed;
}

// Each parent map also provides a shortest diagnostic path.
function visit(graph, roots, stop = () => false) {
  const queue = [...roots];
  const parents = new Map(queue.map((root) => [root, null]));
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i];
    if (stop(from)) {
      continue;
    }
    for (const to of graph.get(from) ?? []) {
      if (parents.has(to)) {
        continue;
      }
      parents.set(to, from);
      queue.push(to);
    }
  }
  return parents;
}

function pathBack(parents, from) {
  const path = [];
  for (let file = from; file !== null; file = parents.get(file)) {
    path.push(file);
  }
  return path;
}

function cycleEdges(graph, reversed, findings) {
  for (const start of graph.keys()) {
    const incoming = reversed.get(start);
    if (!incoming) {
      continue;
    }
    const reached = visit(graph, [start]);
    for (const from of incoming) {
      if (!reached.has(from)) {
        continue;
      }
      const witness = [from, ...pathBack(reached, from).reverse()];
      findings.set(JSON.stringify(['cycle', from, start]), { rule: 'cycle', path: witness });
    }
  }
}

// Record every edge on a forbidden route, including a new detour to a previously reachable destination.
function boundaryEdges(graph, origin, allowed, findings) {
  const denied = (file) => forbidden(origin, allowed, file);
  const roots = [...graph.keys()].filter((file) => layerOf(file) === origin);
  const parents = visit(graph, roots, denied);
  const accessible = new Map([...graph].filter(([file]) => parents.has(file) && !denied(file)));
  const reversed = reverse(accessible);
  for (const target of parents.keys()) {
    if (!denied(target)) {
      continue;
    }
    const towardsTarget = visit(reversed, [target]);
    for (const to of towardsTarget.keys()) {
      for (const from of reversed.get(to) ?? []) {
        const key = JSON.stringify([origin, target, from, to]);
        const witness = [...pathBack(parents, from).reverse(), ...pathBack(towardsTarget, to)];
        findings.set(key, { rule: `${origin} boundary`, path: witness });
      }
    }
  }
}

function deepImportEdges(allImports, findings) {
  for (const [from, targets] of allImports) {
    const origin = layerOf(from);
    if (origin === 'outside') {
      continue;
    }
    for (const to of targets) {
      if (to.startsWith('npm:')) {
        continue;
      }
      const target = layerRelativePath(to);
      if (!target || target.layer === origin) {
        continue;
      }
      if (origin === 'authoring' && target.layer === 'page' && target.relative === 'internal-edit.ts') {
        continue;
      }
      if (declaredEntries.get(target.layer)?.has(target.relative)) {
        continue;
      }
      findings.set(JSON.stringify(['deep import', from, to]), {
        rule: 'deep import',
        path: [from, to],
      });
    }
  }
}

function publicInternalLeakEdges(allImports, findings) {
  for (const from of publicEntriesForbiddingPageInternal) {
    for (const to of allImports.get(from) ?? []) {
      if (!pageInternalTargets.has(to)) {
        continue;
      }
      findings.set(JSON.stringify(['public internal leak', from, to]), {
        rule: 'public internal leak',
        path: [from, to],
      });
    }
  }
}

export function findingsFor(graph, allImports = graph) {
  const findings = new Map();
  cycleEdges(graph, reverse(graph), findings);
  for (const [origin, allowed] of allowedLayers) {
    boundaryEdges(allImports, origin, allowed, findings);
  }
  deepImportEdges(allImports, findings);
  publicInternalLeakEdges(allImports, findings);
  return findings;
}

export function additions(current, base) {
  return [...current].filter(([key]) => !base.has(key)).map(([, finding]) => finding);
}

// Keep the legacy authoring → page pairs separate from every zero-tolerance rule.
export function architectureSnapshot({ graph, allImports }) {
  const modules = [...graph.keys()].filter((file) => layerOf(file) === 'authoring').length;
  if (modules === 0) {
    throw Error('Missing authoring source modules under metriccanvas-authoring/core/');
  }
  const strict = findingsFor(graph, allImports);
  const privateImports = new Map();
  for (const [key, finding] of strict) {
    const [from, to] = finding.path;
    if (finding.rule === 'deep import' && layerOf(from) === 'authoring' && layerOf(to) === 'page') {
      privateImports.set(key, { ...finding, runtime: graph.get(from).has(to) });
      strict.delete(key);
    }
  }
  return { modules, strict, privateImports };
}

export function violationsAgainst(candidate, base) {
  const violations = new Map(candidate.strict);
  for (const [key, finding] of candidate.privateImports) {
    const previous = base.privateImports.get(key);
    if (!previous || (finding.runtime && !previous.runtime)) {
      violations.set(key, finding);
    }
  }
  return violations;
}
