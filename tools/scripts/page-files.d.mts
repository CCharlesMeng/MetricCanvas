export interface PlaygroundDiscoveredPage {
  id: string;
  filePath: string;
  fullPath: string;
}

export function pageFiles(root: string): string[];
export function pageFilesById(root: string): Map<string, string>;
export function playgroundPageEntries(repoRoot?: string): PlaygroundDiscoveredPage[];
