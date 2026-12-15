import { requiredOutput } from './output-map';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { versionPolicy } from '../../../packages/page/src/internal.ts';
import {
  syncGeneratedTree,
  writeChangedFile,
} from '../local-authoring/local-authoring-output-sync';
import { localValidatorOutputs } from '../local-authoring/local-authoring-projection.ts';
import {
  buildMcContentBundle,
  type McContentBuildResult,
  mcContentOutputs,
  mcPlatformFacts,
} from '../mc-content/mc-content.ts';
import {
  buildAuthoringMirrorsLock,
  MIRROR_LOCK_FILE,
  selectSubtree,
} from './authoring-mirror-lock';
import { bundleLockOutputs } from './bundle-lock';
import {
  authoringContractRoot,
  buildContractLock,
  bundleRoot,
  listFiles,
  listFilesIfPresent,
  type OutputMap,
  productContractRoot,
  productContractVersion,
  repoRoot,
  sha256,
  snapshotRoot,
} from './shared';
import {
  buildSkillProjections,
  generatedSkillTrees,
  type SkillProjection,
  writeMcContent,
  writeSkillGenerated,
} from './skill-projections';

const localOnlyDirectories = new Set([
  '.venv',
  'venv',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  'dist',
]);

function isBundleArtifact(file: string, internalRoot: string): boolean {
  return (
    file !== 'bundle.lock.json' &&
    !file.startsWith('bundle-locks/') &&
    !file.startsWith(internalRoot + '/') &&
    !file.startsWith('test-harness/model-evals/local-runs/') &&
    !file.includes('__pycache__') &&
    !file.endsWith('.pyc') &&
    !file.split('/').some((segment): boolean => localOnlyDirectories.has(segment))
  );
}

async function buildBundleLock(): Promise<OutputMap> {
  const bundle = JSON.parse(await readFile(path.join(bundleRoot, 'bundle.json'), 'utf8')) as {
    bundleVersion: string;
  };
  // 构建产物不能进入源 Bundle 的锁，否则 ZIP 包含锁文件后会形成自引用，导致每次打包都漂移。
  const ownership = JSON.parse(await readFile(path.join(bundleRoot, 'ownership.json'), 'utf8')) as {
    internalRoot: string;
  };
  if (ownership.internalRoot !== 'tool/metriccanvas_authoring/adapters') {
    throw new Error('Unsupported adapter ownership');
  }
  const artifactPaths = (await listFiles(bundleRoot)).filter((file): boolean =>
    isBundleArtifact(file, ownership.internalRoot),
  );
  const artifacts = await Promise.all(
    artifactPaths.map(async (file): Promise<{ file: string; sha256: string }> => ({
      file,
      sha256: sha256(await readFile(path.join(bundleRoot, file))),
    })),
  );
  return bundleLockOutputs(
    { bundleVersion: bundle.bundleVersion, pageSchemaVersion: versionPolicy.current },
    artifacts,
  );
}

async function bundleLockReader(): Promise<string> {
  return readFile(path.join(bundleRoot, 'tool/metriccanvas_authoring/bundle_lock.py'), 'utf8');
}

async function writeBundleLocks(): Promise<void> {
  await writeChangedFile(path.join(bundleRoot, 'scripts/bundle_lock.py'), await bundleLockReader());
  const locks = await buildBundleLock();
  await syncGeneratedTree(
    path.join(bundleRoot, 'bundle-locks'),
    new Map(
      [...locks]
        .filter(([file]): boolean => file.startsWith('bundle-locks/'))
        .map(([file, text]): [string, string] => [file.slice('bundle-locks/'.length), text]),
    ),
  );
  await writeChangedFile(path.join(bundleRoot, 'bundle.lock.json'), requiredOutput(locks, 'bundle.lock.json'));
}

function buildMirrorLock(
  productOutputs: OutputMap,
  skills: ReadonlyArray<{ directory: string; outputs: OutputMap }>,
  mcOutputs: OutputMap,
): string {
  const pageBuilder = skills.find((skill): boolean => skill.directory === 'skill/metriccanvas-page-builder');
  return buildAuthoringMirrorsLock(
    { productContractVersion, pageSchemaVersion: versionPolicy.current },
    {
      'contracts/metriccanvas/page/conformance': selectSubtree(productOutputs, 'page/conformance/'),
      'contracts/metriccanvas/page/reference': selectSubtree(productOutputs, 'page/reference/'),
      'metriccanvas-authoring/contract-snapshot': productOutputs,
      'metriccanvas-authoring/mc-content': mcOutputs,
      'metriccanvas-authoring/skill/metriccanvas-page-builder/references/page-metadata':
        pageBuilder?.outputs ?? new Map(),
    },
  );
}

interface MaterializedArtifacts {
  skills: SkillProjection[];
  mcBundle: McContentBuildResult;
  platformFacts: OutputMap;
  bridgeOutputs: OutputMap;
}

async function materializeArtifacts(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
): Promise<MaterializedArtifacts> {
  const skills = await buildSkillProjections(productOutputs);
  const mcBundle = await buildMcContentBundle(repoRoot, {
    product: productOutputs,
    authoring: authoringOutputs,
    lock: buildContractLock(productOutputs, authoringOutputs),
  });
  const platformFacts = await mcPlatformFacts(repoRoot);
  const bridgeOutputs = await localValidatorOutputs(
    repoRoot,
    'tools/scripts/page-validation-bridge.ts',
    'scripts/page-validation-bridge.mjs',
  );
  await syncGeneratedTree(productContractRoot, new Map([...productOutputs, ...interfaceOutputs]));
  await syncGeneratedTree(snapshotRoot, productOutputs);
  for (const skill of skills) {
    await syncGeneratedTree(
      path.join(bundleRoot, skill.directory, 'references/page-metadata'),
      skill.outputs,
    );
    if (skill.generated) {
      await writeSkillGenerated(path.join(bundleRoot, skill.directory), skill.generated);
    }
  }
  await syncGeneratedTree(
    path.join(authoringContractRoot, 'exported'),
    new Map(
      [...authoringOutputs]
        .filter(([file]): boolean => file.startsWith('exported/'))
        .map(([file, text]): [string, string] => [file.slice('exported/'.length), text]),
    ),
  );
  for (const [relativePath, content] of authoringOutputs) {
    if (relativePath.startsWith('exported/')) {
      continue;
    }
    const target = path.join(authoringContractRoot, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeChangedFile(target, content);
  }
  await writeChangedFile(
    path.join(bundleRoot, 'contract-lock.json'),
    buildContractLock(productOutputs, authoringOutputs),
  );
  for (const [relative, content] of bridgeOutputs) {
    const target = path.join(
      bundleRoot,
      relative === 'scripts/THIRD-PARTY-LICENSES.md'
        ? 'scripts/PAGE-VALIDATOR-LICENSES.md'
        : relative,
    );
    await writeChangedFile(target, content);
  }
  await writeMcContent(mcBundle.outputs, platformFacts);
  await writeBundleLocks();
  await writeChangedFile(
    path.join(repoRoot, MIRROR_LOCK_FILE),
    buildMirrorLock(productOutputs, skills, mcBundle.outputs),
  );
  return { skills, mcBundle, platformFacts, bridgeOutputs };
}

/** Materialize contracts, mirrors, Skill projections, MC content, and locks. */
export async function writeOutputs(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
): Promise<void> {
  await materializeArtifacts(productOutputs, authoringOutputs, interfaceOutputs);
}

async function collectFileDrift(
  target: string,
  expected: string,
  label: string,
  drift: string[],
): Promise<void> {
  let actual: string;
  try {
    actual = await readFile(target, 'utf8');
  } catch {
    drift.push(`${label}: missing`);
    return;
  }
  if (actual !== expected) {
    drift.push(`${label}: stale`);
  }
}

async function collectTreeDrift(
  root: string,
  outputs: OutputMap,
  label: string,
  drift: string[],
): Promise<void> {
  for (const [relativePath, expected] of outputs) {
    await collectFileDrift(
      path.join(root, relativePath),
      expected,
      `${label}/${relativePath}`,
      drift,
    );
  }
  const expectedFiles = new Set(outputs.keys());
  for (const file of await listFilesIfPresent(root)) {
    if (label === 'mc-content' && file.split('/').includes('__pycache__')) {
      continue;
    }
    if (!expectedFiles.has(file)) {
      drift.push(`${label}/${file}: unexpected`);
    }
  }
}

async function collectBundleLockDrift(drift: string[]): Promise<void> {
  await collectFileDrift(
    path.join(bundleRoot, 'scripts/bundle_lock.py'),
    await bundleLockReader(),
    'metriccanvas-authoring/scripts/bundle_lock.py',
    drift,
  );
  const outputs = await buildBundleLock();
  for (const [file, content] of outputs) {
    await collectFileDrift(
      path.join(bundleRoot, file),
      content,
      'metriccanvas-authoring/' + file,
      drift,
    );
  }
  for (const file of await listFilesIfPresent(path.join(bundleRoot, 'bundle-locks'))) {
    if (!outputs.has('bundle-locks/' + file)) {
      drift.push('metriccanvas-authoring/bundle-locks/' + file + ': unexpected');
    }
  }
}

async function collectMcContentDrift(
  drift: string[],
  product: OutputMap,
  authoring: OutputMap,
  precomputed?: { mcOutputs: OutputMap; platformFacts: OutputMap },
): Promise<OutputMap | undefined> {
  try {
    const outputs =
      precomputed?.mcOutputs ??
      (await mcContentOutputs(repoRoot, {
        product,
        authoring,
        lock: buildContractLock(product, authoring),
      }));
    const platformFacts = precomputed?.platformFacts ?? (await mcPlatformFacts(repoRoot));
    await collectTreeDrift(path.join(bundleRoot, 'mc-content'), outputs, 'mc-content', drift);
    for (const [file, text] of platformFacts) {
      await collectFileDrift(
        path.join(bundleRoot, 'skill/metriccanvas-platform-authoring', file),
        text,
        `skill/metriccanvas-platform-authoring/${file}`,
        drift,
      );
    }
    return outputs;
  } catch (error) {
    drift.push(`mc-content: ${String(error)}`);
    return undefined;
  }
}

async function collectMirrorLockDrift(
  productOutputs: OutputMap,
  skills: ReadonlyArray<{ directory: string; outputs: OutputMap }>,
  mcOutputs: OutputMap | undefined,
  drift: string[],
): Promise<void> {
  if (!mcOutputs) {
    return;
  }
  await collectFileDrift(
    path.join(repoRoot, MIRROR_LOCK_FILE),
    buildMirrorLock(productOutputs, skills, mcOutputs),
    MIRROR_LOCK_FILE,
    drift,
  );
}

async function assertContractVersions(drift: string[]): Promise<void> {
  for (const file of [
    'contracts/metriccanvas/manifest.json',
    'metriccanvas-authoring/contract-snapshot/manifest.json',
    'metriccanvas-authoring/contract-lock.json',
  ]) {
    const actual = JSON.parse(await readFile(path.join(repoRoot, file), 'utf8')) as {
      productContractVersion?: string;
    };
    if (actual.productContractVersion !== productContractVersion) {
      drift.push(
        `${file}: productContractVersion=${actual.productContractVersion ?? '<missing>'}; @metriccanvas/page version=${productContractVersion}`,
      );
    }
  }
}

async function collectSkillDrift(
  skills: readonly SkillProjection[],
  drift: string[],
): Promise<void> {
  for (const skill of skills) {
    await collectTreeDrift(
      path.join(bundleRoot, skill.directory, 'references/page-metadata'),
      skill.outputs,
      `${skill.directory}/references/page-metadata`,
      drift,
    );
    for (const subtree of generatedSkillTrees) {
      if (!skill.generated) {
        break;
      }
      const files = new Map(
        [...skill.generated]
          .filter(([file]): boolean => file.startsWith(subtree + '/'))
          .map(([file, content]): [string, string] => [file.slice(subtree.length + 1), content]),
      );
      await collectTreeDrift(
        path.join(bundleRoot, skill.directory, subtree),
        files,
        `${skill.directory}/${subtree}`,
        drift,
      );
    }
    for (const [file, content] of skill.generated ?? []) {
      await collectFileDrift(
        path.join(bundleRoot, skill.directory, file),
        content,
        `${skill.directory}/${file}`,
        drift,
      );
    }
  }
}

async function collectAuthoringDrift(authoringOutputs: OutputMap, drift: string[]): Promise<void> {
  const generatedAuthoringOutputs = new Map(
    [...authoringOutputs].filter(
      ([file]): boolean => file === 'manifest.json' || file.startsWith('exported/'),
    ),
  );
  for (const [relativePath, expected] of generatedAuthoringOutputs) {
    await collectFileDrift(
      path.join(authoringContractRoot, relativePath),
      expected,
      `metriccanvas-authoring/contracts/${relativePath}`,
      drift,
    );
  }
  const expectedExported = new Set(
    [...generatedAuthoringOutputs.keys()]
      .filter((file): boolean => file.startsWith('exported/'))
      .map((file): string => file.slice('exported/'.length)),
  );
  for (const file of await listFilesIfPresent(path.join(authoringContractRoot, 'exported'))) {
    if (!expectedExported.has(file)) {
      drift.push(`metriccanvas-authoring/contracts/exported/${file}: unexpected`);
    }
  }
}

async function collectBridgeDrift(drift: string[], precomputed?: OutputMap): Promise<void> {
  const outputs =
    precomputed ??
    (await localValidatorOutputs(
      repoRoot,
      'tools/scripts/page-validation-bridge.ts',
      'scripts/page-validation-bridge.mjs',
    ));
  for (const [relative, content] of outputs) {
    const file =
      relative === 'scripts/THIRD-PARTY-LICENSES.md'
        ? 'scripts/PAGE-VALIDATOR-LICENSES.md'
        : relative;
    await collectFileDrift(
      path.join(bundleRoot, file),
      content,
      `metriccanvas-authoring/${file}`,
      drift,
    );
  }
}

interface AssertCurrentPrecomputed {
  skills: SkillProjection[];
  mcOutputs: OutputMap;
  platformFacts: OutputMap;
  bridgeOutputs: OutputMap;
}

/** Verify generated contracts, mirrors, Skill assets, MC content, and locks have zero drift. */
export async function assertCurrent(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
  precomputed?: AssertCurrentPrecomputed,
): Promise<void> {
  const drift: string[] = [];
  await assertContractVersions(drift);
  await collectTreeDrift(
    productContractRoot,
    new Map([...productOutputs, ...interfaceOutputs]),
    'contracts/metriccanvas',
    drift,
  );
  await collectTreeDrift(snapshotRoot, productOutputs, 'contract-snapshot', drift);
  const skills = precomputed?.skills ?? (await buildSkillProjections(productOutputs));
  await collectSkillDrift(skills, drift);
  await collectAuthoringDrift(authoringOutputs, drift);
  await collectFileDrift(
    path.join(bundleRoot, 'contract-lock.json'),
    buildContractLock(productOutputs, authoringOutputs),
    'metriccanvas-authoring/contract-lock.json',
    drift,
  );
  await collectBridgeDrift(drift, precomputed?.bridgeOutputs);
  const mcOutputs = await collectMcContentDrift(
    drift,
    productOutputs,
    authoringOutputs,
    precomputed
      ? { mcOutputs: precomputed.mcOutputs, platformFacts: precomputed.platformFacts }
      : undefined,
  );
  await collectMirrorLockDrift(productOutputs, skills, mcOutputs, drift);
  await collectBundleLockDrift(drift);
  if (drift.length > 0) {
    throw new Error(`authoring contract export drifted:\n${drift.join('\n')}`);
  }
}

/** Single-pass materialize + contract/lock drift check + MC disk coverage verification. */
export async function materializeAndVerify(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
): Promise<void> {
  const artifacts = await materializeArtifacts(productOutputs, authoringOutputs, interfaceOutputs);
  await assertCurrent(productOutputs, authoringOutputs, interfaceOutputs, {
    skills: artifacts.skills,
    mcOutputs: artifacts.mcBundle.outputs,
    platformFacts: artifacts.platformFacts,
    bridgeOutputs: artifacts.bridgeOutputs,
  });
  await artifacts.mcBundle.verifyDiskCoverage();
}
