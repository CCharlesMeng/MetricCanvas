import { dependencyGraph } from './imports.mjs';
import { additions, findingsFor } from './ratchet.mjs';
import { committedTree, workingTree } from './source-tree.mjs';

const baseRef = process.env.METRICCANVAS_ARCHITECTURE_BASE ?? 'HEAD';
const baseGraph = dependencyGraph(committedTree(baseRef));
const base = findingsFor(baseGraph.graph, baseGraph.allImports);
const { graph, allImports, typeReferences } = dependencyGraph(workingTree());
const current = findingsFor(graph, allImports);
const added = additions(current, base);
process.stdout.write(
  `${[
    `Architecture vs ${baseRef}: ${graph.size} source modules,`,
    `${typeReferences} type references, ${current.size} existing or new findings,`,
    `${added.length} added, ${additions(base, current).length} removed.`,
  ].join(' ')}\n`,
);
const display = process.argv.includes('--list') || current.size > 0 ? [...current.values()] : added;
for (const { rule, path } of display) {
  process.stdout.write(`${rule}: ${path.join(' -> ')}\n`);
}
process.exitCode = Number(current.size > 0);
