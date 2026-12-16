interface SourceCheckContext {
  githubActions?: string;
  ci?: string;
  githubSha?: string;
  headSha?: string;
  sourceTree?: string;
  headTree?: string;
}

export function sourceCheckCommands(mode: string, context: SourceCheckContext): string[];
export function prepareSourceHistory(root: string, directory: string, commit: string): void;
