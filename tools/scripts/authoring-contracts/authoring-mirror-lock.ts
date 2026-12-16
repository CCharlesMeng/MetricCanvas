import { createHash } from 'node:crypto';
import { requiredOutput } from './output-map';

export const MIRROR_LOCK_FILE = 'contracts/authoring-mirrors.lock.json';

export const UNTRACKED_MIRROR_TREES = [
  'contracts/metriccanvas/page/conformance',
  'contracts/metriccanvas/page/reference',
  'metriccanvas-authoring/contract-snapshot',
  'metriccanvas-authoring/mc-content',
  'metriccanvas-authoring/skill/metriccanvas-page-builder/references/page-metadata',
] as const;

export interface MirrorLockIdentity {
  productContractVersion: string;
  pageSchemaVersion: string;
}

export interface MirrorTreeEntry {
  fileCount: number;
  treeSha256: string;
  pageSchemaVersion: string;
  productContractVersion: string;
}

export interface AuthoringMirrorsLock {
  lockVersion: 1;
  productContractVersion: string;
  pageSchemaVersion: string;
  mirrors: Record<string, MirrorTreeEntry>;
}

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function compareCodepoints(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export function selectSubtree(
  outputs: ReadonlyMap<string, string>,
  prefix: string,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [file, content] of outputs) {
    if (file.startsWith(prefix)) {
      result.set(file.slice(prefix.length), content);
    }
  }
  return result;
}

export function computeTreeFingerprint(outputs: ReadonlyMap<string, string>): {
  fileCount: number;
  treeSha256: string;
} {
  const files = [...outputs.keys()].sort(compareCodepoints);
  const manifest = files.map((file): string => `${file}\0${sha256(requiredOutput(outputs, file))}\n`).join('');
  return {
    fileCount: files.length,
    treeSha256: sha256(manifest),
  };
}

export function buildAuthoringMirrorsLock(
  identity: MirrorLockIdentity,
  trees: Readonly<Record<string, ReadonlyMap<string, string>>>,
): string {
  const mirrors: Record<string, MirrorTreeEntry> = Object.create(null);
  for (const mirrorPath of Object.keys(trees).sort(compareCodepoints)) {
    const { fileCount, treeSha256 } = computeTreeFingerprint(trees[mirrorPath]);
    mirrors[mirrorPath] = {
      fileCount,
      treeSha256,
      pageSchemaVersion: identity.pageSchemaVersion,
      productContractVersion: identity.productContractVersion,
    };
  }
  const lock: AuthoringMirrorsLock = {
    lockVersion: 1,
    productContractVersion: identity.productContractVersion,
    pageSchemaVersion: identity.pageSchemaVersion,
    mirrors,
  };
  return `${JSON.stringify(lock, null, 2)}\n`;
}
