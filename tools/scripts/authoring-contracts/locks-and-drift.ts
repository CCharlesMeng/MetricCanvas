import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { versionPolicy } from '../../../packages/page/src/internal.ts';
import {
  syncGeneratedTree,
  writeChangedFile,
} from '../local-authoring/local-authoring-output-sync';
import {
  buildAuthoringMirrorsLock,
  MIRROR_LOCK_FILE,
  selectSubtree,
} from './authoring-mirror-lock';
import {
  authoringContractRoot,
  bundleRoot,
  listFilesIfPresent,
  type OutputMap,
  productContractRoot,
  productContractVersion,
  repoRoot,
} from './shared';
import {
  buildSkillProjections,
  generatedSkillTrees,
  type SkillProjection,
  writeSkillGenerated,
} from './skill-projections';

function buildLocalSkillMirrorOutputs(skills: readonly SkillProjection[]): OutputMap {
  const combined: OutputMap = new Map();
  for (const skill of skills) {
    for (const [file, content] of skill.outputs) {
      combined.set(`references/page-metadata/${file}`, content);
    }
    for (const [file, content] of skill.generated ?? []) {
      combined.set(file, content);
    }
  }
  return combined;
}

function buildMirrorLock(productOutputs: OutputMap, skills: readonly SkillProjection[]): string {
  return buildAuthoringMirrorsLock(
    { productContractVersion, pageSchemaVersion: versionPolicy.current },
    {
      'contracts/metriccanvas/authoring': selectSubtree(productOutputs, 'authoring/'),
      'contracts/metriccanvas/page/conformance': selectSubtree(productOutputs, 'page/conformance/'),
      'contracts/metriccanvas/page/reference': selectSubtree(productOutputs, 'page/reference/'),
      'metriccanvas-authoring/skill/metriccanvas-local-authoring':
        buildLocalSkillMirrorOutputs(skills),
    },
  );
}

interface MaterializedArtifacts {
  skills: SkillProjection[];
}

async function materializeArtifacts(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
): Promise<MaterializedArtifacts> {
  const skills = await buildSkillProjections(productOutputs);
  await syncGeneratedTree(productContractRoot, new Map([...productOutputs, ...interfaceOutputs]));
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
    path.join(repoRoot, MIRROR_LOCK_FILE),
    buildMirrorLock(productOutputs, skills),
  );
  return { skills };
}

/** Materialize contracts, mirrors, local-authoring Skill projections, and locks. */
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
    if (!expectedFiles.has(file)) {
      drift.push(`${label}/${file}: unexpected`);
    }
  }
}

async function collectMirrorLockDrift(
  productOutputs: OutputMap,
  skills: readonly SkillProjection[],
  drift: string[],
): Promise<void> {
  await collectFileDrift(
    path.join(repoRoot, MIRROR_LOCK_FILE),
    buildMirrorLock(productOutputs, skills),
    MIRROR_LOCK_FILE,
    drift,
  );
}

async function assertContractVersions(drift: string[]): Promise<void> {
  const file = 'contracts/metriccanvas/manifest.json';
  const actual = JSON.parse(await readFile(path.join(repoRoot, file), 'utf8')) as {
    productContractVersion?: string;
  };
  if (actual.productContractVersion !== productContractVersion) {
    drift.push(
      `${file}: productContractVersion=${actual.productContractVersion ?? '<missing>'}; @metriccanvas/page version=${productContractVersion}`,
    );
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
          .filter(([file]): boolean => file.startsWith(`${subtree}/`))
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

interface AssertCurrentPrecomputed {
  skills: SkillProjection[];
}

/** Verify generated contracts, mirrors, and local-authoring Skill assets have zero drift. */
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
  const skills = precomputed?.skills ?? (await buildSkillProjections(productOutputs));
  await collectSkillDrift(skills, drift);
  await collectAuthoringDrift(authoringOutputs, drift);
  await collectMirrorLockDrift(productOutputs, skills, drift);
  if (drift.length > 0) {
    throw new Error(`authoring contract export drifted:\n${drift.join('\n')}`);
  }
}

/** Single-pass materialize + contract/lock drift check. */
export async function materializeAndVerify(
  productOutputs: OutputMap,
  authoringOutputs: OutputMap,
  interfaceOutputs: OutputMap,
): Promise<void> {
  const artifacts = await materializeArtifacts(productOutputs, authoringOutputs, interfaceOutputs);
  await assertCurrent(productOutputs, authoringOutputs, interfaceOutputs, {
    skills: artifacts.skills,
  });
}
