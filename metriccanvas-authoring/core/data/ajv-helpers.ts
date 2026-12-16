import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';

const ISO_DATE_RE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/;
const ISO_TIME_RE =
  /^[Tt](?<hour>\d{2}):(?<minute>\d{2}):(?<second>\d{2})(?:\.\d+)?(?:[Zz]|[+-](?<offset>\d{2}:\d{2}))$/;

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
  if (year % 400 === 0) {
    return true;
  }
  if (year % 100 === 0) {
    return false;
  }
  return year % 4 === 0;
}

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999) {
    return false;
  }
  if (month < 1 || month > 12) {
    return false;
  }
  const maxDay = month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month] ?? 0);
  return day >= 1 && day <= maxDay;
}

export function isValidIsoDate(value: string): boolean {
  const match = ISO_DATE_RE.exec(value)?.groups;
  if (!match) {
    return false;
  }
  return isValidCalendarDate(Number(match.year), Number(match.month), Number(match.day));
}

function isValidOffset(offset?: string): boolean {
  if (offset === undefined) {
    return true;
  }
  const [offsetHour, offsetMinute] = offset.split(':');
  return Number(offsetHour) <= 23 && Number(offsetMinute) <= 59;
}

export function isValidIsoDateTime(value: string): boolean {
  const match = ISO_TIME_RE.exec(value.slice(10))?.groups;
  if (!match || !isValidIsoDate(value.slice(0, 10))) {
    return false;
  }
  const hour = Number(match.hour);
  const minute = Number(match.minute);
  const second = Number(match.second);
  if (hour > 23 || minute > 59 || second > 60) {
    return false;
  }
  return isValidOffset(match.offset);
}

export function stripSchemaMeta<T extends Record<string, unknown>>(
  schema: T,
): Record<string, unknown> {
  const cloned = structuredClone(schema) as Record<string, unknown>;
  delete cloned.$schema;
  return cloned;
}

export function compileSchema(
  schema: Record<string, unknown>,
  options: { verbose?: boolean } = {},
): ValidateFunction {
  const ajv = new Ajv({
    allErrors: true,
    strict: false,
    validateSchema: false,
    verbose: options.verbose === true,
  });
  ajv.addFormat('date', isValidIsoDate);
  ajv.addFormat('date-time', isValidIsoDateTime);
  return ajv.compile(stripSchemaMeta(schema));
}

function isStrictDescendant(parentPath: string, candidatePath: string): boolean {
  if (parentPath === '') {
    return candidatePath.startsWith('/');
  }
  return candidatePath.startsWith(`${parentPath}/`);
}

function isCoveredByUnionFailure(error: ErrorObject, unionPaths: ReadonlySet<string>): boolean {
  const isUnionKeyword = error.keyword === 'oneOf' || error.keyword === 'anyOf';
  if (!isUnionKeyword && unionPaths.has(error.instancePath)) {
    return true;
  }
  for (const unionPath of unionPaths) {
    if (isStrictDescendant(unionPath, error.instancePath)) {
      return true;
    }
  }
  return false;
}

/**
 * Normalize Ajv's flat `allErrors` list to top-level errors matching
 * `jsonschema.Draft202012Validator.iter_errors` (suppress `if` wrappers and
 * inner branch noise beneath a failing `oneOf`/`anyOf`).
 */
export function topLevelErrors(errors: readonly ErrorObject[] | null | undefined): ErrorObject[] {
  if (!errors || errors.length === 0) {
    return [];
  }
  const withoutIf = errors.filter((err): boolean => err.keyword !== 'if');
  const unionPaths = new Set<string>();
  for (const err of withoutIf) {
    if (err.keyword === 'oneOf' || err.keyword === 'anyOf') {
      unionPaths.add(err.instancePath);
    }
  }
  if (unionPaths.size === 0) {
    return withoutIf;
  }
  return withoutIf.filter((err): boolean => !isCoveredByUnionFailure(err, unionPaths));
}

function decodePointerSegments(pointer: string): Array<string | number> {
  if (!pointer) {
    return [];
  }
  return pointer
    .slice(1)
    .split('/')
    .map((raw): string | number => {
      const unescaped = raw.replaceAll('~1', '/').replaceAll('~0', '~');
      return /^\d+$/.test(unescaped) ? Number(unescaped) : unescaped;
    });
}

export function comparePointers(left: string, right: string): number {
  const a = decodePointerSegments(left);
  const b = decodePointerSegments(right);
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const segA = a[i];
    const segB = b[i];
    if (segA === segB) {
      continue;
    }
    if (typeof segA === 'number' && typeof segB === 'number') {
      return segA - segB;
    }
    return String(segA) < String(segB) ? -1 : 1;
  }
  return a.length - b.length;
}
