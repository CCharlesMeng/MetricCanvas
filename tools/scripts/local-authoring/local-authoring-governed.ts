import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

type OutputMap = Map<string, string>;

const REPO_PATH_RE = /(?:packages\/|tools\/|docs\/|metriccanvas-authoring\/|PAGE-(?:METADATA|PARAMETERS)\.md)/;

async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await listFiles(path.join(dir, entry.name), rel)));
    else if (entry.isFile()) files.push(rel);
  }
  return files.sort();
}

function sanitizeMarkdown(content: string, rel: string): string {
  const cleaned = content
    .replace(/^> 绑定 Schema 真源：.*\n/gm, '')
    .replace(/^```json\s+mc-(?:valid|invalid):[A-Za-z]+(?:\s+expect=\S+)?\s*$/gm, '```json')
    .trimEnd();
  if (REPO_PATH_RE.test(cleaned)) {
    throw new Error(`Governed local Skill doc retains a repository path: ${rel}`);
  }
  return `${cleaned}\n`;
}

function sanitizeCatalog(content: string): string {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  delete parsed.l2RegressionSources;
  delete parsed.pilotScope;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

/** Projects the governed dashboard knowledge tree into `references/governed/` with zero repo paths. */
export async function localGovernedDashboardOutputs(repoRoot: string): Promise<OutputMap> {
  const sourceRoot = path.join(repoRoot, 'tools/authoring-governance/dashboard');
  const outputs: OutputMap = new Map();
  for (const rel of await listFiles(sourceRoot)) {
    const raw = await readFile(path.join(sourceRoot, rel), 'utf8');
    let projected = raw;
    if (rel === 'catalog.json') projected = sanitizeCatalog(raw);
    else if (rel.endsWith('.md')) projected = sanitizeMarkdown(raw, rel);
    outputs.set(`references/governed/${rel}`, projected);
  }
  return outputs;
}
