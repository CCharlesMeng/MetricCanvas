export function within(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}/`);
}

export function encode(key: string): string {
  return key.replaceAll('~', '~0').replaceAll('/', '~1');
}

/** The scan expands query field groups. Locations must still address the input document. */
export function fieldLocation(
  source: string,
  field: string,
  definition: { fields?: Record<string, unknown>; source?: { type?: unknown } } | undefined,
): string {
  const base = `/dataSources/${encode(source)}/fields`;
  const fields = definition?.fields;
  if (fields && definition.source?.type === 'query') {
    for (const key of ['dimensions', 'measures']) {
      const group = Object.hasOwn(fields, key) ? fields[key] : undefined;
      if (group && typeof group === 'object' && Object.hasOwn(group, field)) {
        return `${base}/${key}/${encode(field)}`;
      }
    }
  }
  return `${base}/${encode(field)}`;
}

export function pointerValue(document: unknown, pointer: string): unknown {
  if (!pointer.startsWith('/') || /~(?![01])/u.test(pointer)) {
    throw new TypeError('Expected an absolute JSON Pointer');
  }
  return pointer
    .slice(1)
    .split('/')
    .reduce<unknown>((value, token): unknown => {
      const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
      if (Array.isArray(value) && !/^(?:0|[1-9]\d*)$/u.test(key)) {
        throw new TypeError('Invalid array position');
      }
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
        throw new TypeError('Unknown document position');
      }
      return (value as Record<string, unknown>)[key];
    }, document);
}
