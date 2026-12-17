import { engineUiMessages, formatUiMessage, isEnglishLocale } from '@metriccanvas/page/internal';

interface MetricDefinitionMessages {
  trigger: (title: string) => string;
  loading: string;
  error: string;
  name: string;
  definition: string;
  formula: string;
  manager: string;
  updated: (date: string) => string;
  more: string;
  latest: string;
  retry: string;
  nameWithCode: (name: string, code: string) => string;
}

export function metricDefinitionMessagesFor(locale?: string): MetricDefinitionMessages {
  const ui = engineUiMessages(locale);
  const en = isEnglishLocale(locale);
  return {
    trigger: (title: string): string => formatUiMessage(ui.metricDefinitionTrigger, title),
    loading: ui.metricDefinitionLoading,
    error: ui.metricDefinitionError,
    name: ui.metricDefinitionNameCode,
    definition: ui.metricDefinitionTitle,
    formula: ui.metricFormula,
    manager: ui.metricManager,
    updated: (date: string): string => formatUiMessage(ui.metricDefinitionUpdatedNote, date),
    more: ui.metricDefinitionMore,
    latest: ui.metricDefinitionLatest,
    retry: ui.metricDefinitionRetry,
    nameWithCode: (name: string, code: string): string => (en ? `${name} (${code})` : `${name}（${code}）`),
  };
}

export const metricDefinitionMessages = metricDefinitionMessagesFor('zh-CN');
