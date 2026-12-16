import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildAuthoringOutputs } from './authoring-contracts/authoring-outputs';
import {
  assertCurrent,
  materializeAndVerify,
  writeOutputs,
} from './authoring-contracts/locks-and-drift';
import { buildInterfaceOutputs, buildProductOutputs } from './authoring-contracts/product-outputs';
import { buildContractLock, repoRoot } from './authoring-contracts/shared';
import { getLocalBuildCacheStats } from './local-authoring/local-authoring-build-cache';
import { getKnowledgeCacheStats } from './local-authoring/local-authoring-generation-cache';
import { getOutputSyncStats } from './local-authoring/local-authoring-output-sync';
import { mcContentOutputs } from './mc-content/mc-content.ts';

const checkOnly = process.argv.includes('--check');
const verifyAll = process.argv.includes('--verify-all');
if (process.argv.includes('--no-cache')) {
  process.env.METRICCANVAS_LOCAL_BUILD_CACHE = '0';
}

async function writeGenerationReport(
  destination: string,
  startedAt: number,
): Promise<void> {
  await mkdir(path.dirname(path.resolve(destination)), { recursive: true });
  await writeFile(
    destination,
    `${JSON.stringify(
      {
        mode: checkOnly ? 'check' : 'write',
        elapsedMs: performance.now() - startedAt,
        cacheEnabled: process.env.METRICCANVAS_LOCAL_BUILD_CACHE !== '0',
        outputs: getOutputSyncStats(),
        knowledge: getKnowledgeCacheStats(),
        builds: getLocalBuildCacheStats(),
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

const generationStarted = performance.now();
const productOutputs = await buildProductOutputs();
const authoringOutputs = await buildAuthoringOutputs();
const interfaceOutputs = await buildInterfaceOutputs();

if (verifyAll) {
  await materializeAndVerify(productOutputs, authoringOutputs, interfaceOutputs);
  console.log(
    [
      `verified authoring contracts, locks and MC coverage (${productOutputs.size} product,`,
      `${authoringOutputs.size} authoring, ${interfaceOutputs.size} interface files)`,
    ].join(' '),
  );
} else if (process.argv.includes('--mc-coverage')) {
  await mcContentOutputs(repoRoot, {
    product: productOutputs,
    authoring: authoringOutputs,
    lock: buildContractLock(productOutputs, authoringOutputs),
  });
  console.log('MC source coverage current');
} else if (checkOnly) {
  await assertCurrent(productOutputs, authoringOutputs, interfaceOutputs);
} else {
  await writeOutputs(productOutputs, authoringOutputs, interfaceOutputs);
}

if (!process.argv.includes('--mc-coverage') && !verifyAll) {
  console.log(
    checkOnly
      ? `authoring contract export current (${productOutputs.size} product, ${authoringOutputs.size} authoring, ${interfaceOutputs.size} interface files)`
      : `exported authoring contracts (${productOutputs.size} product, ${authoringOutputs.size} authoring, ${interfaceOutputs.size} interface files)`,
  );
}

const reportOption = process.argv.indexOf('--generation-report');
if (reportOption >= 0) {
  const destination = process.argv[reportOption + 1];
  if (!destination || destination.startsWith('--')) {
    throw new Error('--generation-report requires a local file');
  }
  await writeGenerationReport(destination, generationStarted);
}
