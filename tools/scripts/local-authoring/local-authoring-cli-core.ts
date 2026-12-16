import {
  collectDocumentDqeFilterErrors,
  collectGroupedFieldsAuthoringErrors,
  collectUntrustedDimensionBlockingErrors,
} from '../../../metriccanvas-authoring/core/page/dqe-filter-guards';
import { versionPolicy } from '../../../packages/page/src/version';
import { runI18nCli } from '../i18n-page';
import { runAssociateDataCli } from './local-authoring-association';
import { runAnalyzeDataCli } from './local-authoring-data-cli';
import { runFinishEditCli } from './local-authoring-edit-guard';
import { runMetricTipsCli } from './local-authoring-metric-tips-cli';
import { runScaffoldTableCli } from './local-authoring-scaffold-table';
import { main as runUpgradeCli } from './local-authoring-upgrade';
import { inspectPageDocument, runLintCli, runValidateCli } from './local-authoring-validator';

export { inspectPageDocument, versionPolicy };

interface StrictDqeError { type: 'SCHEMA_ERROR'; path: string; message: string }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function collectSourceInitialErrors(document: unknown): StrictDqeError[] {
  if (!isPlainRecord(document) || !isPlainRecord(document.dataSources)) {
    return [];
  }
  const errors: StrictDqeError[] = [];
  for (const [id, entry] of Object.entries(document.dataSources)) {
    const src = isPlainRecord(entry) ? entry.source : undefined;
    if (isPlainRecord(src) && 'initial' in src) {
      const encodedId = id.replaceAll('~', '~0').replaceAll('/', '~1');
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `/dataSources/${encodedId}/source/initial`,
        message: 'strict-dqe 模式下禁止在页面 JSON 中固化 source.initial 静态初始数据',
      });
    }
  }
  return errors;
}

function collectStrictDqeErrors(document: unknown): StrictDqeError[] {
  const guards = [
    ...collectGroupedFieldsAuthoringErrors(document),
    ...collectDocumentDqeFilterErrors(document),
    ...collectUntrustedDimensionBlockingErrors(document),
  ].map(
    (item): StrictDqeError => ({ type: 'SCHEMA_ERROR', path: item.path, message: item.message }),
  );
  return [...collectSourceInitialErrors(document), ...guards];
}

export async function runCoreCommand(command: string, args: string[]): Promise<number> {
  switch (command) {
    case 'validate':
      return runValidateCli(args, collectStrictDqeErrors);
    case 'lint':
      return runLintCli(args);
    case 'analyze':
      return runAnalyzeDataCli(args);
    case 'scan':
      return runAnalyzeDataCli(['scan', ...args]);
    case 'associate':
      return runAssociateDataCli(args);
    case 'scaffold':
      return runScaffoldTableCli(args);
    case 'upgrade':
      return runUpgradeCli(args);
    case 'finish-edit':
      return runFinishEditCli(args);
    case 'i18n':
      return runI18nCli(args);
    case 'metric-tips':
      return runMetricTipsCli(args);
    default:
      return 2;
  }
}
