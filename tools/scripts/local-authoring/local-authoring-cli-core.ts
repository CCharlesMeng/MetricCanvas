import type { TypedError } from '../../../packages/page/src/errors';
import { versionPolicy } from '../../../packages/page/src/version';

export { versionPolicy };

const VALIDATE_DOMAIN_COMMANDS = new Set(['validate', 'lint', 'upgrade', 'finish-edit']);
const TOOLS_DOMAIN_COMMANDS = new Set([
  'analyze',
  'scan',
  'associate',
  'scaffold',
  'i18n',
  'metric-tips',
]);

export async function inspectPageDocument(
  fileName: string,
  document: unknown,
  expectedLayout?: 'dashboard' | 'report',
): Promise<TypedError[]> {
  const mod = await import('./local-authoring-cli-core-validate');
  return mod.inspectPageDocument(fileName, document, expectedLayout);
}

export async function runCoreCommand(command: string, args: string[]): Promise<number> {
  if (VALIDATE_DOMAIN_COMMANDS.has(command)) {
    const mod = await import('./local-authoring-cli-core-validate');
    return mod.runValidateDomainCommand(command, args);
  }
  if (TOOLS_DOMAIN_COMMANDS.has(command)) {
    const mod = await import('./local-authoring-cli-core-tools');
    return mod.runToolsDomainCommand(command, args);
  }
  return 2;
}
