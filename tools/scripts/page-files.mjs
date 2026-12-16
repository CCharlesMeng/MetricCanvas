import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

const GOVERNED_EXAMPLE_PROFILES = ['dashboard', 'report'];

/** Repository tooling only: relative paths use / on every platform. */
export function pageFiles(root) {
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      if (entry.isDirectory()) {
        return pageFiles(join(root, entry.name)).map((file) => `${entry.name}/${file}`);
      }
      return entry.isFile() && entry.name.endsWith('.json') ? [entry.name] : [];
    })
    .sort();
}

export function pageFilesById(root) {
  const index = new Map();
  for (const file of pageFiles(root)) {
    const id = basename(file, '.json');
    if (index.has(id)) {
      throw new Error(`重复页面 ID ${id}: ${index.get(id)} / ${join(root, file)}`);
    }
    index.set(id, join(root, file));
  }
  return index;
}

/** Unified Playground page discovery across formal `pages/` and L1 governed examples. */
export function playgroundPageEntries(repoRoot = '.') {
  const entries = [];
  const seenIds = new Set();
  const addEntry = (id, filePath, fullPath) => {
    if (seenIds.has(id)) {
      throw new Error(`重复页面 ID ${id}: ${fullPath}`);
    }
    seenIds.add(id);
    entries.push({ id, filePath, fullPath });
  };
  const pagesDir = join(repoRoot, 'pages');
  for (const file of pageFiles(pagesDir)) {
    addEntry(basename(file, '.json'), file, join(pagesDir, file));
  }
  for (const profile of GOVERNED_EXAMPLE_PROFILES) {
    const examplesDir = join(repoRoot, 'tools/authoring-governance', profile, 'examples');
    for (const file of pageFiles(examplesDir)) {
      addEntry(basename(file, '.json'), `golden/${profile}/${file}`, join(examplesDir, file));
    }
  }
  return entries.sort((a, b) => a.filePath.localeCompare(b.filePath));
}
