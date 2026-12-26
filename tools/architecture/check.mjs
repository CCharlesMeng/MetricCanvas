import { dependencyGraph } from './imports.mjs';
import { additions, architectureSnapshot, violationsAgainst } from './ratchet.mjs';
import { committedTree, workingTree } from './source-tree.mjs';

const baseRef = process.env.METRICCANVAS_ARCHITECTURE_BASE ?? 'HEAD';
const base = architectureSnapshot(dependencyGraph(committedTree(baseRef)));
const dependencies = dependencyGraph(workingTree());
const { graph, typeReferences } = dependencies;
const candidate = architectureSnapshot(dependencies);
const current = violationsAgainst(candidate, base);
const added = additions(current, base.strict);
process.stdout.write(
  `${[
    `Architecture vs ${baseRef}: ${graph.size} source modules,`,
    `${candidate.modules} authoring modules, authoring → page private imports ${base.privateImports.size} → ${candidate.privateImports.size},`,
    `${typeReferences} type references, ${current.size} existing or new findings,`,
    `${added.length} added, ${additions(base.strict, current).length} removed.`,
  ].join(' ')}\n`,
);
const display = process.argv.includes('--list') || current.size > 0 ? [...current.values()] : added;
for (const { rule, path } of display) {
  process.stdout.write(`${rule}: ${path.join(' -> ')}\n`);
}
process.exitCode = Number(current.size > 0);
