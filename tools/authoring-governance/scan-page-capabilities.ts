import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

interface ScannedPageDoc {
  id: string;
  sections: string[];
  document: unknown;
}

interface CapabilitySpec {
  minor: number;
  usedAt: (document: unknown) => string[];
}

export interface PageCapabilityScanResult {
  capabilities: string[];
  capabilityMinors: Record<string, number>;
  l1Dashboard: Record<string, string[]>;
  l1Report: Record<string, string[]>;
  l2Pages: Record<string, string[]>;
  pageSections: Record<string, string[]>;
}

function readJson(filePath: string): unknown {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function sectionIdsOf(document: unknown): string[] {
  const sections = (document as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(sections)) {
    return [];
  }
  const ids: string[] = [];
  for (const section of sections as unknown[]) {
    const id = (section as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id.length > 0) {
      ids.push(id);
    }
  }
  return ids;
}

function collectJsonFiles(rootDir: string, prefix = ''): string[] {
  if (!existsSync(rootDir)) {
    return [];
  }
  const files: string[] = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(join(rootDir, entry.name), rel));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.json')) {
      files.push(rel);
    }
  }
  return files.sort();
}

function loadDocsFromFiles(rootDir: string, files: string[]): ScannedPageDoc[] {
  return files.map((file): { id: string; sections: string[]; document: unknown } => {
    const document = readJson(join(rootDir, file));
    return {
      id: basename(file, '.json'),
      sections: sectionIdsOf(document),
      document,
    };
  });
}

function recordCapabilityHits(
  docs: ScannedPageDoc[],
  registry: Record<string, CapabilitySpec>,
): Record<string, string[]> {
  const hits: Record<string, string[]> = Object.create(null);
  for (const [capability, spec] of Object.entries(registry)) {
    const matched = docs.filter((doc): boolean => spec.usedAt(doc.document).length > 0).map((doc): string => doc.id);
    if (matched.length > 0) {
      hits[capability] = matched;
    }
  }
  return hits;
}

function collectPageSections(groups: ScannedPageDoc[][]): Record<string, string[]> {
  const sections: Record<string, string[]> = Object.create(null);
  for (const docs of groups) {
    for (const doc of docs) {
      sections[doc.id] = doc.sections;
    }
  }
  return sections;
}

/**
 * Scan L1 golden examples and formal `pages/` documents using `pageCapabilities[cap].usedAt`.
 */
export async function scanPageCapabilities(
  repoRoot: string,
  governanceRoot: string,
): Promise<PageCapabilityScanResult> {
  const versionUrl = pathToFileURL(resolve(repoRoot, 'packages/page/src/version.ts')).href;
  const { pageCapabilities } = (await import(versionUrl)) as {
    pageCapabilities: Record<string, CapabilitySpec>;
  };
  const dashDir = join(governanceRoot, 'dashboard/examples');
  const reportDir = join(governanceRoot, 'report/examples');
  const pagesDir = resolve(repoRoot, 'pages');

  const dashDocs = loadDocsFromFiles(dashDir, collectJsonFiles(dashDir));
  const reportDocs = loadDocsFromFiles(reportDir, collectJsonFiles(reportDir));
  const l2Docs = loadDocsFromFiles(pagesDir, collectJsonFiles(pagesDir));

  const capabilityMinors = Object.fromEntries(
    Object.entries(pageCapabilities).map(([cap, spec]): [string, number] => [cap, spec.minor]),
  );

  return {
    capabilities: Object.keys(pageCapabilities),
    capabilityMinors,
    l1Dashboard: recordCapabilityHits(dashDocs, pageCapabilities),
    l1Report: recordCapabilityHits(reportDocs, pageCapabilities),
    l2Pages: recordCapabilityHits(l2Docs, pageCapabilities),
    pageSections: collectPageSections([dashDocs, reportDocs, l2Docs]),
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [repoArg, govArg] = process.argv.slice(2);
  const governanceRoot = govArg ? resolve(govArg) : resolve(fileURLToPath(import.meta.url), '..');
  const repoRoot = repoArg ? resolve(repoArg) : resolve(governanceRoot, '../..');
  const result = await scanPageCapabilities(repoRoot, governanceRoot);
  process.stdout.write(`${JSON.stringify(result)}\n`);
}
