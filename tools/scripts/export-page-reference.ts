import path from 'node:path';
import { buildProductOutputs } from './authoring-contracts/product-outputs';
import { productContractRoot } from './authoring-contracts/shared';
import { syncGeneratedTree } from './local-authoring/local-authoring-output-sync';

/**
 * Materialize only the page reference subtree (pure TypeScript, no Python).
 * Bytes equal the same files written by `pnpm authoring:materialize`.
 */
const prefix = 'page/reference/';
const reference = new Map(
  [...(await buildProductOutputs())]
    .filter(([file]): boolean => file.startsWith(prefix))
    .map(([file, content]): [string, string] => [file.slice(prefix.length), content]),
);
await syncGeneratedTree(path.join(productContractRoot, 'page/reference'), reference);
process.stdout.write(`exported page reference (${reference.size} files)\n`);
