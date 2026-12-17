/** Keep storage paths out of the Page document and keep routes addressed by ID. */
export function indexPagePaths(paths: string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const path of paths.sort()) {
    const relative = relativePagePath(path);
    const id = relative.slice(relative.lastIndexOf('/') + 1).replace(/\.json$/, '');
    if (index.has(id)) {
      throw new Error(`重复页面 ID ${id}: ${index.get(id)} / ${path}`);
    }
    index.set(id, path);
  }
  return index;
}

const GOVERNED_EXAMPLE_RE =
  /^(?:\$governed|.*\/tools\/authoring-governance)\/(?<layout>dashboard|report)\/examples\/(?<file>.+)$/;

export function relativePagePath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  const governed = GOVERNED_EXAMPLE_RE.exec(normalized);
  if (governed?.groups) {
    return `golden/${governed.groups.layout}/${governed.groups.file}`;
  }
  const marker = normalized.indexOf('/pages/');
  if (normalized.startsWith('$pages/')) {
    return normalized.slice(7);
  }
  if (marker >= 0) {
    return normalized.slice(marker + 7);
  }
  return normalized;
}
