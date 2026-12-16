// Also loaded by the installed Embed example server without a TypeScript loader.
export function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isInputArray(value) {
  return Array.isArray(value);
}

export function stringArray(value) {
  return isInputArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : undefined;
}
