import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { BUILTIN_GLOSSARY_EN_US, versionPolicy } from '../../../packages/page/src/internal.ts';
import { localGovernedDashboardOutputs } from '../local-authoring/local-authoring-governed.ts';
import { localAuthoringKnowledge } from '../local-authoring/local-authoring-knowledge.ts';
import {
  syncGeneratedTree,
  writeChangedFile,
} from '../local-authoring/local-authoring-output-sync';
import { localPagePatternOutputs } from '../local-authoring/local-authoring-patterns.ts';
import {
  localKnowledgeManifest,
  localPageReference,
  localValidatorOutputs,
  referenceProjection,
} from '../local-authoring/local-authoring-projection.ts';
import { validateReferenceLinks } from '../page-reference.ts';
import {
  bundleRoot,
  json,
  listFiles,
  type OutputMap,
  productContractVersion,
  repoRoot,
  requiredOutput,
} from './shared';

export interface SkillProjection {
  directory: string;
  outputs: OutputMap;
  generated?: OutputMap;
}

export const LOCAL_SKILL_DIRECTORY = 'skill/metriccanvas-local-authoring';
const LOCAL_SKILL_ENTRYPOINT = `${LOCAL_SKILL_DIRECTORY}/SKILL.md`;

export const generatedSkillTrees = [
  'references/page-patterns',
  'references/authoring-knowledge',
  'references/example-guides',
  'references/governed',
  'scripts',
] as const;

export const diagnosticHandoff = 'references/page-diagnostic-handoff.md';

const generatedLocalSkillSingles = [
  diagnosticHandoff,
  'references/knowledge.json',
  'references/map-regions.json',
  'references/i18n-glossary.json',
];

export async function writeSkillGenerated(root: string, outputs: OutputMap): Promise<void> {
  for (const tree of generatedSkillTrees) {
    await syncGeneratedTree(
      path.join(root, tree),
      new Map(
        [...outputs]
          .filter(([file]): boolean => file.startsWith(`${tree}/`))
          .map(([file, text]): [string, string] => [file.slice(tree.length + 1), text]),
      ),
    );
  }
  for (const [file, text] of outputs) {
    if (!generatedSkillTrees.some((tree): boolean => file.startsWith(`${tree}/`))) {
      await writeChangedFile(path.join(root, file), text);
    }
  }
}

function isGeneratedLocalSkillFile(file: string): boolean {
  if (file.startsWith('references/page-metadata/')) {
    return true;
  }
  return (
    generatedSkillTrees.some((tree): boolean => file.startsWith(`${tree}/`)) ||
    generatedLocalSkillSingles.includes(file)
  );
}

async function authoredSkillDocuments(directory: string): Promise<OutputMap> {
  const documents: OutputMap = new Map();
  for (const file of await listFiles(path.join(bundleRoot, directory))) {
    if (!isGeneratedLocalSkillFile(file)) {
      documents.set(file, await readFile(path.join(bundleRoot, directory, file), 'utf8'));
    }
  }
  return documents;
}

function projectedMapRegions(productOutputs: OutputMap): string {
  const mapContract: {
    contractVersion: unknown;
    maps: Record<string, { regions: string[]; source: { sha256: string } }>;
  } = JSON.parse(requiredOutput(productOutputs, 'page/map-regions.json'));
  return json({
    contractVersion: mapContract.contractVersion,
    maps: Object.fromEntries(
      Object.entries(mapContract.maps).map(
        ([name, item]): [string, { regions: string[]; sourceSha256: string }] => {
          return [name, { regions: item.regions, sourceSha256: item.source.sha256 }];
        },
      ),
    ),
  });
}

async function localSkillArtifacts(
  projected: OutputMap,
  productOutputs: OutputMap,
): Promise<OutputMap> {
  const generated = await localValidatorOutputs(repoRoot);
  generated.set(
    diagnosticHandoff,
    await readFile(path.join(repoRoot, 'docs/agents/page-diagnostic-handoff.md'), 'utf8'),
  );
  for (const [file, content] of await localAuthoringKnowledge(repoRoot, projected)) {
    if (file.startsWith('references/page-metadata/')) {
      projected.set(file.slice('references/page-metadata/'.length), content);
    } else {
      generated.set(file, content);
    }
  }
  for (const [file, content] of await localGovernedDashboardOutputs(repoRoot)) {
    generated.set(file, content);
  }
  for (const [file, content] of await localPagePatternOutputs(repoRoot)) {
    generated.set(file, content);
  }
  generated.set('references/map-regions.json', projectedMapRegions(productOutputs));
  generated.set(
    'references/i18n-glossary.json',
    json({
      source: 'metriccanvas-engine-builtin',
      schemaVersion: versionPolicy.current,
      locales: { 'en-US': BUILTIN_GLOSSARY_EN_US },
    }),
  );
  generated.set(
    'references/knowledge.json',
    localKnowledgeManifest(
      new Map([
        ...[...projected].map(
          ([file, text]): [string, string] =>
            [`references/page-metadata/${file}`, text] as [string, string],
        ),
        ...generated,
      ]),
      versionPolicy.current,
      productContractVersion,
    ),
  );
  return generated;
}

async function assertIndependentEntrypoint(
  actualBundleRoot: string,
  directory: string,
  entrypoint: string,
): Promise<void> {
  if (
    (await realpath(path.join(bundleRoot, directory))) !== path.join(actualBundleRoot, directory) ||
    (await realpath(path.join(bundleRoot, entrypoint))) !== path.join(actualBundleRoot, entrypoint)
  ) {
    throw new Error('Skill entrypoint must be an independent file');
  }
}

/** Build standalone local-authoring Skill projections and verify internal link closure. */
export async function buildSkillProjections(productOutputs: OutputMap): Promise<SkillProjection[]> {
  const actualBundleRoot = await realpath(bundleRoot);
  await assertIndependentEntrypoint(
    actualBundleRoot,
    LOCAL_SKILL_DIRECTORY,
    LOCAL_SKILL_ENTRYPOINT,
  );
  const documents = await authoredSkillDocuments(LOCAL_SKILL_DIRECTORY);
  const outputs = referenceProjection(productOutputs);
  const projected = localPageReference(outputs, { includeErrors: false });
  const generated = await localSkillArtifacts(projected, productOutputs);
  for (const [file, content] of generated) {
    documents.set(file, content);
  }
  for (const [file, content] of projected) {
    documents.set(`references/page-metadata/${file}`, content);
  }
  validateReferenceLinks(documents);
  return [{ directory: LOCAL_SKILL_DIRECTORY, outputs: projected, generated }];
}
