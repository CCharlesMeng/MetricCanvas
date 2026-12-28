import { runI18nCli } from '../i18n-page';
import { runAssociateDataCli } from './local-authoring-association';
import { runAnalyzeDataCli } from './local-authoring-data-cli';
import { runMetricTipsCli } from './local-authoring-metric-tips-cli';
import { runScaffoldTableCli } from './local-authoring-scaffold-table';

export async function runToolsDomainCommand(command: string, args: string[]): Promise<number> {
  switch (command) {
    case 'analyze':
      return runAnalyzeDataCli(args);
    case 'scan':
      return runAnalyzeDataCli(['scan', ...args]);
    case 'associate':
      return runAssociateDataCli(args);
    case 'scaffold':
      return runScaffoldTableCli(args);
    case 'i18n':
      return runI18nCli(args);
    case 'metric-tips':
      return runMetricTipsCli(args);
    default:
      return 2;
  }
}
