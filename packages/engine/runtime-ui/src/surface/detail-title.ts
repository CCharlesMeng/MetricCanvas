import {
  engineUiMessages,
  fieldName,
  type OpenDetailAction,
  type Row,
  ownEntry,
} from '@metriccanvas/page/internal';
import { formatValue } from '../../../widgets/src/internal';

/** Resolve only declared row references; the result is rendered as plain text. */
export function detailTitle(
  detail: OpenDetailAction['openDetail'],
  row: Row,
  fallback?: string,
  locale?: string,
): string {
  const resolvedFallback = fallback ?? engineUiMessages(locale).detailViewTitle;
  if (typeof detail.title === 'string') {
    return detail.title;
  }
  if (detail.title) {
    return detail.title.parts
      .map((part): string =>
        typeof part === 'string' ? part : formatValue(ownEntry(row, fieldName(part.field)), part.format),
      )
      .join('');
  }
  return detail.titleField ? formatValue(ownEntry(row, fieldName(detail.titleField))) : resolvedFallback;
}
