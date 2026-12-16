const NAIVE_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * Formats management list timestamps in UTC+8 (Asia/Shanghai).
 * Backend timestamps without an explicit timezone suffix are treated as UTC (+8h).
 */
export function formatManagementDate(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '—';
  }
  const normalized = NAIVE_DATETIME.test(trimmed) ? `${trimmed.replace(' ', 'T')}Z` : trimmed;
  const date = new Date(normalized);
  if (Number.isNaN(date.valueOf())) {
    return value;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(date)
    .replaceAll('/', '-');
}
