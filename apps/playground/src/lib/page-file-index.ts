/** Keep storage paths out of the Page document and keep routes addressed by ID. */
export function indexPagePaths(paths: string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const path of paths.sort()) {
    const relative = relativePagePath(path);
    const id = relative
      .split('/')
      .at(-1)!
      .replace(/\.json$/, '');
    if (index.has(id)) {
      throw new Error(`重复页面 ID ${id}: ${index.get(id)} / ${path}`);
    }
    index.set(id, path);
  }
  return index;
}

const GOVERNED_EXAMPLE_RE =
  /^(?:\$governed|.*\/tools\/authoring-governance)\/(dashboard|report)\/examples\/(.+)$/;

export function relativePagePath(path: string): string {
  const normalized = path.replaceAll('\\', '/');
  const governed = GOVERNED_EXAMPLE_RE.exec(normalized);
  if (governed) {
    return `golden/${governed[1]}/${governed[2]}`;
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
