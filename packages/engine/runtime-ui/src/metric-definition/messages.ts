import { engineUiMessages, formatUiMessage, isEnglishLocale } from '@metriccanvas/page/internal';

export function metricDefinitionMessagesFor(locale?: string) {
  const ui = engineUiMessages(locale);
  const en = isEnglishLocale(locale);
  return {
    trigger: (title: string) => formatUiMessage(ui.metricDefinitionTrigger, title),
    loading: ui.metricDefinitionLoading,
    error: ui.metricDefinitionError,
    name: ui.metricDefinitionNameCode,
    definition: ui.metricDefinitionTitle,
    formula: ui.metricFormula,
    manager: ui.metricManager,
    updated: (date: string) => formatUiMessage(ui.metricDefinitionUpdatedNote, date),
    more: ui.metricDefinitionMore,
    latest: ui.metricDefinitionLatest,
    retry: ui.metricDefinitionRetry,
    nameWithCode: (name: string, code: string) => (en ? `${name} (${code})` : `${name}（${code}）`),
  };
}

export const metricDefinitionMessages = metricDefinitionMessagesFor('zh-CN');
