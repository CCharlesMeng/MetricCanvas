import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildAuthoringOutputs } from './authoring-contracts/authoring-outputs';
import {
  assertCurrent,
  materializeAndVerify,
  writeOutputs,
} from './authoring-contracts/locks-and-drift';
import { buildInterfaceOutputs, buildProductOutputs } from './authoring-contracts/product-outputs';
import { buildContractLock, repoRoot } from './authoring-contracts/shared';
import { exportRelayReference } from './export-relay-reference';
import { getLocalBuildCacheStats } from './local-authoring/local-authoring-build-cache';
import { getKnowledgeCacheStats } from './local-authoring/local-authoring-generation-cache';
import { getOutputSyncStats } from './local-authoring/local-authoring-output-sync';
import { mcContentOutputs } from './mc-content/mc-content.ts';

const checkOnly = process.argv.includes('--check');
const verifyAll = process.argv.includes('--verify-all');
if (process.argv.includes('--no-cache')) process.env.METRICCANVAS_LOCAL_BUILD_CACHE = '0';

async function writeGenerationReport(destination: string, generationStarted: number): Promise<void> {
  await mkdir(path.dirname(path.resolve(destination)), { recursive: true });
  await writeFile(
    destination,
    JSON.stringify(
      {
        mode: checkOnly ? 'check' : 'write',
        elapsedMs: performance.now() - generationStarted,
        cacheEnabled: process.env.METRICCANVAS_LOCAL_BUILD_CACHE !== '0',
        outputs: getOutputSyncStats(),
        knowledge: getKnowledgeCacheStats(),
        builds: getLocalBuildCacheStats(),
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
}

async function writeRelayReference(output: string): Promise<void> {
  const relayConfig = JSON.parse(
    await readFile(path.join(repoRoot, 'tools/relay-reference/release-config.json'), 'utf8'),
  ) as { releaseVersion: string; interfaceVersion: string; pythonOperations: string[] };
  const releaseOption = process.argv.indexOf('--relay-release-version');
  const releaseVersion =
    releaseOption >= 0 ? process.argv[releaseOption + 1] : relayConfig.releaseVersion;
  if (!releaseVersion) throw new Error('Missing --relay-release-version value');
  const modules = process.argv.flatMap((value, index) =>
    value === '--relay-python-operations' ? [process.argv[index + 1]!] : [],
  );
  const interfaceOption = process.argv.indexOf('--relay-interface-version');
  const interfaceVersion =
    interfaceOption >= 0 ? process.argv[interfaceOption + 1] : relayConfig.interfaceVersion;
  if (!interfaceVersion) throw new Error('Missing --relay-interface-version value');
  await exportRelayReference(
    repoRoot,
    output,
    releaseVersion,
    modules.length ? modules : relayConfig.pythonOperations,
    interfaceVersion,
  );
}

const generationStarted = performance.now();
const productOutputs = await buildProductOutputs();
const authoringOutputs = await buildAuthoringOutputs();
const interfaceOutputs = await buildInterfaceOutputs();

if (verifyAll) {
  await materializeAndVerify(productOutputs, authoringOutputs, interfaceOutputs);
  console.log(
    `verified authoring contracts, locks and MC coverage (${productOutputs.size} product, ${authoringOutputs.size} authoring, ${interfaceOutputs.size} interface files)`,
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

const relayOption = process.argv.indexOf('--relay-reference-output');
if (relayOption >= 0) {
  const output = process.argv[relayOption + 1];
  if (!output || checkOnly) {
    throw new Error('--relay-reference-output requires a new output directory and write mode');
  }
  await writeRelayReference(output);
}
