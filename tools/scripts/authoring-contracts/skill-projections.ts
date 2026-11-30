import { mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  BUILTIN_GLOSSARY_EN_US,
  validate,
  versionPolicy,
} from '../../../packages/page/src/internal.ts';
import { localGovernedDashboardOutputs } from '../local-authoring/local-authoring-governed.ts';
import { localAuthoringKnowledge } from '../local-authoring/local-authoring-knowledge.ts';
import { syncGeneratedTree, writeChangedFile } from '../local-authoring/local-authoring-output-sync';
import { overviewMapLedExample } from '../local-authoring/local-authoring-overview-example.ts';
import { localPagePatternOutputs } from '../local-authoring/local-authoring-patterns.ts';
import {
  localKnowledgeManifest,
  localPageReference,
  localValidatorOutputs,
  referenceProjection,
} from '../local-authoring/local-authoring-projection.ts';
import { mcPlatformFacts } from '../mc-content/mc-content.ts';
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

export const generatedSkillTrees = [
  'references/page-patterns',
  'references/authoring-knowledge',
  'references/example-guides',
  'references/governed',
] as const;

export const diagnosticHandoff = 'references/page-diagnostic-handoff.md';

const generatedLocalSkillSingles = [
  diagnosticHandoff,
  'scripts/read-knowledge.mjs',
  'scripts/analyze-data.mjs',
  'scripts/upgrade-page.mjs',
  'scripts/associate-data.mjs',
  'scripts/configure-metric-tips.mjs',
  'scripts/i18n-page.mjs',
  'scripts/scaffold-table.mjs',
  'scripts/validate-page.mjs',
  'scripts/THIRD-PARTY-LICENSES.md',
  'references/knowledge.json',
  'references/map-regions.json',
  'references/i18n-glossary.json',
  'assets/layouts/overview-map-led.json',
];

const localSkillScripts = [
  ['local-authoring/local-authoring-knowledge-reader', 'read-knowledge'],
  ['local-authoring/local-authoring-data-cli', 'analyze-data'],
  ['local-authoring/local-authoring-upgrade', 'upgrade-page'],
  ['local-authoring/local-authoring-association', 'associate-data'],
  ['local-authoring/local-authoring-metric-tips-cli', 'configure-metric-tips'],
  ['i18n-page', 'i18n-page'],
  ['local-authoring/local-authoring-scaffold-table', 'scaffold-table'],
] as const;

export async function writeSkillGenerated(root: string, outputs: OutputMap): Promise<void> {
  for (const tree of generatedSkillTrees) {
    await syncGeneratedTree(
      path.join(root, tree),
      new Map(
        [...outputs]
          .filter(([file]) => file.startsWith(tree + '/'))
          .map(([file, text]) => [file.slice(tree.length + 1), text]),
      ),
    );
  }
  for (const [file, text] of outputs) {
    if (!generatedSkillTrees.some((tree) => file.startsWith(tree + '/'))) {
      await writeChangedFile(path.join(root, file), text);
    }
  }
}

export async function writeMcContent(outputs: OutputMap, platformFacts: OutputMap): Promise<void> {
  await syncGeneratedTree(path.join(bundleRoot, 'mc-content'), outputs);
  for (const [file, content] of platformFacts) {
    const target = path.join(bundleRoot, 'skill/metriccanvas-platform-authoring', file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeChangedFile(target, content);
  }
}

function validateSkillEntry(entry: any, bundle: any, seen: Set<string>): void {
  if (
    !entry ||
    typeof entry.id !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id) ||
    entry.entrypoint !== `skill/${entry.id}/SKILL.md` ||
    seen.has(entry.id)
  ) {
    throw new Error('Invalid or duplicate Skill entry');
  }
  const platformService = bundle.toolServices?.['metriccanvas-platform-content'];
  if (
    entry.id === 'metriccanvas-platform-authoring' &&
    (entry.mcpServer !== 'metriccanvas-platform-content' ||
      platformService?.module !== 'metriccanvas_authoring.platform_server' ||
      platformService?.platformProtocolVersion !== '2.0')
  ) {
    throw new Error('Unified Platform deployment requires gated content service');
  }
}

function skillProjectionMode(entry: any): string {
  const mode =
    entry.referenceProjection ??
    (entry.id === 'metriccanvas-page-builder' ? 'page-metadata' : 'none');
  if (!['none', 'page-metadata', 'local-page-metadata'].includes(mode)) {
    throw new Error('Unknown Skill reference projection');
  }
  if (mode === 'local-page-metadata' && entry.id !== 'metriccanvas-local-authoring') {
    throw new Error('Local reference projection requires the local authoring entrypoint');
  }
  if (entry.id === 'metriccanvas-local-authoring' && (mode !== 'local-page-metadata' || entry.mcpServer)) {
    throw new Error('Local authoring requires standalone knowledge and no MCP service');
  }
  if (entry.id.startsWith('metriccanvas-platform-') && entry.id !== 'metriccanvas-platform-authoring') {
    throw new Error('Retired Platform Skill entry');
  }
  if (entry.id === 'metriccanvas-platform-authoring' && mode !== 'none') {
    throw new Error('Platform Skill must use authored references');
  }
  return mode;
}

function generatedSkillFile(file: string, mode: string): boolean {
  if (mode !== 'none' && file.startsWith('references/page-metadata/')) return true;
  if (mode !== 'local-page-metadata') return false;
  return (
    generatedSkillTrees.some((tree) => file.startsWith(tree + '/')) ||
    generatedLocalSkillSingles.includes(file)
  );
}

async function authoredSkillDocuments(directory: string, mode: string): Promise<OutputMap> {
  const documents: OutputMap = new Map();
  for (const file of await listFiles(path.join(bundleRoot, directory))) {
    if (!generatedSkillFile(file, mode)) {
      documents.set(file, await readFile(path.join(bundleRoot, directory, file), 'utf8'));
    }
  }
  return documents;
}

function projectedMapRegions(productOutputs: OutputMap): string {
  const mapContract = JSON.parse(productOutputs.get('page/map-regions.json')!);
  return json({
    contractVersion: mapContract.contractVersion,
    maps: Object.fromEntries(
      Object.entries(mapContract.maps).map(([name, item]) => {
        const map = item as { regions: string[]; source: { sha256: string } };
        return [name, { regions: map.regions, sourceSha256: map.source.sha256 }];
      }),
    ),
  });
}

async function localSkillArtifacts(projected: OutputMap, productOutputs: OutputMap): Promise<OutputMap> {
  projected.set('schema.authoring.json', requiredOutput(productOutputs, 'page/schema.authoring.json'));
  const generated = await localValidatorOutputs(repoRoot);
  generated.set(
    diagnosticHandoff,
    await readFile(path.join(repoRoot, 'docs/agents/page-diagnostic-handoff.md'), 'utf8'),
  );
  for (const [file, content] of await localAuthoringKnowledge(repoRoot, projected)) {
    if (file.startsWith('references/page-metadata/')) {
      projected.set(file.slice('references/page-metadata/'.length), content);
    } else generated.set(file, content);
  }
  for (const [entry, output] of localSkillScripts) {
    for (const [file, content] of await localValidatorOutputs(
      repoRoot,
      `tools/scripts/${entry}.ts`,
      `scripts/${output}.mjs`,
    )) {
      if (file.endsWith('.mjs')) generated.set(file, content);
    }
  }
  for (const [file, content] of await localGovernedDashboardOutputs(repoRoot)) generated.set(file, content);
  for (const [file, content] of await localPagePatternOutputs(repoRoot)) generated.set(file, content);
  generated.set('references/map-regions.json', projectedMapRegions(productOutputs));
  generated.set(
    'references/i18n-glossary.json',
    json({
      source: 'metriccanvas-engine-builtin',
      schemaVersion: versionPolicy.current,
      locales: { 'en-US': BUILTIN_GLOSSARY_EN_US },
    }),
  );
  const overview = overviewMapLedExample(versionPolicy.current);
  const errors = validate(overview);
  if (errors.length) throw new Error(`Overview layout example invalid: ${JSON.stringify(errors)}`);
  generated.set('assets/layouts/overview-map-led.json', json(overview));
  generated.set(
    'references/knowledge.json',
    localKnowledgeManifest(
      new Map([
        ...[...projected].map(
          ([file, text]) => [`references/page-metadata/${file}`, text] as [string, string],
        ),
        ...generated,
      ]),
      versionPolicy.current,
      productContractVersion,
    ),
  );
  return generated;
}

async function addSkillReferences(
  documents: OutputMap,
  projected: OutputMap,
  id: string,
): Promise<void> {
  for (const [file, content] of projected) documents.set(`references/page-metadata/${file}`, content);
  if (id === 'metriccanvas-platform-authoring') {
    for (const [file, content] of await mcPlatformFacts(repoRoot)) documents.set(file, content);
  }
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

/** Registry is a distribution index, not a Relay router or tool allowlist. */
export async function buildSkillProjections(productOutputs: OutputMap): Promise<SkillProjection[]> {
  const bundle = JSON.parse(await readFile(path.join(bundleRoot, 'bundle.json'), 'utf8'));
  const legacy = 'skill/metriccanvas-page-builder/SKILL.md';
  if (bundle.skill?.entrypoint !== legacy) throw new Error('Legacy Skill entrypoint changed');
  const entries =
    'skills' in bundle ? bundle.skills : [{ id: 'metriccanvas-page-builder', entrypoint: legacy }];
  if (!Array.isArray(entries) || !entries.length) throw new Error('Invalid Skill registry');
  const actualBundleRoot = await realpath(bundleRoot);
  const seen = new Set<string>();
  const projections: SkillProjection[] = [];
  for (const entry of entries) {
    validateSkillEntry(entry, bundle, seen);
    seen.add(entry.id);
    const directory = path.posix.dirname(entry.entrypoint);
    await assertIndependentEntrypoint(actualBundleRoot, directory, entry.entrypoint);
    const mode = skillProjectionMode(entry);
    const documents = await authoredSkillDocuments(directory, mode);
    const outputs = mode === 'none' ? new Map<string, string>() : referenceProjection(productOutputs);
    const projected = mode === 'local-page-metadata' ? localPageReference(outputs) : outputs;
    const generated =
      mode === 'local-page-metadata' ? await localSkillArtifacts(projected, productOutputs) : undefined;
    if (generated) {
      for (const [file, content] of generated) documents.set(file, content);
    }
    await addSkillReferences(documents, projected, entry.id);
    validateReferenceLinks(documents);
    if (mode !== 'none') projections.push({ directory, outputs: projected, generated });
  }
  if (!seen.has('metriccanvas-page-builder')) throw new Error('Skill registry missing legacy entrypoint');
  return projections;
}
