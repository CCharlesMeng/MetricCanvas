import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { versionPolicy } from '../../../packages/page/src/internal.ts';

export type OutputMap = Map<string, string>;

export const repoRoot = path.resolve(import.meta.dirname, '../../..');
const pagePackage = JSON.parse(
  await readFile(path.join(repoRoot, 'packages/page/package.json'), 'utf8'),
) as { version: string };

export const productContractVersion = pagePackage.version;
export const productContractRoot = path.join(repoRoot, 'contracts/metriccanvas');
export const bundleRoot = path.join(repoRoot, 'metriccanvas-authoring');
export const authoringContractRoot = path.join(bundleRoot, 'contracts');
export const authoredPageBuildSpec = path.join(
  authoringContractRoot,
  'authored/page-build-spec.schema.json',
);
export const authoredPageBuildArtifact = path.join(
  authoringContractRoot,
  'authored/page-build-artifact.schema.json',
);
export const authoredRelayPageArtifactEnvelope = path.join(
  authoringContractRoot,
  'authored/relay-page-artifact-envelope.schema.json',
);
export const authoredBusinessTermResolution = path.join(
  authoringContractRoot,
  'authored/business-term-resolution.schema.json',
);
export const authoredAgentModelDecision = path.join(
  authoringContractRoot,
  'authored/agent-model-decision.schema.json',
);
export const authoredAgentStepEvent = path.join(
  authoringContractRoot,
  'authored/agent-step-event.schema.json',
);
export const authoredAgentConformance = path.join(
  authoringContractRoot,
  'authored/agent-conformance.schema.json',
);
export const authoringContractVersion = '0.3.1';
export const snapshotRoot = path.join(bundleRoot, 'contract-snapshot');
// 旧接口仅供退场中的客户端对照；提供方新接口以 #105 为准。
export const legacyContractRoot = path.join(repoRoot, 'tools/fixtures/legacy-contracts');
export const interfaceCopyRelative = 'page-assets/rest-services-page-assets.yaml';

export function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function manifestFiles(outputs: OutputMap): Array<{ file: string; sha256: string }> {
  return [...outputs.entries()]
    .map(([file, content]) => ({ file, sha256: sha256(content) }))
    .sort((left, right) => left.file.localeCompare(right.file));
}

export function requiredOutput(outputs: OutputMap, file: string): string {
  const content = outputs.get(file);
  if (content === undefined) {
    throw new Error(`${file} was not generated`);
  }
  return content;
}

/** Build the unified cross-artifact version lock JSON consumed by bundle and MC outputs. */
export function buildContractLock(productOutputs: OutputMap, authoringOutputs: OutputMap): string {
  const productManifest = requiredOutput(productOutputs, 'manifest.json');
  const authoringManifest = requiredOutput(authoringOutputs, 'manifest.json');
  return json({
    productContractVersion,
    productManifest: 'contract-snapshot/manifest.json',
    productManifestSha256: sha256(productManifest),
    authoringContractVersion,
    authoringManifest: 'contracts/manifest.json',
    authoringManifestSha256: sha256(authoringManifest),
    pageSchemaVersion: versionPolicy.current,
  });
}

/** 历史迁移期望固定到原始提交；生成命令不得覆盖来源或摘要。 */
export async function legacyContract(file: string): Promise<string> {
  const provenance = JSON.parse(
    await readFile(path.join(legacyContractRoot, 'provenance.json'), 'utf8'),
  ) as {
    sourceCommit: string;
    files: Array<{ file: string; sha256: string }>;
  };
  const expected = provenance.files.find((entry) => entry.file === file);
  const content = await readFile(path.join(legacyContractRoot, file), 'utf8');
  if (!expected || sha256(content) !== expected.sha256) {
    throw new Error(
      `Frozen legacy vector changed: ${file} (source ${provenance.sourceCommit}); review the migration expectation explicitly`,
    );
  }
  return content;
}

export async function listFilesIfPresent(root: string): Promise<string[]> {
  try {
    return await listFiles(root);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw cause;
  }
}

export async function listFiles(root: string, prefix = ''): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await listFiles(path.join(root, entry.name), relative)));
    } else {
      result.push(relative);
    }
  }
  return result.sort();
}
